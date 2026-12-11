# PHASE-2.1-REVIEW.md — Security Defect Review & Corrections Report

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System 2.0
**Scope:** Phase 2.1 Defect Review & Migration/Test Hardening Only (Phase 3 not started; zero production connection; zero real data migrated)
**Database Verification Status:** **NOT VERIFIED ON LIVE DB** — Local Docker, Supabase CLI, and PostgreSQL (`psql`) are not installed on this machine, so all 33 PostgreSQL/Supabase acceptance tests remain **NOT RUN**.

---

## 1. Concise Defect Report & Corrections Applied

### Defect 1 — `private` Schema Permission Conflict (`202612100003_rls_and_grants.sql`)
- **Defect:** Migration `0003` revoked all permissions on schema `private` and all functions inside `private` from `authenticated`, while `SELECT`/`INSERT`/`UPDATE` RLS policies and the `customers` trigger evaluate `private.current_shop_id()`, `private.current_user_role()`, and `private.normalize_phone(TEXT)` in the `authenticated` caller context. Under PostgreSQL, every `authenticated` query against RLS-protected tables would fail with `permission denied for schema private`.
- **Correction:**
  - Granted minimum required `USAGE` on schema `private` to `authenticated` (not `CREATE`, and not to `anon`/`PUBLIC`).
  - Granted `EXECUTE` on `private.current_shop_id()`, `private.current_user_role()`, and pure `IMMUTABLE` `private.normalize_phone(TEXT)` to `authenticated`.
  - Kept internal mutation/auth helpers (`private.require_active_member`, `private.compute_bill_payload`, `private.resolve_bill_customer`) and trigger functions revoked from `PUBLIC`, `anon`, and `authenticated`.
  - Confirmed `current_shop_id()` and `current_user_role()` remain `SECURITY DEFINER` with `SET search_path = pg_catalog, public`.

### Defect 2 — Missing Server-Side Offline GST Enforcement (`202612100004_rpcs_billing_and_catalog.sql`)
- **Defect:** `create_bill_atomic` accepted `p_offline_ref` and `p_bill_type = 'gst'` without checking `shop_settings.allow_offline_gst_bills` for the caller's shop, violating Approved Policy #2.
- **Correction:**
  - Added a server-side check inside `create_bill_atomic` (after `require_active_member` and idempotency replay, and **before** `bill_sequences` allocation or stock locking): when `v_offline_ref IS NOT NULL AND p_bill_type = 'gst'`, queries `public.shop_settings` by server-derived `v_shop_id`; if `NOT COALESCE(allow_offline_gst_bills, false)`, raises `OFFLINE_GST_DISABLED` (`P0001`).
  - Added 4 acceptance test cases (`OFFLINE-01` through `OFFLINE-04`) to both `supabase/tests/security_acceptance.sql` and `tests/security-acceptance.mjs`.

### Defect 3 — Unvalidated Payment Modes (`202612100001_core_schema.sql`, `202612100004_rpcs_billing_and_catalog.sql`)
- **Defect:** `bills.payment_mode`, `shop_settings.default_payment_mode`, `create_bill_atomic`, `update_bill_atomic`, `update_bill_payment_mode`, and `update_shop_settings` accepted arbitrary strings.
- **Application Inspection Findings:** Verified across [`Billing.js`](src/pages/Billing/Billing.js#L1272-L1277), [`Dashboard.js`](src/pages/Dashboard/Dashboard.js#L220-L225), [`Settings.js`](src/pages/Settings/Settings.js#L289-L294), and [`Reports.js`](src/pages/Reports/Reports.js#L310) that the application's exact supported payment modes are:
  `('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit')`.
- **Correction:** Added `CHECK` constraints on `bills.payment_mode` and `shop_settings.default_payment_mode`, and enforced explicit validation against those 6 exact values in `create_bill_atomic`, `update_bill_atomic`, `update_bill_payment_mode`, and `update_shop_settings` (rejecting unsupported strings such as `'Bitcoin'` or `'UPI'` with `INVALID_PAYMENT_MODE` / `22023`). Added `PAY-01` acceptance test.

### Defect 4 — Cross-Test State Coupling in `tests/security-acceptance.mjs`
- **Defect:** `ROLE-02`, `ROLE-03`, `RLS-02`, `CONC-07`, `ROLE-04`, and `ROLE-05` depended on `savedBill` created by `CONC-01`; `CONC-02` depended on remaining stock from earlier concurrency tests; and `STOR-02` depended on `STOR-01` having uploaded a file (if `STOR-01` failed, `STOR-02` could misleadingly pass with a `404`!).
- **Correction:**
  - Replaced shared mutable fixtures with explicit fail-fast per-test fixture helpers (`seedProduct`, `seedBill`, `seedStorageObject`) that assert HTTP `200` setup before executing security assertions.
  - Kept unique `runId` UUIDs and emails per run so repeated executions cannot contaminate each other.
  - Preserved non-local URL refusal (`DEV_SUPABASE_URL` guard).
  - Clarified `finally` cleanup behavior for storage objects, auth users, and immutable-audit shop rows (`supabase db reset`).

---

## 2. Files Changed in Phase 2.1

1. [`supabase/migrations/202612100001_core_schema.sql`](supabase/migrations/202612100001_core_schema.sql) — Added `CHECK` constraints for the 6 supported payment modes on `shop_settings.default_payment_mode` and `bills.payment_mode`.
2. [`supabase/migrations/202612100003_rls_and_grants.sql`](supabase/migrations/202612100003_rls_and_grants.sql) — Added minimum `USAGE` on `private` and `EXECUTE` on `current_shop_id()`, `current_user_role()`, and `normalize_phone(TEXT)` for `authenticated`.
3. [`supabase/migrations/202612100004_rpcs_billing_and_catalog.sql`](supabase/migrations/202612100004_rpcs_billing_and_catalog.sql) — Added server-side `allow_offline_gst_bills` check in `create_bill_atomic` and payment-mode validation across all 4 bill/settings RPCs.
4. [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) — Added `PRIV-01`, `PAY-01`, and `OFFLINE-01..04` assertions.
5. [`tests/security-acceptance.mjs`](tests/security-acceptance.mjs) — Eliminated cross-test state coupling, added `PRIV-01`, `OFFLINE-01..04`, and `PAY-01` (31 total HTTP/E2E cases).
6. [`PHASE-2.1-REVIEW.md`](PHASE-2.1-REVIEW.md) — This defect review report.

*(Zero billing application files under `src/**` or `index.html` were modified.)*

---

## 3. Syntax & Existing v1.0 Regression Results

| Check | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **JS Syntax Check** | `node --check tests/security-acceptance.mjs` | **PASS** (`exit 0`) | Zero syntax errors. |
| **v1.0 Regression Suite** | `node tests/run-tests.js` | **16 PASSED, 0 FAILED** (`exit 0`) | Existing local billing, rollback, stock, and performance suite intact. |
| **Phase 2.1 E2E Security Suite** | `node tests/security-acceptance.mjs` | **0 PASSED, 0 FAILED, 31 NOT RUN** (`exit 2`) | Missing local Docker / Supabase stack & `.env.dev`. |
| **Phase 2.1 SQL Verification** | `supabase/tests/security_acceptance.sql` | **NOT RUN** | Missing Docker / Supabase CLI / `psql`. |

---

## 4. Updated Acceptance Test Inventory (33 Tests Total)

- **SQL Catalog & Transaction Suite (`supabase/tests/security_acceptance.sql`):**
  - `SEC-01` (`ENABLE` + `FORCE RLS` across 11 tables), `SEC-02` (`SECURITY DEFINER` ownership, `BYPASSRLS`, `search_path`), plus SQL-level checks for `AUTH-01/03/04`, `TENANT-01`, `ROLE-01/02/03/05`, `RLS-01`, `STOCK-02/03`, `BILL-02/04`, `AUDIT-01`, `PRIV-01`, `PAY-01`, `OFFLINE-01..04`.
- **Node E2E Suite (`tests/security-acceptance.mjs` — 31 Cases):**
  - `PRIV-01` (private schema grants + customer trigger + internal helper denial)
  - `AUTH-01`..`AUTH-05` (anon, cross-tenant read, cross-tenant `shop_id`, inactive membership, `user_metadata` spoofing)
  - `ROLE-01`..`ROLE-05` (`product_costs` hiding, cashier edit/delete/archive restrictions, manager edit/soft-delete/restore vs permanent delete restriction, owner permanent delete & shop profile)
  - `RLS-01`..`RLS-03` (direct table write denial, `FORCE RLS` + `SECURITY DEFINER` RPC execution, `user_profiles` escalation denial)
  - `CONC-01`..`CONC-07` (concurrent oversell prevention, duplicate-line aggregation, insufficient-stock rollback, unique parallel `SVMH-` sequencing, idempotent replay, invalid inputs/total mismatch, optimistic `version` conflict)
  - `OFFLINE-01`..`OFFLINE-04` (offline GST rejected when false, offline GST accepted when true, online GST works, offline normal receipt syncs)
  - `PAY-01` (unsupported payment modes rejected; all 6 app-supported modes verified)
  - `AUDIT-01`..`AUDIT-02` (audit immutability & soft-archival preservation)
  - `STOR-01`..`STOR-03` (private bucket public/anon denial, cross-tenant storage denial, cashier upload denial)

---

## 5. Tests Still Requiring a Real Local Database (`NOT RUN`)

**All 33 database and Storage tests (`SEC-01`, `SEC-02`, and all 31 cases in `tests/security-acceptance.mjs`) remain `NOT RUN`** and **require a real local PostgreSQL/Supabase stack** (Docker Desktop + Supabase CLI) before database security can be claimed as verified or Phase 3 can begin.

---

*End of Phase 2.1 Security Defect Review. Stopping here for your review before any further action.*
