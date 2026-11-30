# ADIA v2.0 — Quality Assurance Plan

## 1. Test Strategy
ADIA v2.0 uses automated unit and integration tests running offline without external database or network dependencies, paired with production build and container configuration checks.

## 2. Backend Test Suite (`backend/__tests__/`)
Executed via `cd backend && npm test` (`jest --runInBand`):

| Suite | Coverage Targets |
| --- | --- |
| `auth.test.js` | Refresh token rejected as access token (`401 INVALID_TOKEN_TYPE`); `optionalAuth` rejects refresh tokens; `ENFORCE_TRIAL=true` returns `403 TRIAL_EXPIRED`; `validateOwnership` table allowlist & integer ID check before SQL; `PUT /api/auth/update-profile` `$1`/`$2` SQL placeholders; `forgot-password` SHA-256 hashing & zero token leakage in `audit_logs`; `/refresh` rejects access tokens. |
| `ordersAndReports.test.js` | Cross-item `3×$1.00` calculation (`2 revueltas + 1 queso = $1.00`, remainder billed at regular price); `GET /api/orders` single aggregated SQL query (no N+1); negative `delivery_cost` rejected (`400`); closed `open_days` rejected (`409 DAY_CLOSED`); `PUT /api/orders/:id` preserves `business_day`; CSV export handles PostgreSQL `NUMERIC` strings, formula injection neutralization, and UTF-8 BOM; `POST /api/products` allows `price: 0` & validates numeric `:id`; `/health` `200`/`503` DB probe. |

## 3. Frontend Test Suite (`frontend/src/`)
Executed via `cd frontend && CI=true npm test -- --watchAll=false`:

| Suite | Coverage Targets |
| --- | --- |
| `App.test.js` | Renders ADIA login UI without crashing and verifies live `ES \| EN` language toggle. |
| `dateUtils.test.js` | `America/El_Salvador` (`UTC-6`) date conversion across UTC midnight boundaries; ISO/Date normalization; leap-year month boundaries; `formatDayNumber` without UTC shift. |
| `i18nAndPricing.test.js` | `LanguageProvider` default `'es'`, toggle to `'en'`, `localStorage` persistence; `computeOrderPreview` cross-item `3×$1.00` live pricing; `TokenManager` safe JSON parsing and selective `clearAll()` preserving `adia_lang`. |

## 4. Build & Infrastructure Verification
- **Frontend Production Build**: `cd frontend && npm run build` completes with zero compilation errors.
- **Docker Compose Validation**: `docker compose config -q` validates `db`, `backend`, and `frontend` service definitions.
- **CI Pipeline**: `.github/workflows/ci.yml` enforces all checks on every push and pull request to `main`.
