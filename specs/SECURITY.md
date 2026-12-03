# ADIA v2.5.1 — Security Architecture & Hardening Controls

## 1. Authentication & Token Hygiene
- **Mandatory Production Secret**: `backend/middleware/auth.js` throws at startup if `JWT_SECRET` is missing when `NODE_ENV === 'production'`. `JWT_SECRET` is never exported or logged.
- **Token-Type Confusion Prevention**: Access tokens carry `type: 'access'`; refresh tokens carry `type: 'refresh'`. Both `authenticateToken` and `optionalAuth` reject refresh tokens (`401 INVALID_TOKEN_TYPE`), and `/api/auth/refresh` rejects non-refresh tokens (`401 INVALID_REFRESH_TOKEN`).
- **Hashed Persistent & Reset Tokens**: `remember_token` (30-day expiry) and `password_resets.token` (1-hour expiry) are hashed with **SHA-256** before database persistence or lookup. Raw reset tokens are never printed to `console.log`, never persisted to `audit_logs`, and never returned in JSON outside `NODE_ENV === 'test'`.
- **Password Hashing**: `bcrypt` with cost factor `12` (`BCRYPT_ROUNDS = 12`).

## 2. Multi-Tenant Isolation & Input Validation
- **Tenant Scoping**: Every query on `products`, `orders`, `order_items`, `open_days`, `reports`, `business_profiles`, `business_knowledge_chunks`, and `copilot_audit_logs` filters explicitly by `req.user.id` (server-side injected from JWT; never trusted from client bodies).
- **SQL Injection & Ownership Guard**: `validateOwnership(tableName)` validates `tableName` against `ALLOWED_TABLES = new Set(['orders', 'products', 'open_days'])` and ensures positive integer `:id` parameters before constructing SQL.
- **Parameterized Queries**: All database statements use `$1..$N` (Node `pg`) or `%s` (`psycopg`) bind parameters; query parameter arrays are never logged.
- **Request Body Caps (DoS & Chunked-Transfer Defense)**:
  - Express Gateway (`backend/server.js`) tightens `express.json({ limit: '100kb' })` and `express.urlencoded({ extended: true, limit: '100kb' })`.
  - FastAPI AI Service (`ai-service/app/main.py`) enforces `AI_MAX_BODY_BYTES` (`65536` bytes = `64 KB`) on **both** the `Content-Length` header (fast reject) and actual streamed `await request.body()` length (blocking `Transfer-Encoding: chunked` bypasses) with HTTP `413`.
  - `/v1/chat` additionally bounds `ChatMessage.content` (`<= 2000`), `ChatRequest.message` (`<= 2000`), and combined prompt + history characters (`AI_MAX_TOTAL_INPUT_CHARS = 6000` -> HTTP `422`).
- **Numeric & Date Validation**: Route handlers validate `YYYY-MM-DD` date strings, positive integer quantities, non-negative prices/delivery fees, and boolean flags prior to database writes.

## 3. Dual-Layer Service-to-Service Auth (Cloud Run IAM + HMAC)
- **Outer Layer (GCP Cloud Run IAM + OIDC)**:
  - Cloud Run (`adia-ai-service` in `adia-dev`, `us-central1`) is deployed with `--no-allow-unauthenticated`, runtime identity `adia-ai-runtime@adia-dev.iam.gserviceaccount.com`, and `roles/run.invoker` granted exclusively to `serviceAccount:adia-backend-invoker@adia-dev.iam.gserviceaccount.com`. Unauthenticated requests are rejected at Google Frontend (`401`/`403`) without waking or billing a container instance.
  - `backend/services/gcpAuth.js` signs RS256 service-account JWT assertions using Node built-in `crypto.createSign('RSA-SHA256')` and exchanges them at `https://oauth2.googleapis.com/token` (`5000 ms` abort timeout) for Cloud Run OIDC `id_token`s scoped to `AI_SERVICE_URL` origin, with in-memory caching (`120s` early refresh) and single-flight deduplication.
  - When `REQUIRE_GCP_IAM_AUTH === 'true'`, missing/invalid GCP credentials fail closed (`503 AI_SERVICE_UNAVAILABLE`) before issuing upstream requests. On upstream `401`/`403`, `backend/routes/copilot.js` calls `clearTokenCache()` to self-heal stale/revoked tokens and returns sanitized `503` without leaking IAM details.
- **Inner Layer (FastAPI `X-Internal-Auth` HMAC)**:
  - `ai-service/app/security.py` encodes both `X-Internal-Auth` and `INTERNAL_SERVICE_SECRET` as UTF-8 before `hmac.compare_digest(...)` (preventing `TypeError` 500s on non-ASCII headers) and rate-limits failed authentication attempts (`AI_AUTH_FAIL_IP_RPM = 10/min` per IP -> `429`).

## 4. Multi-Layer Rate Limiting & Trusted Proxy IP Extraction
- **Bounded Memory Stores (512 MB Render / 1 GiB Cloud Run Safe)**:
  - Express `backend/middleware/rateLimit.js` caps every rate-limit `Map` at `10,000` entries with expired + FIFO/LRU eviction. `loginAttempts` in `backend/middleware/auth.js` is likewise bounded.
  - FastAPI `ai-service/app/rate_limit.py` uses a thread-safe `OrderedDict` sliding window (`max_keys = 5000`) instantiated per `create_app()` on `app.state`.
- **Express Gateway Policies (`backend/server.js`, `routes/auth.js`, `routes/copilot.js`)**:
  - CORS (`cors(corsOptions)` + `app.options('*', cors(corsOptions))`) is mounted **before** rate limiters so `429` responses preserve browser CORS headers.
  - Global IP limiter (`/api/*`): `120` req / `60s`.
  - Auth brute-force defense: composite `5` req / `15m` by `${ip}:${normalizedEmail}` **plus** outer per-IP `20` req / `15m` (blocks dummy-email rotation from one IP), and `10` req / `15m` per IP on `/api/auth/refresh` and `/api/auth/reset-password`.
  - Tenant OLTP limiter (`/products`, `/orders`, `/reports`, `/open-days`): `90` req / `60s` per `user:${req.user.id}`.
  - Copilot burst (`10` req / `60s` per user), daily (`40` req / `24h` per user), sync (`3` req / `60s` per user), and profile (`30` req / `60s` per user).
- **AI Service Policies & Rightmost `X-Forwarded-For` (`ai-service/app/rate_limit.py`)**:
  - In `production`, `extract_client_ip` selects the **rightmost** valid IP in `X-Forwarded-For` (appended by Cloud Run's Google Frontend), preventing client-spoofed leftmost `X-Forwarded-For` headers from bypassing IP throttles.
  - Per-route limits: `/v1/chat` (`15/min` per user, `60/min` global), `/v1/index` (`5/min` per user, `20/min` global), `/v1/guard/check` (`30/min` global), `/health` (`60/min` per IP), and failed `X-Internal-Auth` (`10/min` per IP).
- **MCP Server (`mcp-server/server.py`)**: Per-process rate limit (`60` calls / `60s`), `items_json` length cap (`8192` chars), and date-span cap (`<= 366` days).

## 5. Abuse Prevention, Headers & Transport Security
- **Proxy-Aware IP & Audit Scrubbing**: `app.set('trust proxy', 1)` ensures accurate `req.ip` behind Render/Nginx reverse proxies. `logAudit` scrubs sensitive fields.
- **Security Headers**: Express uses `helmet` (with `x-powered-by` disabled); FastAPI attaches `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Cache-Control: no-store` on every response.
- **CSV Formula Injection Neutralization**: `escapeCsvCell` prefixes leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters with `'` and properly escapes quotes (`""`).
- **Error Confidentiality**: Production error responses omit stack traces, raw DB errors, `AI_SERVICE_URL`, and IAM/Gemini secrets.
