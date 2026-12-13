# ADIA Frontend — React 18 Bilingual POS & Copilot UI

Single-Page Application built with React 18, Tailwind CSS, and Recharts, deployed on **Vercel** (`https://adia-iota.vercel.app`).

## Key Capabilities

- **Instant `ES | EN` Toggle**: `src/i18n/` persists user language preference across sessions and renders localized feedback for `429` rate limits and `503` quota states.
- **Single-Flight Auth (`src/services/api.js` & `tokenManager.js`)**: Automatically queues concurrent `401` responses behind one `POST /api/auth/refresh` call while keeping `60s` timeouts on Copilot endpoints.
- **Timezone-Safe POS & Analytics (`src/utils/dateUtils.js`)**: Aligns operating calendars, daily orders, cross-item `3×$1.00` live cart previews, and Recharts reports to `America/El_Salvador (UTC-6)`.
- **ADIA Copilot & RAG UI (`src/components/Copilot.js`)**: Interactive assistant chat displaying Guard, Tool, and Numeric Grounding badges alongside a Business Profile form synced to `pgvector`.

## Commands

```bash
cp .env.example .env
npm install
CI=true npm test -- --watchAll=false    # 5 suites, 19/19 tests (App, dateUtils, i18nAndPricing, copilot, apiService)
npm run build                           # production bundle
```
