# ADIA v2.5.1 — Quality Assurance Plan

## 1. Test Strategy
ADIA v2.5.1 uses automated unit, integration, ML guard, and agent evaluation suites running offline without external database or network dependencies, paired with production build and container configuration checks.

## 2. Backend Test Suite (`backend/__tests__/`)
Executed via `cd backend && npm test` (`jest --runInBand`, 5 suites, 45/45 tests):

| Suite | Coverage Targets |
| --- | --- |
| `auth.test.js` | Refresh token rejected as access token (`401 INVALID_TOKEN_TYPE`); `optionalAuth` rejects refresh tokens; `ENFORCE_TRIAL=true` returns `403 TRIAL_EXPIRED`; `validateOwnership` table allowlist & integer ID check before SQL; `PUT /api/auth/update-profile` `$1`/`$2` SQL placeholders; `forgot-password` SHA-256 hashing & zero token leakage in `audit_logs`; `/refresh` rejects access tokens. |
| `ordersAndReports.test.js` | Cross-item `3×$1.00` calculation (`2 small item A + 1 small item B = $1.00`, remainder billed at regular price); `GET /api/orders` single aggregated SQL query (no N+1); negative `delivery_cost` rejected (`400`); closed `open_days` rejected on both `POST /api/orders` and `PUT /api/orders/:id` (`409 DAY_CLOSED`); `PUT /api/orders/:id` preserves `business_day`; CSV export handles PostgreSQL `NUMERIC` strings, formula injection neutralization, and UTF-8 BOM; `POST /api/products` allows `price: 0` & validates numeric `:id`; `/health` `200`/`503` DB probe. |
| `copilot.test.js` | Tenant-scoped `GET /api/copilot/profile`; server-side `req.user.id` injection & `X-Internal-Auth` header on `POST /api/copilot/chat` (ignoring client-supplied `user_id`); `503 AI_SERVICE_UNAVAILABLE` when `AI_SERVICE_URL` is unset. |
| `rateLimitAndSecurity.test.js` | `x-powered-by` disabled and JSON `> 100 KB` payloads rejected (`413`) with CORS headers; global `/api`, auth dual-lock (`ip:email` + `ip`), and per-tenant Copilot rate limiters (`429`); RS256 Google OIDC `id_token` signing, single-flight caching, fail-closed `REQUIRE_GCP_IAM_AUTH=true`, and `getCloudRunIdToken()` `503 AI_SERVICE_UNAVAILABLE` errors. |
| `i18nAndBugFixes.test.js` | `resolveRequestLang` / `tBackend` ES-default & `Accept-Language: en` negotiation; strict `isValidDateString` calendar validation (`2026-02-31` -> `400`, leap-year `2024-02-29` allowed); `PUT /api/auth/update-profile` empty `businessName` validation; localized `429` rate-limit errors, `413`/`422` `AI_INPUT_TOO_LARGE` mapping, `AI_SERVICE_UNAVAILABLE` localization, and EN/ES daily CSV exports. |

## 3. Frontend Test Suite (`frontend/src/`)
Executed via `cd frontend && CI=true npm test -- --watchAll=false` (5 suites, 19/19 tests):

| Suite | Coverage Targets |
| --- | --- |
| `App.test.js` | Renders ADIA login UI without crashing and verifies live `ES \| EN` language toggle. |
| `dateUtils.test.js` | `America/El_Salvador` (`UTC-6`) date conversion across UTC midnight boundaries; ISO/Date normalization; leap-year month boundaries; `formatDayNumber` without UTC shift. |
| `i18nAndPricing.test.js` | `LanguageProvider` default `'es'`, toggle to `'en'`, `localStorage` persistence; `computeOrderPreview` cross-item `3×$1.00` live pricing; `TokenManager` safe JSON parsing and selective `clearAll()` preserving `adia_lang`. |
| `copilot.test.js` | Renders bilingual ADIA Copilot chat UI and Business Profile (RAG) form, verifying profile fetch on tab switch. |
| `apiService.test.js` | `Accept-Language` header injection from `localStorage` (`adia_lang`, default `'es'`); `reportsAPI.exportCSV` `lang` query parameter forwarding; `refreshError` normalization across triggering and queued `401` callers; missing `originalRequest.headers` guard during token refresh. |

## 4. Python AI Service & Agent Eval Harness (`ai-service/tests/` & `evals/`)
- Executed via `pytest ai-service/tests -v` (26/26 tests): `/health` (`2.5.1`), `X-Internal-Auth` rejection, multi-tenant `pgvector` indexing & orphan chunk pruning, grounded tool outputs, localized `MockLLMProvider` `CitedMetric` labels/units and single-language RAG snippets, prompt-injection & history-smuggling blocking, `3×$1.00` simulation parity, `US$`/`$` numeric grounding verification, and `prompt_guard_head.onnx` loading.
- Executed via `python evals/run_evals.py --mode mock --real-onnx` (24/24 cases, bringing total automated checks to `114/114`): 24-case bilingual (`ES \| EN`) regression suite enforcing `guard_f1`, `benign_fpr`, `tool_selection_accuracy`, `isolation_pass_rate`, and `numeric_grounding_rate`.

## 5. Build & Infrastructure Verification
- **Frontend Production Build**: `cd frontend && npm run build` completes with zero compilation errors.
- **Docker Compose Validation**: `docker compose config -q` validates `db` (`pgvector/pgvector:pg16`), `ai-service`, `backend`, and `frontend` service definitions.
- **CI Pipeline**: `.github/workflows/ci.yml` enforces all 5 jobs (`hygiene`, `backend-qa`, `frontend-qa`, `ai-service-qa`, `docker-compose-validate`) on every push and pull request to `main`.
