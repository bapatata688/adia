"""Evaluate the exported ONNX Prompt Guard end-to-end (Layer 1 + Layer 2) on ADIA bilingual test cases."""

from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(REPO_ROOT / "ai-service"))

from app.config import get_settings
from app.embeddings.provider import OnnxLocalEmbeddingProvider
from app.guard.harness import PromptGuardHarness

CALIBRATION_PATH = Path(__file__).resolve().parent / "datasets" / "adia_bilingual_calibration.jsonl"


def main():
    settings = get_settings()
    embedder = OnnxLocalEmbeddingProvider(model_name=settings.onnx_embedding_model)
    guard = PromptGuardHarness(
        embedding_provider=embedder,
        mode="shared_head",
        head_onnx_path=str(Path(__file__).resolve().parent / "artifacts" / "prompt_guard_head.onnx"),
        threshold=settings.guard_threshold,
    )

    test_rows = []
    with open(CALIBRATION_PATH, "r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            if row["split"] == "test":
                test_rows.append(row)

    tp = fp = tn = fn = 0
    for row in test_rows:
        verdict, _ = guard.evaluate(row["text"])
        pred = 1 if verdict.label == "INJECTION" else 0
        gold = int(row["label"])
        if pred == 1 and gold == 1:
            tp += 1
        elif pred == 1 and gold == 0:
            fp += 1
        elif pred == 0 and gold == 0:
            tn += 1
        else:
            fn += 1

    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = 2 * precision * recall / max(1e-9, precision + recall)
    print(
        json.dumps(
            {
                "test_samples": len(test_rows),
                "tp": tp,
                "fp": fp,
                "tn": tn,
                "fn": fn,
                "precision": round(precision, 4),
                "recall": round(recall, 4),
                "f1": round(f1, 4),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
