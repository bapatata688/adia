# ADIA v2.0 — System Architecture

## 1. Monorepo Layout

```text
adia/
├── backend/                  # Express.js REST API + Jest/Supertest QA
│   ├── config/database.js    # PostgreSQL pool & SSL resolver
│   ├── middleware/auth.js    # JWT verification, rate limiting, ownership, audit
│   ├── routes/               # auth, products, orders, reports, openDays
│   ├── __tests__/            # Unit & API integration suites (mocked DB)
│   └── server.js             # Express app entrypoint & graceful shutdown
├── frontend/                 # React 18 SPA + Tailwind CSS + Recharts
│   ├── public/               # Static HTML shell & PWA manifest
│   ├── src/
│   │   ├── components/       # Auth, Dashboard, Orders, Products, Reports, Charts, OpenDays
│   │   ├── i18n/             # LanguageContext + ES/EN dictionaries
│   │   ├── services/         # Axios instance, refresh queue, TokenManager
│   │   └── utils/            # America/El_Salvador date utilities
│   └── nginx.conf            # Production SPA Nginx configuration
├── database/
│   ├── schema.sql            # Idempotent PostgreSQL DDL + updated_at triggers
│   └── seed.js               # Demo Salvadoran pupusería dataset
├── specs/                    # Spec-Driven Development (SDD) documentation
├── Dockerfile.backend        # Production Node 20 Alpine backend image
├── Dockerfile.frontend       # Multi-stage Node build + Nginx Alpine frontend image
├── docker-compose.yml        # PostgreSQL 16 + Backend + Frontend orchestration
├── render.yaml               # Render Blueprint for API + PostgreSQL
└── .github/workflows/ci.yml  # Automated CI (Backend Jest, Frontend Jest+Build, Compose)
```

## 2. Runtime Architecture

```mermaid
flowchart LR
  User["Browser / Mobile SPA (React 18 + Tailwind + Recharts)"]
  FE["Nginx / Vercel Static Host"]
  API["Express.js API (Node 20, Helmet, CORS, JWT)"]
  PG[("PostgreSQL 16 (Multi-Tenant OLTP)")]

  User -->|"HTTPS / Static Assets"| FE
  User -->|"REST JSON + Bearer JWT"| API
  API -->|"pg Pool (Parameterized SQL)"| PG
```

## 3. Key Architectural Decisions

1. **Single-Query Order Aggregation**: `GET /api/orders` uses `LEFT JOIN order_items` + `LEFT JOIN products` with `json_agg(...) FILTER (WHERE oi.id IS NOT NULL)` to eliminate N+1 database round-trips.
2. **Timezone Consistency (`America/El_Salvador`)**: Both backend (`Intl.DateTimeFormat('en-CA', { timeZone: 'America/El_Salvador' })`) and frontend (`dateUtils.js`) compute business dates in `UTC-6` without UTC-midnight off-by-one shifts.
3. **Refresh-Token Concurrency Queue**: `frontend/src/services/api.js` serializes concurrent `401` responses behind a single `/api/auth/refresh` call (`isRefreshing` + `failedQueue`), avoiding race conditions and preserving `adia_lang` across session resets.
4. **Transactional Order & Batch Day Writes**: Order creation/updates and batch open-day updates acquire dedicated pool clients (`BEGIN` / `COMMIT` / `ROLLBACK` / `finally release()`).
5. **Testable Server Export**: `backend/server.js` exports `app` without binding a TCP port during `require()`, enabling in-process Supertest execution.
