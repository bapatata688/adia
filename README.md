# ADIA v2.0 — Adaptive Digital Intelligence for Administration

[![CI](https://github.com/bapatata688/adia/actions/workflows/ci.yml/badge.svg)](https://github.com/bapatata688/adia/actions/workflows/ci.yml)

> 🌐 **Language / Idioma:** **English** | [Español](./README.es.md)

**ADIA** is a multi-tenant Point-of-Sale (POS), operating calendar, and sales analytics web application built with **React 18**, **Tailwind CSS**, **Express.js**, and **PostgreSQL**. Tailored for small and food-service businesses (supporting product variants, dough/option tags, and cross-item **3×\$1.00** small-item bundles), it provides complete multi-tenant isolation, bilingual **ES | EN** UI, daily CSV exports, and interactive monthly charts.

## Live Deployment

| Layer | Hosting | URL |
|---|---|---|
| **Frontend SPA** | Vercel | [https://adia-iota.vercel.app](https://adia-iota.vercel.app) |
| **Backend REST API** | Render | [https://adminia-backend.onrender.com/health](https://adminia-backend.onrender.com/health) |
| **PostgreSQL DB** | Neon Serverless | Managed PostgreSQL (`sslmode=require`) |

> Built iteratively from **2025** (`v1.0.0`, `33` preserved 2025 commits across unified backend + frontend history) through **2026 SDD Hardening (`v2.0.0`)** with **25 automated tests** (`17` Backend Jest + Supertest, `8` Frontend Jest + RTL).

---

## Architecture

```mermaid
flowchart LR
  Client["Browser / Mobile SPA (React 18 + Tailwind + Recharts)"]
  Nginx["Frontend Static Host (Nginx / Vercel)"]
  API["Express.js REST API (JWT, Helmet, CORS)"]
  DB[("PostgreSQL 16 (Multi-Tenant Schema)")]

  Client -->|"Static Assets"| Nginx
  Client -->|"HTTPS JSON + Bearer JWT"| API
  API -->|"Parameterized SQL (pg Pool)"| DB
```

### Repository Structure

- `backend/` — Node.js / Express.js REST API, JWT & RBAC/ownership middleware, Jest + Supertest QA suite.
- `frontend/` — React 18 SPA, bilingual `ES | EN` i18n context, Recharts monthly analytics, and Jest + React Testing Library tests.
- `database/` — Idempotent PostgreSQL DDL (`schema.sql`) and demo business dataset seed (`seed.js`).
- `specs/` — Spec-Driven Development documentation ([SPEC](./specs/SPEC.md), [ARCHITECTURE](./specs/ARCHITECTURE.md), [SECURITY](./specs/SECURITY.md), [QA_PLAN](./specs/QA_PLAN.md)).
- `Dockerfile.backend`, `Dockerfile.frontend`, `docker-compose.yml` — Containerized local/production stack.
- `render.yaml`, `frontend/vercel.json` — Cloud deployment blueprints.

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
