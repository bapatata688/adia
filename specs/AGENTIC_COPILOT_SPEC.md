# ADIA v2.5.1 — Agentic Copilot, Local ONNX SLM, pgvector RAG & `< $1/mo` FinOps Specification

## 1. Architectural Rationale (FinOps < $1/mo + Zero Spin-Down Penalty)

Instead of overloading the Express/Render Free container with heavy ML dependencies or creating a second sleeping Render service, ADIA v2.5.1 splits responsibilities cleanly:

- **Express Gateway (`backend/`, Render Free)**: Handles JWT auth, core OLTP CRUD, multi-layer rate limiting, and forwards `/api/copilot/*` requests to the AI service with **server-side injected `req.user.id`**, a Cloud Run **OIDC ID token** (`backend/services/gcpAuth.js`), and `X-Internal-Auth` (clients can never spoof `user_id` or invoke Cloud Run directly).
- **Python + FastAPI + Pydantic v2 AI Service (`ai-service/`, Google Cloud Run `adia-dev` `us-central1`, `--no-allow-unauthenticated`, `1 GiB`, `min-instances=0`, `max-instances=1`)**: Hosts strict Pydantic schemas, 3-layer prompt-injection defense, local ONNX Runtime multilingual embeddings (`384 dims`, zero PyTorch), `pgvector` semantic search, parameterized SQL analytics tools, bounded `google-genai` Interactions API tool loop, `< $1/month` FinOps budget guard, and grounding verification.
- **Gemini AI Studio (`gen-lang-client-0713850177`)**: Kept strictly unbilled (`billingEnabled: false`, `100` RPD free tier backstop).

## 2. Shared-Backbone ONNX Architecture (`0 MB` Extra Backbone RAM)

1. **Single Multilingual ONNX Encoder (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, 384d)** runs inside `ai-service` via `fastembed` / `onnxruntime`.
2. **Layer 1 + Layer 2 Prompt Guard (`ai-service/app/guard/harness.py`)**:
   - Layer 1 runs fast ES/EN deterministic rules (`<1 ms`) blocking system-prompt extraction, cross-tenant `user_id` probes, SQL injection strings, and jailbreak markers.
   - Layer 2 classifies the shared 384d embedding vector with `prompt_guard_head.onnx` (`231.8 KB`, `0.03 ms` head latency). If benign, the **same embedding vector** is passed directly to `search_business_knowledge` (zero redundant embedding compute).
   - Blocked injections return immediately at `$0` LLM cost **before** reserving or consuming Gemini daily/monthly FinOps budget.
3. **Training & Ablation (`ml/prompt_guard/`)**:
   - Trained on `xTRam1/safe-guard-prompt-injection` (`3,000` stratified train / `800` held-out test) + curated bilingual ES/EN ADIA calibration data, plus external evaluation on `deepset/prompt-injections` (`116` rows).
   - Ablation between `LogisticRegression` and `MLPClassifier(128, 64)` exported via `skl2onnx` with ONNX Runtime numeric parity `< 1.2e-7`.

## 3. `< $1/month` FinOps Budget & Agentic Loop Guardrails (`ai-service/app/finops.py`, `orchestrator.py`)

1. **Cloud Run Infrastructure Caps (`ai-service/deploy-cloudrun.ps1`, `deploy-cloudrun.sh`)**:
   - `--min-instances 0`, `--max-instances 1`, `--cpu 1`, `--memory 1Gi`, `--concurrency 10`, `--timeout 60`, `--cpu-throttling`, `--no-allow-unauthenticated`, plus `uvicorn --workers 1 --limit-concurrency 20 --timeout-keep-alive 5`.
   - GCP Billing Budget on `adia-dev` (`$1.00 USD/month` with alerts at `50%`, `90%`, `100%`) and Artifact Registry cleanup (`keep-most-recent-versions=1` + untagged deletion) to remain within free tiers.
2. **Gemini Generation & Loop Bounds (`GeminiLLMProvider`)**:
   - Every `client.interactions.create(...)` call passes `generation_config={"max_output_tokens": 512, "temperature": 0.2}` and per-hop `timeout=15.0`s.
   - Loop capped at `GEMINI_MAX_HOPS = 3` and `GEMINI_MAX_TOOL_CALLS_PER_REQUEST = 5`, accumulating `input_tokens` and `output_tokens + thought_tokens` across all hops.
   - Upstream `429` / `RESOURCE_EXHAUSTED` / timeouts map cleanly to HTTP `429` / `504` without exposing API keys.
3. **Fail-Closed `FinOpsBudgetGuard` (`reserve_chat` + `try/finally reconcile`)**:
   - Enforces timezone-aware (`America/El_Salvador`) daily caps (`AI_DAILY_GLOBAL_REQUEST_CAP=80`, `AI_DAILY_USER_REQUEST_CAP=25`, `AI_DAILY_GLOBAL_TOKEN_CAP=120000`, `AI_DAILY_USER_TOKEN_CAP=30000`, `AI_DAILY_INDEX_USER_CAP=10` -> HTTP `429` with `Retry-After`) and monthly cost ceiling (`AI_MONTHLY_COST_CAP_USD=0.90` -> HTTP `503`).
   - Pre-reserves worst-case `(estimated_input_tokens + GEMINI_MAX_OUTPUT_TOKENS)` before `llm_provider.run()` and reconciles actual usage in `finally` so failed calls never leak budget capacity.

## 4. OLTP -> pgvector Sync & Read-Only Agent Tools

- **Tables (`database/schema.sql`)**: `business_profiles`, `business_knowledge_chunks` (`vector(384)` + `HNSW vector_cosine_ops`), and `copilot_audit_logs`.
- **5 Read-Only Tools (`ai-service/app/tools/business_tools.py`)**:
  1. `search_business_knowledge(query, top_k)` — cosine similarity on `business_knowledge_chunks` (`WHERE user_id = %s`).
  2. `get_sales_summary(start_date, end_date)` — exact order counts, revenue, average ticket, dine-in vs delivery.
  3. `get_top_products(start_date, end_date, limit)` — exact revenue & unit rankings.
  4. `get_open_days_status(month)` — configured open/closed calendar dates.
  5. `simulate_order_pricing(items, delivery_cost)` — exact cross-item `3x$1.00` bundle pricing engine.
- **Output Grounding**: `verify_numeric_grounding()` checks currency amounts in the final answer against raw tool outputs before returning `ChatResponse`.

## 5. Agent Evaluation Harness (`evals/`) & MCP Server (`mcp-server/`)

- `evals/run_evals.py` scores Guard F1, Benign FPR, Tool Selection Accuracy, Cross-Tenant Isolation (`100%` required), and Numeric Grounding (`100%` required) across 24 bilingual golden cases in `evals/golden_dataset.json`.
- `mcp-server/server.py` exposes all 5 read-only tools over stdio using `FastMCP` (`mcp`), bound to `ADIA_TENANT_USER_ID` at startup with per-process rate limiting (`60/min`), `items_json` length bounds (`<= 8192` chars), and date-span bounds (`<= 366` days).
