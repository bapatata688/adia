# ADIA v2.5.6 — Quality Assurance Plan

## 1. Test Strategy
ADIA v2.5.6 uses automated unit, integration, ML guard, interactive browser QA (offline Chrome CDP across 4 viewports), and agent evaluation suites running offline without external database or LLM dependencies, paired with production build and container configuration checks. Detailed post-QA execution evidence and regression prevention rules are documented in [`docs/QA_REPORT.md`](../docs/QA_REPORT.md) and [`specs/ANTI_PATTERNS_SPEC.md`](./ANTI_PATTERNS_SPEC.md).

## 2. Backend Test Suite (`backend/__tests__/`)
Executed via `cd backend && npm test` (`jest --runInBand`, 6 suites, 53/53 tests):

| Suite | Coverage Targets |
| --- | --- |
| `auth.test.js` | Refresh token rejected as access token (`401 INVALID_TOKEN_TYPE`); `optionalAuth` rejects refresh tokens; `ENFORCE_TRIAL=true` returns `403 TRIAL_EXPIRED`; `validateOwnership` table allowlist & integer ID check before SQL; `PUT /api/auth/update-profile` `$1`/`$2` SQL placeholders; `forgot-password` SHA-256 hashing & zero token leakage in `audit_logs`; `/refresh` rejects access tokens. |
| `ordersAndReports.test.js` | Cross-item `3×$1.00` calculation (`2 small item A + 1 small item B = $1.00`, remainder billed at regular price); `GET /api/orders` single aggregated SQL query (no N+1); negative `delivery_cost` rejected (`400`); closed `open_days` rejected on both `POST /api/orders` and `PUT /api/orders/:id` (`409 DAY_CLOSED`); `PUT /api/orders/:id` preserves `business_day`; CSV export handles PostgreSQL `NUMERIC` strings, formula injection neutralization, and UTF-8 BOM; `POST /api/products` allows `price: 0` & validates numeric `:id`; `/health` `200`/`503` DB probe. |
| `copilot.test.js` | Tenant-scoped `GET /api/copilot/profile`; server-side `req.user.id` injection & `X-Internal-Auth` header on `POST /api/copilot/chat` (ignoring client-supplied `user_id`); `503 AI_SERVICE_UNAVAILABLE` when `AI_SERVICE_URL` is unset. |
| `rateLimitAndSecurity.test.js` | `x-powered-by` disabled and JSON `> 100 KB` payloads rejected (`413`) with CORS headers; global `/api`, auth dual-lock (`ip:email` + `ip`), and per-tenant Copilot rate limiters (`429`); RS256 Google OIDC `id_token` signing, single-flight caching, fail-closed `REQUIRE_GCP_IAM_AUTH=true`, and `getCloudRunIdToken()` `503 AI_SERVICE_UNAVAILABLE` errors. |
| `i18nAndBugFixes.test.js` | `resolveRequestLang` / `tBackend` ES-default & `Accept-Language: en` negotiation; strict `isValidDateString` calendar validation (`2026-02-31` -> `400`, leap-year `2024-02-29` allowed); `PUT /api/auth/update-profile` empty `businessName` validation; localized `429` rate-limit errors, `413`/`422` `AI_INPUT_TOO_LARGE` mapping, `AI_SERVICE_UNAVAILABLE` localization, and EN/ES daily CSV exports. |
| `qaRegression.test.js` | PostgreSQL OID `1082` raw `DATE` parsing & invalid `Date` handling; non-object JSON payload rejection (`null`/`[]`), non-string credential type checks, finite `NUMERIC(10,2)` / `INT4` / quantity / `bcrypt <= 128` bounds, concurrent `23505` duplicate-email `409`; unified `{ error, message }` contract on `orders.js`; dynamic `NODE_ENV` `5xx` error/stack suppression; whitespace-prefixed CSV formula-injection neutralization. |

## 3. Frontend Test Suite (`frontend/src/`)
Executed via `cd frontend && CI=true npm test -- --watchAll=false` (6 suites, 25/25 tests):

| Suite | Coverage Targets |
| --- | --- |
| `App.test.js` | Renders ADIA login UI without crashing and verifies live `ES \| EN` language toggle. |
| `dateUtils.test.js` | `America/El_Salvador` (`UTC-6`) date conversion across UTC midnight boundaries; ISO/Date normalization; leap-year month boundaries; `formatDayNumber` without UTC shift. |
| `i18nAndPricing.test.js` | `LanguageProvider` default `'es'`, toggle to `'en'`, `localStorage` persistence; `computeOrderPreview` cross-item `3×$1.00` live pricing; `TokenManager` safe JSON parsing and selective `clearAll()` preserving `adia_lang`. |
| `copilot.test.js` | Renders bilingual ADIA Copilot chat UI and Business Profile (RAG) form, verifying profile fetch on tab switch. |
| `apiService.test.js` | `Accept-Language` header injection from `localStorage` (`adia_lang`, default `'es'`); `reportsAPI.exportCSV` `lang` query parameter forwarding; `refreshError` normalization across triggering and queued `401` callers; missing `originalRequest.headers` guard during token refresh. |
| `qaRegressions.test.js` | Synchronous `useRef` double-submit locks (`Copilot`, `Login`, `NewOrder`, `Products`); `America/El_Salvador (UTC-6)` month initialization & UTC-midnight boundary accuracy in `MonthlyCharts` and `OpenDays`; empty Business Profile validation (`copilot.emptyProfileError`); `10`-turn / `6,000`-char history budget parity; `api.js` / `Login.js` fallback extraction for `data.message`; responsive `xl:` header & FAB clearance regressions. |

## 4. Python AI Service & Agent Eval Harness (`ai-service/tests/` & `evals/`)
- Executed via `pytest ai-service/tests -v` (34/34 tests: 26 baseline + 8 regression tests in `test_qa_regression.py`): `/health`, `X-Internal-Auth` rejection, multi-tenant `pgvector` indexing & orphan chunk pruning (`AND p.user_id = %s` defense-in-depth in `get_top_products`), grounded tool outputs, localized `MockLLMProvider` `CitedMetric` labels/units and non-empty simulation fallback when zero `is_small` products exist, prompt-injection & `user`+`assistant` history-smuggling + zero-width Unicode blocking, streaming `64 KB` body cap + negative `Content-Length` `400` rejection, strict calendar date validators in tool schemas, `3×$1.00` simulation parity (`promo_rule`), numeric-equality `US$`/`$` grounding verification (zero substring bypass), `prompt_guard_head.onnx` thread-safe loading, and `mcp-server/server.py` `mcp 1.x` `FastMCP` / `mcp 2.x` `MCPServer` compatibility (`QA-MCP-02`), fail-closed `ADIA_TENANT_USER_ID`, singleton pool & error sanitization.
- Executed via `python evals/run_evals.py --mode mock --real-onnx` (24/24 cases, bringing total automated checks to `136/136`): 24-case bilingual (`ES \| EN`) regression suite enforcing `guard_f1`, `benign_fpr`, `tool_selection_accuracy`, `isolation_pass_rate`, and `numeric_grounding_rate`.

## 5. Build, Interactive Browser QA & Infrastructure Verification
- **Frontend Production Build**: `cd frontend && npm run build` completes with zero compilation errors.
- **Interactive Browser QA (Offline CDP)**: All 9 views verified across `375x812` (Mobile), `768x1024` (Tablet), `1024x768` (`lg:`), and `1280x800` (`xl:`) with zero horizontal overflow (`scrollWidth <= innerWidth`), zero `console.error`/`pageerror`, XSS payload safety, and bounded read-only live smoke checks on Vercel + Render `/health`.
- **Docker Compose Validation**: `docker compose config -q` validates `db` (`pgvector/pgvector:pg16`), `ai-service`, `backend`, and `frontend` service definitions.
- **CI Pipeline**: `.github/workflows/ci.yml` enforces all 5 jobs (`hygiene`, `backend-qa`, `frontend-qa`, `ai-service-qa`, `docker-compose-validate`) on every push and pull request to `main`.
- **QA & Anti-Patterns Artifacts**: See [`docs/QA_REPORT.md`](../docs/QA_REPORT.md) and [`specs/ANTI_PATTERNS_SPEC.md`](./ANTI_PATTERNS_SPEC.md).
