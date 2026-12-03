# ADIA v2.5 — Adaptive Digital Intelligence for Administration

[![CI](https://github.com/bapatata688/adia/actions/workflows/ci.yml/badge.svg)](https://github.com/bapatata688/adia/actions/workflows/ci.yml)

> 🌐 **Language / Idioma:** **English** | [Español](./README.es.md)

**ADIA** is a multi-tenant Point-of-Sale (POS), operating calendar, sales analytics, and **Agentic Business Copilot** web platform built with **React 18**, **Tailwind CSS**, **Express.js**, **Python FastAPI + Pydantic v2**, **ONNX Runtime**, and **PostgreSQL (`pgvector`)**. Tailored for small and food-service businesses (supporting product variants, dough/option tags, and cross-item **3×\$1.00** small-item bundles), it combines deterministic OLTP integrity with a tenant-isolated AI assistant, trained ONNX prompt-injection guard, Eval Harness, and MCP Server.

## Live Deployment

| Layer | Hosting | URL |
|---|---|---|
| **Frontend SPA** | Vercel | [https://adia-iota.vercel.app](https://adia-iota.vercel.app) |
| **Backend OLTP & Gateway** | Render | [https://adminia-backend.onrender.com/health](https://adminia-backend.onrender.com/health) |
| **AI Microservice (v2.5)** | Google Cloud Run (`1 GiB` Free Tier) | `ai-service/` (FastAPI + Pydantic v2 + ONNX Runtime) |
| **PostgreSQL + `pgvector`** | Neon Serverless | Managed PostgreSQL (`sslmode=require`, `vector(384)` HNSW) |

> Built iteratively from **2025** (`v1.0.0`, `33` preserved 2025 commits) through **2026 SDD Production Hardening (`v2.0.0`)** to **Agentic Copilot + ONNX SLM + pgvector + MCP (`v2.5.0`)**.

---

## Architecture

```mermaid
flowchart LR
  Client["React 18 SPA (Vercel)<br/>POS + Charts + ADIA Copilot (ES/EN)"]
  API["Express.js Gateway (Render)<br/>JWT Auth -> injects user_id -> X-Internal-Auth"]
  AI["FastAPI + Pydantic v2 (Cloud Run)<br/>3-Layer Guard + Gemini Agent + Verifier"]
  ONNX["Shared ONNX Runtime (CPU)<br/>Multilingual 384d + prompt_guard_head.onnx"]
  DB[("Neon PostgreSQL + pgvector<br/>OLTP Tables + business_knowledge_chunks")]
  MCP["MCP Server (Python FastMCP)<br/>5 Read-Only Tenant-Scoped Tools"]

  Client -->|"HTTPS + Bearer JWT"| API
  API -->|"OLTP SQL"| DB
  API -->|"POST /v1/chat & /v1/index"| AI
  AI -->|"Embed & Classify (0 MB extra RAM)"| ONNX
  AI -->|"SQL + Cosine Search (WHERE user_id = $1)"| DB
  MCP -->|"Read-Only Tools"| DB
```

### Repository Structure

- `backend/` — Node.js / Express.js REST API & Copilot gateway, JWT & ownership middleware, Jest + Supertest QA suite.
- `ai-service/` — Python 3.12 + FastAPI + Pydantic v2 microservice (`google-genai` Interactions API, local 384d ONNX embeddings, 3-layer prompt-injection guard, `pgvector` indexer, numeric grounding verifier, `pytest`).
- `ml/prompt_guard/` — Reproducible CPU training & ONNX export pipeline on `xTRam1/safe-guard-prompt-injection`, `deepset/prompt-injections`, and bilingual ADIA calibration data + Colab T4 Transformer fine-tuning notebook.
- `evals/` — Automated Agent Evaluation Harness (`golden_dataset.json`, Guard F1, Tool Accuracy, Cross-Tenant Isolation, Numeric Grounding).
- `mcp-server/` — Stdio Model Context Protocol (`FastMCP`) server exposing ADIA's 5 read-only tenant-scoped tools.
- `frontend/` — React 18 SPA, bilingual `ES | EN` UI, Recharts monthly analytics, ADIA Copilot & Business Profile (`pgvector`) manager, Jest + RTL tests.
- `database/` — Idempotent PostgreSQL + `pgvector` DDL (`schema.sql`) and demo business dataset seed (`seed.js`).
- `specs/` — Spec-Driven Development documentation ([SPEC](./specs/SPEC.md), [AGENTIC_COPILOT_SPEC](./specs/AGENTIC_COPILOT_SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md)).

---

## Key Features

- **Multi-Tenant Isolation**: Every product, order, open-day record, and report is scoped by `user_id` with ownership and allowlist checks.
- **Cross-Item 3×\$1.00 Promo Engine**: Automatically groups all `is_small` items across an order (e.g., 2 *Revuelta* + 1 *Queso* = \$1.00) on both backend calculation and live frontend preview.
- **El Salvador Business Timezone (`UTC-6`)**: Consistent `America/El_Salvador` calendar calculations on server and client.
- **Hardened Security**: Mandatory production `JWT_SECRET`, token-type separation (`access` vs `refresh`), SHA-256 hashed remember & reset tokens, composite rate limiting, CSV formula-injection neutralization, and single-query order aggregation (zero N+1 queries).
- **Bilingual UI (`ES | EN`)**: Instant toggle in both Login and Navbar, persisted in `localStorage`.

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
docker compose up --build
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:5000` (Health check: `GET /health`)
- PostgreSQL: `localhost:5432` (schema auto-applied on first boot)

To seed demo data (`demo@adia.app`):

```bash
cd backend
DATABASE_URL=postgres://postgres:postgres@localhost:5432/adia npm run seed
```

### Option 2: Local Development

1. **Database**:
   ```bash
   psql "$DATABASE_URL" -f database/schema.sql
   ```
2. **Backend**:
   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm run seed   # optional demo dataset
   npm run dev
   ```
3. **Frontend**:
   ```bash
   cd frontend
   cp .env.example .env
   npm install
   npm start
   ```

---

## Running QA Tests & Build

```bash
# Backend Jest + Supertest suite
cd backend && npm test

# Frontend Jest tests & production build
cd frontend && CI=true npm test -- --watchAll=false && npm run build

# Validate Docker Compose definition
docker compose config -q
```
