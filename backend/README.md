# ADIA Backend — Express OLTP API & Zero-Trust Copilot Gateway

Node.js 20 / Express API handling multi-tenant POS transactions, JWT session lifecycle, rate limiting, and authenticated OIDC + HMAC proxying to the private Python `ai-service`.

## Key Modules

- `server.js` — Express setup (`trust proxy`, `helmet`, CORS before rate limiters, `100 KB` JSON limit, `/health` DB probe).
- `middleware/auth.js` — `access` vs `refresh` JWT enforcement, `validateOwnership` table allowlists, `audit_logs` scrubbing, bounded login tracking.
- `middleware/rateLimit.js` — Bounded `Map` (`MAX_ENTRIES = 10,000`) rate limiters for `/api/*`, dual-lock auth (`ip:email` + `ip`), tenant OLTP routes, and Copilot endpoints.
- `services/gcpAuth.js` — Dependency-free RS256 service-account signer & Google OIDC `id_token` exchanger (`5000 ms` timeout, `120s` early refresh, single-flight cache, fail-closed `REQUIRE_GCP_IAM_AUTH=true`).
- `routes/orders.js` & `routes/reports.js` — Single-query `LEFT JOIN + json_agg` order fetching, cross-item `3×$1.00` pricing, `409 DAY_CLOSED` guards on `POST` & `PUT`, `UTC-6` dates, and formula-safe CSV export.
- `routes/copilot.js` — Server-side `req.user.id` injection, RAG profile CRUD, `55s` upstream timeout, and OIDC cache reset on `401`/`403`.

## Commands

```bash
cp .env.example .env
npm install
npm test        # 5 suites, 45/45 Jest + Supertest tests (auth, ordersAndReports, copilot, rateLimitAndSecurity, i18nAndBugFixes)
npm run dev     # local dev server
```
