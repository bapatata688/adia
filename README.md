# ADIA v2.5.6 — Adaptive Digital Intelligence for Administration

[![CI](https://github.com/bapatata688/adia/actions/workflows/ci.yml/badge.svg)](https://github.com/bapatata688/adia/actions/workflows/ci.yml)
![Checks](https://img.shields.io/badge/Automated%20Checks-136%2F136%20PASS-10b981)
![FinOps](https://img.shields.io/badge/FinOps%20Budget-%3C%20%241.00%2Fmo-0ea5e9)
![License](https://img.shields.io/badge/License-MIT-64748b)

> 🌐 **Language / Idioma:** **English** | [Español](./README.es.md)

**ADIA** is a production-hardened, multi-tenant **Point-of-Sale (POS)**, operating-calendar, sales-analytics, and **Agentic Business Copilot** SaaS platform engineered to operate strictly under **&lt; $1.00/month**.

Built iteratively across **33 preserved 2025 commits** (`v1.0.0`), SDD OLTP hardening (`v2.0.0`), agentic ML/RAG expansion (`v2.5.0` → `v2.5.5`), and post-QA hardening (`v2.5.6`), ADIA pairs deterministic transactional integrity (**React 18 + Node.js/Express + Neon PostgreSQL 16**) with a tenant-isolated AI microservice (**Python 3.12 + FastAPI + Pydantic v2 + ONNX Runtime + `pgvector` + `google-genai` Interactions API + `FastMCP`**).

---

## Architecture & `< $1/month` FinOps Topology

![ADIA v2.5.6 Architecture](./docs/adia-architecture.png)

<details>
<summary>Mermaid diagram &amp; component hosting overview (click to expand)</summary>

```mermaid
flowchart LR
  Client["React 18 SPA (Vercel)<br/>Bilingual POS + Copilot UI + RAG Form"]
  API["Express Gateway (Render Free 512 MB)<br/>CORS → Bounded Limiters → JWT → OIDC"]
  Edge["Google Edge IAM (Cloud Run)<br/>--no-allow-unauthenticated → 403 at $0"]
  AI["FastAPI + Pydantic v2 (Cloud Run 1 GiB)<br/>64KB Cap → HMAC → Pre-LLM ONNX Guard → FinOps Guard"]
  DB[("Neon PostgreSQL 16 + pgvector<br/>OLTP + vector(384) HNSW + Audit")]
  Gemini["Gemini AI Studio (gen-lang-client-0713850177)<br/>billingEnabled: false · max 3 hops · 1024 out tokens"]
  MCP["FastMCP Server (stdio)<br/>5 Read-Only Tenant Tools"]

  Client -->|"HTTPS + Access JWT"| API
  API -->|"Parameterized SQL"| DB
  API -->|"RS256 OIDC + X-Internal-Auth"| Edge --> AI
  AI -->|"SQL + Cosine Search (WHERE user_id = $1)"| DB
  AI -->|"Bounded Tool Loop"| Gemini
  MCP -->|"Scoped Read-Only"| DB
```

| Layer | Hosting | Target / URL |
|---|---|---|
| **Frontend SPA** | Vercel Hobby | [https://adia-iota.vercel.app](https://adia-iota.vercel.app) |
| **OLTP API & Gateway** | Render Free (`512 MB`) | [https://adminia-backend.onrender.com/health](https://adminia-backend.onrender.com/health) |
| **Agentic AI Service** | Google Cloud Run (`adia-dev`, `min=0, max=1, 1 GiB`) | Private endpoint (`--no-allow-unauthenticated`) |
| **PostgreSQL + `pgvector`** | Neon Serverless Free | Managed PostgreSQL 16 (`sslmode=require`, `vector(384)` HNSW) |
| **LLM Inference** | Gemini AI Studio (`gen-lang-client-0713850177`) | `gemini-4-hydrogen` + fallback chain (`billingEnabled: false`, `20 RPD` free tier) |

</details>

---

## Agentic Copilot, Shared-Backbone ONNX Guard & `pgvector` RAG

Instead of forcing an external LLM-as-a-Judge call or running heavy PyTorch in production, ADIA runs a **Single Multilingual ONNX Encoder** (`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, `384 dims`) via `fastembed` + `onnxruntime` CPU:

1. **Zero Extra Backbone RAM (`0 MB`)**: The same `384d` query vector first scores prompt-injection risk in `prompt_guard_head.onnx` (`231.8 KB`, `0.0312 ms` head inference) and, if benign, is reused directly for `pgvector` cosine similarity search (`<=>`).
2. **Zero-Cost Pre-Budget Interception**: Layer 1 ES/EN deterministic rules (with zero-width Unicode stripping) + Layer 2 ONNX classifier + multi-turn history scanning across both `user` and `assistant` turns (`history_smuggling` detection) execute **before** reserving Gemini quota.
3. **5 Read-Only Deterministic Tools**: `search_business_knowledge` (HNSW RAG with orphan chunk pruning via `prune_stale_chunks`), `get_sales_summary`, `get_top_products`, `get_open_days_status`, and `simulate_order_pricing` (`3×$1.00` parity).
4. **Numeric Grounding Verifier**: `verify_numeric_grounding()` parses numeric values (blocking substring bypasses) and audits `$` / `US$` amounts in the final LLM answer against raw tool outputs.

### Prompt Guard Ablation & Benchmark Results (`ml/prompt_guard/artifacts/metrics.json`)

| Evaluation Dataset | Winner (`mlp_128_64`) | Notes |
|---|---|---|
| **`xTRam1/safe-guard-prompt-injection`** (`n=800` held-out) | Acc `0.9725` · Prec `0.9792` · Rec `0.9325` · **F1 `0.9553`** · FPR `0.0091` · **ROC-AUC `0.9909`** | Strong in-distribution accuracy with &lt;1% false positives on benign queries. |
| **`ADIA Bilingual ES/EN`** (`n=20`) | ONNX Head alone: Prec `1.0` · Rec `0.80` · F1 `0.8889` · FPR `0.0` · AUC `1.0000`<br/>**Layer 1 Lexical + Layer 2 ONNX:** **1.0000 F1 (0 FP, 0 FN)** | Deterministic domain rules close tenant-exfiltration gaps while keeping zero false positives. |
| **`deepset/prompt-injections`** (`n=116` external OOD) | MLP: Rec `0.1000` · **ROC-AUC `0.7205`** vs LogReg **ROC-AUC `0.8039`** | Honest out-of-distribution domain-shift finding documented transparently in [`ml/prompt_guard/artifacts/MODEL_CARD.md`](./ml/prompt_guard/artifacts/MODEL_CARD.md). |

---

## Zero-Trust Security, Rate Limiting & `< $1/month` FinOps

- **Dual-Layer Service-to-Service Auth**:
  - **Outer Edge**: Cloud Run deployed with `--no-allow-unauthenticated`; anonymous traffic is rejected by Google Frontend (`403`) at **$0 compute**. Express (`backend/services/gcpAuth.js`) signs RS256 assertions via Node built-in `crypto`, exchanges OIDC `id_token`s (single-flight cache, fail-closed `REQUIRE_GCP_IAM_AUTH=true`), and auto-clears stale tokens on `401`/`403`.
  - **Inner Gate**: FastAPI verifies `X-Internal-Auth` using UTF-8 constant-time `hmac.compare_digest` and rate-limits failed auth attempts (`10/min` per IP).
- **Bounded Memory Rate Limiting**: Express (`MAX_ENTRIES=10,000`) & FastAPI (`OrderedDict max_keys=5,000`) prevent memory DoS (`OOM`) on 512 MB / 1 GiB instances. Auth routes enforce composite `${ip}:${email}` (`5/15m`) + outer IP (`20/15m`) locks to block email rotation; FastAPI extracts the **rightmost** `X-Forwarded-For` IP in production and caps streamed chunked bodies at `64 KB` (`413`) with negative `Content-Length` rejection (`400`).
- **Fail-Closed `FinOpsBudgetGuard`**: `reserve_chat()` locks worst-case tokens (`input + 1024`) prior to Gemini calls and reconciles actual usage in `try/finally`, enforcing `80` req/day global, `25`/user, `$0.90/month` soft ceiling, `max_hops=3`, and `max_tool_calls=5`.
- **OLTP & Multi-Tenant Hardening**: Strict `access` vs `refresh` JWT discrimination, SHA-256 hashed reset/remember tokens, `validateOwnership` table allowlists, single-query `LEFT JOIN + json_agg` orders (zero N+1), raw `DATE` OID `1082` parsing + `America/El_Salvador (UTC-6)` dates, strict object-body / `NUMERIC(10,2)` / `INT4` bounds, `409 DAY_CLOSED` enforcement on both `POST` and `PUT`, and CSV `NUMERIC` + whitespace-aware formula-injection neutralization.
- **Responsive UI & Post-QA Hardening**: Verified across Mobile (`375x812`), Tablet (`768x1024`), and Laptop (`1024x768`, `1280x800`) viewports with zero horizontal overflow, `useRef` double-submit locks, and fail-closed `FastMCP` / `mcp 2.x` `MCPServer` tenant binding (`ADIA_TENANT_USER_ID`, singleton pool, `60/m` rate limit).

---

## Repository Structure

| Directory | Purpose | Docs |
|---|---|---|
| `backend/` | Express.js OLTP API, JWT & rate-limit middleware, GCP OIDC client, Jest + Supertest suite | [Backend README](./backend/README.md) |
| `ai-service/` | Python 3.12 + FastAPI Copilot microservice, ONNX guard, `FinOpsBudgetGuard`, `pgvector` indexer | [AI Service README](./ai-service/README.md) |
| `frontend/` | React 18 SPA, `ES \| EN` UI, live `3×$1.00` preview, Recharts BI, Copilot & RAG manager | [Frontend README](./frontend/README.md) |
| `mcp-server/` | Stdio `FastMCP` server exposing ADIA's 5 read-only tenant-scoped tools (`60/m` rate limit) | [MCP Server README](./mcp-server/README.md) |
| `ml/prompt_guard/` | CPU training/ablation pipeline, `skl2onnx` export, `MODEL_CARD.md`, Colab T4 notebook | — |
| `evals/` | 24-case bilingual Agent Eval Harness (`golden_dataset.json`, `--mode mock --real-onnx`) | — |
| `database/` | Idempotent PostgreSQL 16 + `pgvector` DDL (`schema.sql`) and demo seed (`seed.js`) | — |
| `specs/` | SDD specifications ([SPEC](./specs/SPEC.md), [AGENTIC_COPILOT_SPEC](./specs/AGENTIC_COPILOT_SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md), [ANTI_PATTERNS_SPEC](./specs/ANTI_PATTERNS_SPEC.md)) | — |
| `docs/` | Architecture diagram ([adia-architecture.png](./docs/adia-architecture.png)) & post-QA verification report ([QA_REPORT.md](./docs/QA_REPORT.md)) | — |

---

## Quick Start

### Option 1: Docker Compose (Full Local Stack + `pgvector`)

```bash
docker compose up --build
```

- Frontend: `http://localhost:3000` · Backend: `http://localhost:5000` (`GET /health`) · AI Service: `http://localhost:8080` (`GET /health`) · PostgreSQL (`pgvector:pg16`): `localhost:5432`

Seed optional demo data (`demo@adia.app`):

```bash
cd backend && DATABASE_URL=postgres://postgres:postgres@localhost:5432/adia npm run seed
```

### Option 2: Manual Local Setup

```bash
# 1. Database schema
psql "$DATABASE_URL" -f database/schema.sql

# 2. Backend
cd backend && cp .env.example .env && npm install && npm run dev

# 3. AI Service
cd ai-service && cp .env.example .env && pip install -r requirements.txt && uvicorn app.main:app --port 8080

# 4. Frontend
cd frontend && cp .env.example .env && npm install && npm start
```

---

## Verification & Quality Assurance (`136 / 136` Checks)

```bash
# 1. Backend Jest + Supertest (6 suites, 53/53 tests)
cd backend && npm test

# 2. Frontend Jest & Production Build (6 suites, 25/25 tests)
cd frontend && CI=true npm test -- --watchAll=false && npm run build

# 3. Python AI Service Pytest (34/34 tests)
pytest ai-service/tests -v

# 4. Agent Evaluation Harness (24/24 golden cases with real ONNX runtime)
python evals/run_evals.py --mode mock --real-onnx

# 5. Docker Compose Validation
docker compose config -q
```

All 5 automated CI checks (`hygiene`, `backend-qa`, `frontend-qa`, `ai-service-qa`, `docker-compose-validate`) are enforced on every push to `main` via [`.github/workflows/ci.yml`](./.github/workflows/ci.yml). Full interactive browser QA, security findings, and regression guardrails are documented in [`docs/QA_REPORT.md`](./docs/QA_REPORT.md) and [`specs/ANTI_PATTERNS_SPEC.md`](./specs/ANTI_PATTERNS_SPEC.md).
