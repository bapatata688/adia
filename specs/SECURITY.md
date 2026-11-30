# ADIA v2.0 — Security Architecture & Hardening Controls

## 1. Authentication & Token Hygiene
- **Mandatory Production Secret**: `backend/middleware/auth.js` throws at startup if `JWT_SECRET` is missing when `NODE_ENV === 'production'`. `JWT_SECRET` is never exported or logged.
- **Token-Type Confusion Prevention**: Access tokens carry `type: 'access'`; refresh tokens carry `type: 'refresh'`. Both `authenticateToken` and `optionalAuth` reject refresh tokens (`401 INVALID_TOKEN_TYPE`), and `/api/auth/refresh` rejects non-refresh tokens (`401 INVALID_REFRESH_TOKEN`).
- **Hashed Persistent & Reset Tokens**: `remember_token` (30-day expiry) and `password_resets.token` (1-hour expiry) are hashed with **SHA-256** before database persistence or lookup. Raw reset tokens are never printed to `console.log`, never persisted to `audit_logs`, and never returned in JSON outside `NODE_ENV === 'test'`.
- **Password Hashing**: `bcrypt` with cost factor `12` (`BCRYPT_ROUNDS = 12`).

## 2. Multi-Tenant Isolation & Input Validation
- **Tenant Scoping**: Every query on `products`, `orders`, `order_items`, `open_days`, and `reports` filters explicitly by `req.user.id`.
- **SQL Injection & Ownership Guard**: `validateOwnership(tableName)` validates `tableName` against `ALLOWED_TABLES = new Set(['orders', 'products', 'open_days'])` and ensures positive integer `:id` parameters before constructing SQL.
- **Parameterized Queries**: All database statements use `$1..$N` bind parameters; `config/database.js` never logs query parameter arrays.
- **Numeric & Date Validation**: Route handlers validate `YYYY-MM-DD` date strings, positive integer quantities, non-negative prices/delivery fees, and boolean flags prior to database writes.

## 3. Abuse Prevention & Transport Security
- **Composite Rate Limiting**: `rateLimitLogin` normalizes email (`trim().toLowerCase()`), keys attempts by `${ip}:${normalizedEmail}`, prunes expired windows in memory, and applies to `/login`, `/register`, `/forgot-password`, and `/login-with-remember`.
- **Proxy-Aware IP & Audit Scrubbing**: `app.set('trust proxy', 1)` ensures accurate `req.ip` behind Render/Nginx reverse proxies. `logAudit` uses `req.ip` and `scrubSensitiveFields` prevents credential/token leakage.
- **Strict CORS & Helmet**: Explicit origin allowlist parsed from comma-separated `FRONTEND_URL` plus local/configured origins, applied uniformly to both standard requests and `app.options('*', cors(corsOptions))`.
- **CSV Formula Injection Neutralization**: `escapeCsvCell` prefixes leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters with `'` and properly escapes quotes (`""`).
- **Error Confidentiality**: Production error responses omit stack traces and raw database error messages (`500` generic messages only).
