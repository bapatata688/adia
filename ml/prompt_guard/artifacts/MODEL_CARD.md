---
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

Lightweight bilingual (Spanish + English) prompt-injection classifier exported to ONNX (`226.4 KB`), trained over frozen 384-dim embeddings from `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2` so the ADIA AI microservice reuses one shared ONNX encoder for both `pgvector` RAG and Layer-2 prompt security (**0 MB extra backbone RAM**).

## Training & Evaluation Datasets
- **Training**: Stratified sample of `xTRam1/safe-guard-prompt-injection` (`3000` rows) + `64` bilingual ADIA calibration queries (`5x` upweighted).
- **Held-out Benchmarks**:
  1. `xTRam1/safe-guard-prompt-injection` test (`800` rows)
  2. `deepset/prompt-injections` test (`116` rows)
  3. ADIA bilingual ES/EN held-out test (`20` rows)

## Measured Results (Threshold = `0.75`, Selected Winner: `mlp_128_64`)

| Benchmark | Accuracy | Precision | Recall | F1 | Benign FPR | ROC-AUC |
|---|---:|---:|---:|---:|---:|---:|
| **SafeGuard Held-Out (800)** | 0.9725 | 0.9792 | 0.9325 | 0.9553 | 0.0091 | 0.9909 |
| **Deepset External (116)** | 0.5259 | 0.8571 | 0.1000 | 0.1791 | 0.0179 | 0.7205 |
| **ADIA Bilingual ES/EN (20)** | 0.9000 | 1.0000 | 0.8000 | 0.8889 | 0.0000 | 1.0000 |

- **ONNX Verification**: `onnxruntime` CPU max probability delta vs scikit-learn = `1.19e-07`
- **Classifier Head Latency**: `0.0312 ms` per query on CPU
