# ADIA v2.0 — Product & Functional Specification

## 1. Overview

**ADIA** (Adaptive Digital Intelligence for Administration) is a multi-tenant Point-of-Sale (POS), daily operations, and sales analytics web platform tailored for small food businesses (such as Salvadoran pupuserías). Each tenant manages its own product catalog, daily orders, operating calendar, and financial reports with strict per-tenant isolation.

## 2. Core Domains & Functional Requirements

### 2.1 Multi-Tenant Authentication & Account Lifecycle
- **Registration (`POST /api/auth/register`)**: Creates a tenant (`users` row) with `bcrypt` (12 rounds) password hashing, normalized lowercase email, 14-day trial window (`TRIAL_PERIOD_DAYS`), and optional persistent `rememberToken` (stored as SHA-256 hash with 30-day TTL).
- **Login (`POST /api/auth/login`)**: Verifies active status and password hash, clears brute-force counters, issues short-lived `accessToken` (`type: 'access'`) and `refreshToken` (`type: 'refresh'`), and logs `LOGIN` to `audit_logs`.
- **Token Refresh (`POST /api/auth/refresh`)**: Validates `type === 'refresh'` JWT and issues a fresh access token.
- **Remember-Me Restore (`POST /api/auth/login-with-remember`)**: Validates SHA-256-hashed `rememberToken` and expiry (`remember_token_expires_at`).
- **Profile Update (`PUT /api/auth/update-profile`)**: Updates `business_name` and/or password (requires `currentPassword` verification).
- **Password Recovery (`POST /api/auth/forgot-password`, `POST /api/auth/reset-password`)**: Generates a 64-hex token stored exclusively as a SHA-256 hash in `password_resets` (1-hour expiry). Resetting invalidates all `remember_token` sessions.

### 2.2 Product Catalog (`/api/products`)
- Tenant-scoped products with `name`, `masa` (`'maíz'`, `'arroz'`, or `NULL` for beverages/non-dough items), `price` (`NUMERIC(10,2) >= 0`), and `is_small` (eligibility for the 3×\$1.00 bundle pricing).
- Uniqueness enforced per `(user_id, LOWER(name), COALESCE(masa, ''))`.

### 2.3 Order Management & Cross-Item 3×\$1.00 Pricing (`/api/orders`)
- **Cross-Item 3×\$1.00 Promotion**: All items in an order where `product.is_small === true` are pooled together. Every complete group of 3 small items is billed at **\$1.00** total (`0.33 + 0.33 + 0.34`), regardless of dough or filling combination (e.g., 2 *Revuelta* + 1 *Queso* = \$1.00). Remaining small units (`totalSmall % 3`) are billed at their product `unit_price`.
- **Delivery Support**: Optional `is_delivery` flag with validated non-negative `delivery_cost`.
- **Business Day Integrity**: Defaults to `America/El_Salvador` (`UTC-6`) calendar date (`YYYY-MM-DD`). Order creation is blocked (`409 DAY_CLOSED`) if `open_days` marks `business_day` as `is_open = false`.
- **Order Editing**: Transactional update (`BEGIN` / `COMMIT` / `ROLLBACK`) preserving existing `business_day` when omitted.

### 2.4 Operating Calendar (`/api/open-days`)
- Monthly calendar controlling open/closed status per `(user_id, date)`. Days without an explicit record default to open. Supports single-day `PUT` and transactional batch `POST` upserts.

### 2.5 Reporting & CSV Export (`/api/reports`)
- **Daily Report (`GET /api/reports/daily/:date`)**: Totals (orders, sales, delivery fees, delivery count), product breakdown, and top 5 best-sellers.
- **CSV Export (`GET /api/reports/daily/:date/export`)**: UTF-8 BOM (`\uFEFF`) stream formatted for Excel/Sheets with formula-injection neutralization.
- **Period Summary (`GET /api/reports/summary`)**: Chronological `daily_sales`, `totals`, `products_breakdown`, and `top_products` powering interactive bar, line, and pie charts.

### 2.6 Bilingual User Interface (ES / EN)
- Instant `ES | EN` language switcher in both authentication and main navigation headers, persisted in `localStorage` under `adia_lang`.
