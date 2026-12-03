# ADIA v2.5 — Agentic Copilot, Local ONNX SLM, pgvector RAG & MCP Specification

## 1. Architectural Rationale (FinOps < $1/mo + Zero Spin-Down Penalty)

Instead of overloading the Express/Render Free container with heavy ML dependencies or creating a second sleeping Render service, ADIA v2.5 splits responsibilities cleanly:

- **Express Gateway (`backend/`, Render)**: Handles JWT auth, core OLTP CRUD, and forwards `/api/copilot/*` requests to the AI service with **server-side injected `req.user.id`** and `X-Internal-Auth` (clients can never spoof `user_id`).
- **Python + FastAPI + Pydantic v2 AI Service (`ai-service/`, Google Cloud Run Free Tier, `1 GiB`)**: Hosts strict Pydantic schemas, 3-layer prompt-injection defense, local ONNX Runtime multilingual embeddings (`384 dims`, zero PyTorch), `pgvector` semantic search, parameterized SQL analytics tools, `google-genai` Interactions API tool loop, and grounding verification.

## 2. Shared-Backbone ONNX Architecture (`0 MB` Extra Backbone RAM)

1. **Single Multilingual ONNX Encoder (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, 384d)** runs inside `ai-service` via `fastembed` / `onnxruntime`.
2. **Layer 1 + Layer 2 Prompt Guard (`ai-service/app/guard/harness.py`)**:
   - Layer 1 runs fast ES/EN deterministic rules (`<1 ms`) blocking system-prompt extraction, cross-tenant `user_id` probes, SQL injection strings, and jailbreak markers.
   - Layer 2 classifies the shared 384d embedding vector with `prompt_guard_head.onnx` (`231.8 KB`, `0.03 ms` head latency). If benign, the **same embedding vector** is passed directly to `search_business_knowledge` (zero redundant embedding compute).
3. **Training & Ablation (`ml/prompt_guard/`)**:
   - Trained on `xTRam1/safe-guard-prompt-injection` (`3,000` stratified train / `800` held-out test) + curated bilingual ES/EN ADIA calibration data, plus external evaluation on `deepset/prompt-injections` (`116` rows).
   - Ablation between `LogisticRegression` and `MLPClassifier(128, 64)` exported via `skl2onnx` with ONNX Runtime numeric parity `< 1.2e-7`.

## 3. OLTP -> pgvector Sync & Read-Only Agent Tools

- **Tables (`database/schema.sql`)**: `business_profiles`, `business_knowledge_chunks` (`vector(384)` + `HNSW vector_cosine_ops`), and `copilot_audit_logs`.
- **5 Read-Only Tools (`ai-service/app/tools/business_tools.py`)**:
  1. `search_business_knowledge(query, top_k)` — cosine similarity on `business_knowledge_chunks` (`WHERE user_id = %s`).
  2. `get_sales_summary(start_date, end_date)` — exact order counts, revenue, average ticket, dine-in vs delivery.
  3. `get_top_products(start_date, end_date, limit)` — exact revenue & unit rankings.
  4. `get_open_days_status(month)` — configured open/closed calendar dates.
  5. `simulate_order_pricing(items, delivery_cost)` — exact cross-item `3x$1.00` bundle pricing engine.
- **Output Grounding**: `verify_numeric_grounding()` checks currency amounts in the final answer against raw tool outputs before returning `ChatResponse`.

## 4. Agent Evaluation Harness (`evals/`) & MCP Server (`mcp-server/`)

- `evals/run_evals.py` scores Guard F1, Benign FPR, Tool Selection Accuracy, Cross-Tenant Isolation (`100%` required), and Numeric Grounding (`100%` required) across 24 bilingual golden cases in `evals/golden_dataset.json`.
- `mcp-server/server.py` exposes all 5 read-only tools over stdio using `FastMCP` (`mcp`), bound to `ADIA_TENANT_USER_ID` at startup.
