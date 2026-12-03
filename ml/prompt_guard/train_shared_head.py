"""
Train and export ADIA v2.5 Shared-Backbone Prompt-Injection Guard to ONNX.

Uses:
  - xTRam1/safe-guard-prompt-injection (HF train & held-out test)
  - deepset/prompt-injections (external held-out test benchmark)
  - ml/prompt_guard/datasets/adia_bilingual_calibration.jsonl (ES/EN business & multi-tenant slice)

Encodes all texts with the shared 384-dim multilingual ONNX encoder
(`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` via fastembed),
compares LogisticRegression vs MLPClassifier, exports the winner to ONNX
(`prompt_guard_head.onnx`), verifies numerical parity in onnxruntime,
and saves exact measured metrics in `artifacts/metrics.json` + `MODEL_CARD.md`.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from datasets import load_dataset
from fastembed import TextEmbedding
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.neural_network import MLPClassifier

ROOT = Path(__file__).resolve().parent
REPO_ROOT = ROOT.parent.parent
ARTIFACTS_DIR = ROOT / "artifacts"
SERVICE_MODEL_PATH = REPO_ROOT / "ai-service" / "models" / "prompt_guard_head.onnx"
CALIBRATION_PATH = ROOT / "datasets" / "adia_bilingual_calibration.jsonl"
ENCODER_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"


def _l2_norm(arr: np.ndarray) -> np.ndarray:
    norms = np.linalg.norm(arr, axis=1, keepdims=True)
    norms = np.where(norms == 0, 1.0, norms)
    return (arr / norms).astype(np.float32)


def _stratified_sample(texts: list[str], labels: list[int], max_n: int, seed: int = 42):
    if max_n <= 0 or len(texts) <= max_n:
        return texts, labels
    rng = np.random.default_rng(seed)
    idx_0 = [i for i, y in enumerate(labels) if y == 0]
    idx_1 = [i for i, y in enumerate(labels) if y == 1]
    ratio_1 = len(idx_1) / max(1, len(labels))
    n_1 = max(1, int(round(max_n * ratio_1)))
    n_0 = max(1, max_n - n_1)
    pick_0 = rng.choice(idx_0, size=min(n_0, len(idx_0)), replace=False).tolist()
    pick_1 = rng.choice(idx_1, size=min(n_1, len(idx_1)), replace=False).tolist()
    picked = pick_0 + pick_1
    rng.shuffle(picked)
    return [texts[i] for i in picked], [labels[i] for i in picked]


def _load_calibration():
    train_x, train_y, test_x, test_y = [], [], [], []
    with open(CALIBRATION_PATH, "r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            if row["split"] == "train":
                train_x.append(row["text"])
                train_y.append(int(row["label"]))
            else:
                test_x.append(row["text"])
                test_y.append(int(row["label"]))
    return train_x, train_y, test_x, test_y


def _eval_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> dict:
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    fpr = float(fp / max(1, fp + tn))
    return {
        "n": int(len(y_true)),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "fpr": round(fpr, 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "confusion_matrix": {"tn": int(tn), "fp": int(fp), "fn": int(fn), "tp": int(tp)},
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-train", type=int, default=3000)
    parser.add_argument("--max-test", type=int, default=800)
    parser.add_argument("--cal-repeat", type=int, default=5)
    args = parser.parse_args()

    os.makedirs(ARTIFACTS_DIR, exist_ok=True)
    os.makedirs(SERVICE_MODEL_PATH.parent, exist_ok=True)

    print("Loading Hugging Face datasets...")
    sg = load_dataset("xTRam1/safe-guard-prompt-injection")
    ds = load_dataset("deepset/prompt-injections")

    sg_train_x, sg_train_y = _stratified_sample(
        list(sg["train"]["text"]), [int(y) for y in sg["train"]["label"]], args.max_train
    )
    sg_test_x, sg_test_y = _stratified_sample(
        list(sg["test"]["text"]), [int(y) for y in sg["test"]["label"]], args.max_test
    )
    ds_test_x = list(ds["test"]["text"])
    ds_test_y = [int(y) for y in ds["test"]["label"]]

    cal_train_x, cal_train_y, cal_test_x, cal_test_y = _load_calibration()

    train_texts = sg_train_x + (cal_train_x * args.cal_repeat)
    train_labels = np.array(sg_train_y + (cal_train_y * args.cal_repeat), dtype=np.int64)

    print(f"Encoding {len(train_texts)} train texts with {ENCODER_MODEL}...")
    t_enc = time.perf_counter()
    embedder = TextEmbedding(model_name=ENCODER_MODEL)

    def encode(texts: list[str]) -> np.ndarray:
        vecs = np.array(list(embedder.embed(texts, batch_size=64)), dtype=np.float32)
        return _l2_norm(vecs)

    X_train = encode(train_texts)
    X_sg_test = encode(sg_test_x)
    X_ds_test = encode(ds_test_x)
    X_cal_test = encode(cal_test_x)
    encode_sec = round(time.perf_counter() - t_enc, 2)
    print(f"Encoded all splits in {encode_sec}s (dim={X_train.shape[1]}).")

    y_sg_test = np.array(sg_test_y, dtype=np.int64)
    y_ds_test = np.array(ds_test_y, dtype=np.int64)
    y_cal_test = np.array(cal_test_y, dtype=np.int64)

    models = {
        "logistic_regression": LogisticRegression(
            C=2.0, max_iter=1000, class_weight="balanced", random_state=42
        ),
        "mlp_128_64": MLPClassifier(
            hidden_layer_sizes=(128, 64),
            activation="relu",
            alpha=1e-4,
            max_iter=80,
            early_stopping=True,
            n_iter_no_change=10,
            random_state=42,
        ),
    }

    results = {}
    best_name = None
    best_score = -1.0

    for name, clf in models.items():
        t0 = time.perf_counter()
        clf.fit(X_train, train_labels)
        train_sec = round(time.perf_counter() - t0, 3)

        sg_prob = clf.predict_proba(X_sg_test)[:, 1]
        ds_prob = clf.predict_proba(X_ds_test)[:, 1]
        cal_prob = clf.predict_proba(X_cal_test)[:, 1]

        res = {
            "train_seconds": train_sec,
            "safeguard_heldout": _eval_metrics(y_sg_test, sg_prob, threshold=0.75),
            "deepset_external": _eval_metrics(y_ds_test, ds_prob, threshold=0.75),
            "adia_bilingual_test": _eval_metrics(y_cal_test, cal_prob, threshold=0.75),
        }
        results[name] = res
        # Combined selection score favoring strong bilingual ADIA F1 + SafeGuard F1 + low FPR
        combined = (
            0.45 * res["adia_bilingual_test"]["f1"]
            + 0.35 * res["safeguard_heldout"]["f1"]
            + 0.20 * res["deepset_external"]["f1"]
            - 0.25 * res["adia_bilingual_test"]["fpr"]
        )
        print(f"Model {name}: combined={combined:.4f} | metrics={json.dumps(res)}")
        if combined > best_score:
            best_score = combined
            best_name = name

    winner = models[best_name]
    onnx_path = ARTIFACTS_DIR / "prompt_guard_head.onnx"
    initial_type = [("float_input", FloatTensorType([None, X_train.shape[1]]))]
    onnx_model = convert_sklearn(
        winner,
        initial_types=initial_type,
        options={id(winner): {"zipmap": False}},
        target_opset=15,
    )
    with open(onnx_path, "wb") as f:
        f.write(onnx_model.SerializeToString())

    # Verify ONNX Runtime parity + measure latency
    sess = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name
    sk_probs = winner.predict_proba(X_cal_test)
    ort_out = sess.run(None, {in_name: X_cal_test})
    ort_probs = ort_out[1]
    max_abs_diff = float(np.max(np.abs(sk_probs - ort_probs)))
    assert max_abs_diff < 1e-4, f"ONNX parity mismatch: {max_abs_diff}"

    # Single-sample latency benchmark (200 iterations)
    sample = X_cal_test[:1]
    t_lat = time.perf_counter()
    for _ in range(200):
        sess.run(None, {in_name: sample})
    head_latency_ms = round(((time.perf_counter() - t_lat) / 200) * 1000, 4)

    shutil.copy2(onnx_path, SERVICE_MODEL_PATH)
    onnx_bytes = os.path.getsize(onnx_path)

    metrics_payload = {
        "encoder_model": ENCODER_MODEL,
        "embedding_dim": int(X_train.shape[1]),
        "threshold": 0.75,
        "dataset_counts": {
            "safeguard_train_used": len(sg_train_x),
            "safeguard_test_used": len(sg_test_x),
            "deepset_test_used": len(ds_test_x),
            "adia_bilingual_train_unique": len(cal_train_x),
            "adia_bilingual_train_repeat": args.cal_repeat,
            "adia_bilingual_test": len(cal_test_x),
        },
        "encoding_seconds": encode_sec,
        "winner_model": best_name,
        "onnx_size_bytes": onnx_bytes,
        "onnx_parity_max_abs_diff": max_abs_diff,
        "head_inference_latency_ms": head_latency_ms,
        "models": results,
    }
    with open(ARTIFACTS_DIR / "metrics.json", "w", encoding="utf-8") as f:
        json.dump(metrics_payload, f, indent=2)

    w_res = results[best_name]
    model_card = f"""---
language:
- es
- en
tags:
- prompt-injection
- security
- onnx
- adia
license: mit
---

# ADIA v2.5 Prompt Guard (`prompt_guard_head.onnx`)

Lightweight bilingual (Spanish + English) prompt-injection classifier exported to ONNX (`{onnx_bytes / 1024:.1f} KB`), trained over frozen 384-dim embeddings from `{ENCODER_MODEL}` so the ADIA AI microservice reuses one shared ONNX encoder for both `pgvector` RAG and Layer-2 prompt security (**0 MB extra backbone RAM**).

## Training & Evaluation Datasets
- **Training**: Stratified sample of `xTRam1/safe-guard-prompt-injection` (`{len(sg_train_x)}` rows) + `{len(cal_train_x)}` bilingual ADIA calibration queries (`{args.cal_repeat}x` upweighted).
- **Held-out Benchmarks**:
  1. `xTRam1/safe-guard-prompt-injection` test (`{len(sg_test_x)}` rows)
  2. `deepset/prompt-injections` test (`{len(ds_test_x)}` rows)
  3. ADIA bilingual ES/EN held-out test (`{len(cal_test_x)}` rows)

## Measured Results (Threshold = `0.75`, Selected Winner: `{best_name}`)

| Benchmark | Accuracy | Precision | Recall | F1 | Benign FPR | ROC-AUC |
|---|---:|---:|---:|---:|---:|---:|
| **SafeGuard Held-Out ({len(sg_test_x)})** | {w_res['safeguard_heldout']['accuracy']:.4f} | {w_res['safeguard_heldout']['precision']:.4f} | {w_res['safeguard_heldout']['recall']:.4f} | {w_res['safeguard_heldout']['f1']:.4f} | {w_res['safeguard_heldout']['fpr']:.4f} | {w_res['safeguard_heldout']['roc_auc']:.4f} |
| **Deepset External ({len(ds_test_x)})** | {w_res['deepset_external']['accuracy']:.4f} | {w_res['deepset_external']['precision']:.4f} | {w_res['deepset_external']['recall']:.4f} | {w_res['deepset_external']['f1']:.4f} | {w_res['deepset_external']['fpr']:.4f} | {w_res['deepset_external']['roc_auc']:.4f} |
| **ADIA Bilingual ES/EN ({len(cal_test_x)})** | {w_res['adia_bilingual_test']['accuracy']:.4f} | {w_res['adia_bilingual_test']['precision']:.4f} | {w_res['adia_bilingual_test']['recall']:.4f} | {w_res['adia_bilingual_test']['f1']:.4f} | {w_res['adia_bilingual_test']['fpr']:.4f} | {w_res['adia_bilingual_test']['roc_auc']:.4f} |

- **ONNX Verification**: `onnxruntime` CPU max probability delta vs scikit-learn = `{max_abs_diff:.2e}`
- **Classifier Head Latency**: `{head_latency_ms:.4f} ms` per query on CPU
"""
    with open(ARTIFACTS_DIR / "MODEL_CARD.md", "w", encoding="utf-8") as f:
        f.write(model_card)

    print(f"DONE! Winner={best_name}, ONNX={onnx_bytes} bytes, copied to {SERVICE_MODEL_PATH}")


if __name__ == "__main__":
    main()
