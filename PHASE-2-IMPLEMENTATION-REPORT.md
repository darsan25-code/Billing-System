# PHASE-2-IMPLEMENTATION-REPORT.md — Development Database & Security Acceptance Report

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System 2.0
**Reference Specs:** [`CLOUD-ARCHITECTURE-PLAN.md`](CLOUD-ARCHITECTURE-PLAN.md) (Revision 1.2), [`PHASE-1.2-REVIEW.md`](PHASE-1.2-REVIEW.md)
**Phase Status:** **PARTIAL / BLOCKED AT EXECUTION GATE** — Migrations, RLS/grants, RPCs, Storage policies, and automated test suites are implemented and syntax-verified, **but live PostgreSQL/Supabase acceptance tests could not execute (`NOT RUN`) because Docker, Supabase CLI, and PostgreSQL (`psql`) are not installed on this workstation.**
**Recommendation:** **DO NOT proceed to Phase 3** until local Docker + Supabase CLI (or an isolated remote development Supabase project) is provisioned and all `NOT RUN` tests execute and pass.

---

## 1. Files Created and Modified

### Created Files
- [`supabase/config.toml`](supabase/config.toml) — Isolated local Supabase development stack configuration (`project_id = "svmh-billing-dev"`, PostgreSQL 15).
- [`.env.dev.example`](.env.dev.example) — Development-only environment variable template (zero secrets).
- [`supabase/README-DEV-SETUP.md`](supabase/README-DEV-SETUP.md) — Step-by-step setup and test execution instructions for local Windows development.
- [`supabase/migrations/202612100001_core_schema.sql`](supabase/migrations/202612100001_core_schema.sql) — `private` schema, `user_role` enum, all 11 tables, composite `(shop_id, id)` FKs, `CHECK` constraints, partial unique indexes, and performance indexes.
- [`supabase/migrations/202612100002_helpers_and_triggers.sql`](supabase/migrations/202612100002_helpers_and_triggers.sql) — `private.current_shop_id()`, `private.current_user_role()`, `private.require_active_member()`, `private.normalize_phone()`, `updated_at` triggers, `user_profiles`/`customers` anti-tampering triggers, and audit immutability triggers.
- [`supabase/migrations/202612100003_rls_and_grants.sql`](supabase/migrations/202612100003_rls_and_grants.sql) — Default/anon `REVOKE ALL`, explicit `authenticated` grants, `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 11 tables, and per-table RLS policies.
- [`supabase/migrations/202612100004_rpcs_billing_and_catalog.sql`](supabase/migrations/202612100004_rpcs_billing_and_catalog.sql) — Internal helpers (`compute_bill_payload`, `resolve_bill_customer`) and all 11 hardened `SECURITY DEFINER` RPCs with explicit `REVOKE`/`GRANT EXECUTE`.
- [`supabase/migrations/202612100005_storage_buckets_and_policies.sql`](supabase/migrations/202612100005_storage_buckets_and_policies.sql) — Private `shop-assets`, `invoices`, and `backups` buckets + tenant/role RLS policies on `storage.objects`.
- [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) — SQL transaction-based (`BEGIN` ... `ROLLBACK`) acceptance suite verifying `FORCE RLS`, `pg_proc` ownership/`BYPASSRLS`/`search_path`, role switching (`SET LOCAL ROLE`), concurrency rollback, and audit immutability.
- [`tests/security-acceptance.mjs`](tests/security-acceptance.mjs) — Zero-dependency Node.js 22+ HTTP/PostgREST/Auth/Storage E2E acceptance suite (including parallel `Promise.all` stock race & sequence concurrency tests).

### Modified Files
- [`.gitignore`](.gitignore) — Added `.env`, `.env.local`, `.env.dev`, `.env.*.local`, and `supabase/.temp/` so development secrets are excluded from Git.
- **Billing application source code (`src/**`, `index.html`) and existing tests (`tests/run-tests.js`):** **UNTOUCHED** (verified via `git status --short`).

---

## 2. Actual Development Environment Used

Inspected on `D:\Projects\Billing System`:

| Tool / Component | Status Observed | Details |
| :--- | :--- | :--- |
| **Application Codebase** | Verified Intact | Vanilla JS (ES6+ IIFE modules), HTML5, CSS3, hash SPA (`index.html`, `src/app.js`, `src/utils/router.js`). |
| **Node.js / npm** | Installed | `node v22.19.0`, `npm 10.9.3` (used to run `tests/run-tests.js` and syntax-check `tests/security-acceptance.mjs`). |
| **Supabase CLI (`supabase`)** | **NOT INSTALLED** | Command not found on PATH. |
| **Docker (`docker`)** | **NOT INSTALLED** | Command not found on PATH; `C:\Program Files\Docker` absent. |
| **PostgreSQL CLI (`psql`)** | **NOT INSTALLED** | Command not found on PATH; `C:\Program Files\PostgreSQL` absent. |
| **Remote Dev Supabase Project** | **NONE CONFIGURED** | No `.env*` or linked project exists. |

---

## 3. Schema Implementation Status

All 11 Revision 1.2 tables are authored in [`202612100001_core_schema.sql`](supabase/migrations/202612100001_core_schema.sql) for PostgreSQL 15+:

| Table | Key Constraints & Design Highlights | Migration Status |
| :--- | :--- | :--- |
| `public.shops` | UUID PK, non-empty shop name, timestamps | Authored (Not yet applied to DB) |
| `public.user_profiles` | `id` FK → `auth.users`, `shop_id` FK → `shops`, `UNIQUE (shop_id, id)`, `user_role` enum, `is_active` | Authored (Not yet applied to DB) |
| `public.shop_settings` | 1:1 `shop_id` PK, `allow_offline_gst_bills DEFAULT false` (Policy #2) | Authored (Not yet applied to DB) |
| `public.products` | `UNIQUE (shop_id, id)`, `UNIQUE (shop_id, product_code)`, `track_inventory`, `stock >= 0`, soft-archive columns, `version` | Authored (Not yet applied to DB) |
| `public.product_costs` | 1:1 confidential `purchase_price` table, composite FK `ON DELETE RESTRICT` | Authored (Not yet applied to DB) |
| `public.product_history` | Composite FK → `products(shop_id, id) ON DELETE RESTRICT`, immutable trigger | Authored (Not yet applied to DB) |
| `public.customers` | `UNIQUE (shop_id, id)`, partial unique indexes on `(shop_id, phone)` and phone-less `lower(trim(name))`, soft-archive columns | Authored (Not yet applied to DB) |
| `public.bill_sequences` | Composite PK `(shop_id, year_month)`, `last_seq >= 0` | Authored (Not yet applied to DB) |
| `public.bills` | `UNIQUE (shop_id, id)`, `UNIQUE (shop_id, bill_no)`, `UNIQUE (shop_id, client_idempotency_key)`, `SVMH-YYYYMM-NNNN` regex check, composite FK → `customers ON DELETE RESTRICT`, `version` | Authored (Not yet applied to DB) |
| `public.bill_items` | Composite FK → `bills ON DELETE CASCADE`, composite FK → `products ON DELETE RESTRICT` | Authored (Not yet applied to DB) |
| `public.audit_logs` | Immutable security/operational audit ledger | Authored (Not yet applied to DB) |

---

## 4. RPC Inventory & Security Design

Every helper and RPC from Revision 1.2 is fully implemented (zero placeholders) in [`202612100002_helpers_and_triggers.sql`](supabase/migrations/202612100002_helpers_and_triggers.sql) and [`202612100004_rpcs_billing_and_catalog.sql`](supabase/migrations/202612100004_rpcs_billing_and_catalog.sql):

### `private` Schema Helpers (Not callable by clients)
- `private.current_shop_id()` — `SECURITY DEFINER`, `SET search_path = pg_catalog, public`
- `private.current_user_role()` — `SECURITY DEFINER`, `SET search_path = pg_catalog, public`
- `private.require_active_member(p_allowed_roles)` — `SECURITY DEFINER`, validates `auth.uid() IS NOT NULL`, active `user_profiles` row, non-null `shop_id`, and allowed role
- `private.normalize_phone(p_phone)` — `IMMUTABLE` phone normalizer
- `private.compute_bill_payload(...)` — `IMMUTABLE` server-side `BillingCalculator` validator/recalculator
- `private.resolve_bill_customer(...)` — Atomic customer matcher/upserter (`Walk-in Customer` → `NULL` `customer_id`)

### `public` `SECURITY DEFINER` RPCs (`SET search_path = pg_catalog, public, private`, `REVOKE ALL FROM PUBLIC, anon`, `GRANT EXECUTE TO authenticated`)
1. `create_bill_atomic` — Roles: `owner`, `manager`, `cashier` (idempotency check, ascending UUID `FOR UPDATE` stock lock & strict stock rejection, atomic `bill_sequences` allocation, server math verification).
2. `update_bill_atomic` — Roles: `owner`, `manager` (optimistic `version` lock, net-delta stock validation, customer balance reconciliation).
3. `update_bill_payment_mode` — Roles: `owner`, `manager` (optimistic `version` lock + audit log).
4. `soft_delete_bill_atomic` — Roles: `owner`, `manager` (stock restoration + customer aggregate decrement).
5. `restore_bill_atomic` — Roles: `owner`, `manager` (re-validates `stock >= qty` before restoring).
6. `permanent_delete_bill_atomic` — Role: `owner` only (requires `is_deleted = true`).
7. `upsert_product_atomic` — Roles: `owner`, `manager` (serializes `PRD###` via `shops FOR UPDATE`, updates `product_costs`, logs `product_history`).
8. `archive_product_atomic` — Roles: `owner`, `manager` (soft-archival preserving `product_history` & `bill_items`).
9. `archive_customer_atomic` — Roles: `owner`, `manager` (soft-archival preserving `bills`).
10. `update_shop_settings` — Roles: `owner`, `manager`.
11. `update_shop_profile` — Role: `owner` only.

---

## 5. RLS and Grant Verification

Authored in [`202612100003_rls_and_grants.sql`](supabase/migrations/202612100003_rls_and_grants.sql) and [`202612100005_storage_buckets_and_policies.sql`](supabase/migrations/202612100005_storage_buckets_and_policies.sql):
- `anon` and `PUBLIC` have zero table, function, and schema (`private`) privileges.
- `authenticated` has `SELECT` only on all 11 tables (with `product_costs` RLS limited to `owner`/`manager`/`accountant` and `audit_logs` limited to `owner`/`manager`/`accountant`), `UPDATE (full_name)` on own `user_profiles`, and `INSERT`/`UPDATE (name, phone, address, notes)` on `customers` guarded by `protect_customer_fields()` trigger.
- All 11 tables have `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`.
- **Database Verification Status:** **NOT RUN** (requires local Docker + Supabase CLI or isolated dev PostgreSQL instance).

---

## 6. Function Ownership & `BYPASSRLS` Test Evidence

- **Verification Script Authored:** [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) tests `SEC-01` (`pg_class.relrowsecurity` + `relforcerowsecurity` = `true` on all 11 tables) and `SEC-02` (`pg_proc.prosecdef = true`, `proconfig` contains locked `search_path`, and `pg_roles.rolbypassrls = true` or `rolsuper = true` for function owners).
- **Actual Test Evidence:** **NOT RUN** — Missing Docker Desktop, Supabase CLI, and `psql`.

---

## 7. Security Acceptance Test Results & Existing Regression Results

### A. Existing v1.0 Regression Suite (`node tests/run-tests.js`) — Executed
- **Command:** `node tests/run-tests.js`
- **Result:** **16 PASSED, 0 FAILED** (Exit Code `0`), confirming zero impact on existing v1.0 logic.

### B. Phase 2 Database & Security Acceptance Tests — Executed Check (`node tests/security-acceptance.mjs`)
- **Command:** `node tests/security-acceptance.mjs` (Exit Code `2`) and [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) (not executed).

| Test ID | Purpose | DB Role / Identity | Expected Result | Actual Result | Missing Prerequisite / Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SEC-01` | Verify `ENABLE` + `FORCE RLS` on all 11 tables | `postgres` catalog check | All 11 rows `relforcerowsecurity=true` | **NOT RUN** | Missing Docker / Supabase CLI / `psql` |
| `SEC-02` | Verify `SECURITY DEFINER`, `search_path`, `BYPASSRLS` owner | `postgres` catalog check | 0 mismatches across 14 functions | **NOT RUN** | Missing Docker / Supabase CLI / `psql` |
| `AUTH-01` | Anonymous user blocked from protected tables & RPCs | `anon` | HTTP 401/403 / `42501` | **NOT RUN** | Missing local Supabase stack |
| `AUTH-02` | Shop A user cannot read Shop B records | `authenticated` (Shop A Owner) | 0 rows returned | **NOT RUN** | Missing local Supabase stack |
| `AUTH-03` | Client cannot switch shops via `shop_id` payload | `authenticated` (Shop A Owner) | Rejected (`42501`) | **NOT RUN** | Missing local Supabase stack |
| `AUTH-04` | Inactive membership rejected on RPCs | `authenticated` (Inactive Owner) | Rejected (`42501` `FORBIDDEN_NO_ACTIVE_SHOP`) | **NOT RUN** | Missing local Supabase stack |
| `AUTH-05` | Spoofed `user_metadata` role cannot elevate permissions | `authenticated` (Cashier w/ `role:'owner'` metadata) | Rejected (`42501` `FORBIDDEN_ROLE`) | **NOT RUN** | Missing local Supabase stack |
| `ROLE-01` | Cashier cannot read `product_costs` | `authenticated` (Cashier A) | 0 rows returned | **NOT RUN** | Missing local Supabase stack |
| `ROLE-02` | Cashier cannot edit saved bills / payment modes | `authenticated` (Cashier A) | Rejected (`42501` `FORBIDDEN_ROLE`) | **NOT RUN** | Missing local Supabase stack |
| `ROLE-03` | Cashier cannot archive products or soft-delete bills | `authenticated` (Cashier A) | Rejected (`42501` `FORBIDDEN_ROLE`) | **NOT RUN** | Missing local Supabase stack |
| `ROLE-04` | Manager can edit/soft-delete; cannot permanently delete Trash | `authenticated` (Manager A) | Edit/soft-delete succeed; perm-delete `42501` | **NOT RUN** | Missing local Supabase stack |
| `ROLE-05` | Owner can permanently delete Trash & update shop profile | `authenticated` (Owner A) | Succeeds + `audit_logs` recorded | **NOT RUN** | Missing local Supabase stack |
| `RLS-01` | Direct `INSERT`/`UPDATE`/`DELETE` denied on `bills` | `authenticated` (Owner A) | Rejected (`42501`) | **NOT RUN** | Missing local Supabase stack |
| `RLS-02` | Authorized `SECURITY DEFINER` RPCs succeed under `FORCE RLS` | `authenticated` (Cashier/Owner A) | Succeeds & returns `SVMH-...` | **NOT RUN** | Missing local Supabase stack |
| `RLS-03` | Client cannot alter `user_profiles.shop_id` or `role` | `authenticated` (Cashier A) | Rejected (`42501`) | **NOT RUN** | Missing local Supabase stack |
| `CONC-01` | Two concurrent sales cannot oversell 10-unit stock (2x6) | `authenticated` (Cashier A + Owner A parallel) | 1 succeeds, 1 rejects `INSUFFICIENT_STOCK` | **NOT RUN** | Missing local Supabase stack |
| `CONC-02` | Duplicate lines in one bill aggregated (3+3=6 > 5) | `authenticated` (Cashier A) | Rejected `INSUFFICIENT_STOCK` | **NOT RUN** | Missing local Supabase stack |
| `CONC-03` | Insufficient stock rolls back bill, sequence & totals | `authenticated` (Cashier A) | 0 bills committed, stock unchanged | **NOT RUN** | Missing local Supabase stack |
| `CONC-04` | Concurrent bill creation generates unique `bill_no`s | `authenticated` (3 parallel calls) | 3 distinct `SVMH-YYYYMM-NNNN` | **NOT RUN** | Missing local Supabase stack |
| `CONC-05` | Idempotent replay returns existing bill without re-deducting | `authenticated` (Cashier A) | `idempotent_replay=true`, stock unchanged | **NOT RUN** | Missing local Supabase stack |
| `CONC-06` | Zero qty, invalid GST/discount, total mismatch rejected | `authenticated` (Cashier A) | Rejected (`22023`) | **NOT RUN** | Missing local Supabase stack |
| `CONC-07` | Concurrent edits caught via `p_expected_version` | `authenticated` (Manager A) | Stale version rejected (`40001`) | **NOT RUN** | Missing local Supabase stack |
| `AUDIT-01` | Authenticated roles cannot alter/delete `product_history`/`audit_logs` | `authenticated` (Owner A) | Rejected (`42501`) | **NOT RUN** | Missing local Supabase stack |
| `AUDIT-02` | Product archival preserves historical bills & `product_history` | `authenticated` (Owner A) | `is_active=false`, history intact | **NOT RUN** | Missing local Supabase stack |
| `STOR-01` | Public/anon access to private `backups` denied | `anon` / unauthenticated HTTP | HTTP 400/401/403/404 | **NOT RUN** | Missing local Supabase stack |
| `STOR-02` | Cross-tenant Storage access denied | `authenticated` (Owner B → Shop A) | Denied | **NOT RUN** | Missing local Supabase stack |
| `STOR-03` | Cashier blocked from uploading to `backups` | `authenticated` (Cashier A) | Denied | **NOT RUN** | Missing local Supabase stack |

---

## 8. Failed or Unexecuted Tests

- **Executed & Passed:** `tests/run-tests.js` (16/16 PASS — v1.0 local storage regression).
- **Syntax Checked:** `node --check tests/security-acceptance.mjs` (Exit Code `0`).
- **Failed:** 0.
- **Unexecuted (`NOT RUN`):** All 27 database & Storage security acceptance tests (`SEC-01..02` in `security_acceptance.sql` and all 25 tests in `tests/security-acceptance.mjs`).
- **Missing Prerequisites:** Docker Desktop, Supabase CLI, and PostgreSQL (`psql`) are not installed locally, and no remote development Supabase project is configured.

---

## 9. Known Limitations & Unresolved Decisions

1. **Audit Trigger Protection Boundary:** `trg_product_history_immutable` and `trg_audit_logs_immutable` block all `UPDATE` and `DELETE` attempts by application roles (`authenticated`, `anon`, and normal queries). However, PostgreSQL superusers (`postgres`) or infrastructure administrators with DDL access can alter or drop triggers; true tamper-resistance against privileged admins requires off-site append-only log shipping if ever mandated.
2. **Synthetic Test Cleanup Order:** Because `product_history`, `bill_items`, and `bills` enforce `ON DELETE RESTRICT` and immutability triggers, HTTP integration tests in `tests/security-acceptance.mjs` create isolated synthetic `Test Shop A/B` tenants and rely on `supabase db reset` in the local dev stack for full teardown rather than weakening `ON DELETE RESTRICT` or audit triggers.
3. **Cashier Quick Add ("Save to Products & Add to Bill") Confirmation:** Under Approved Policy #4, cashiers cannot create/edit catalog products via `upsert_product_atomic`. Confirm prior to Phase 3 whether Cashier Quick Add should be restricted strictly to `"Add to Bill"` (`product_id IS NULL`), or whether an insert-only `quick_add_product_atomic` RPC (zero `purchase_price` access) is desired for cashiers.
4. **Migration Schema Compatibility Note (`bills` / `bill_items`):** During Phase 4 legacy data import (`import-legacy-backup` Edge Function via `service_role`), historical v1.0 bills that may predate strict stock tracking must have physical stock reconciled first (Approved Policy #1).

---

## 10. Exact Recommended Next Step

**Do NOT begin Phase 3 yet.** Complete the Phase 2 verification gate first:

1. Install **Docker Desktop** and **Supabase CLI** on Windows (see [`supabase/README-DEV-SETUP.md`](supabase/README-DEV-SETUP.md)):
   ```powershell
   winget install Docker.DockerDesktop
   winget install Supabase.CLI
   ```
2. Launch Docker Desktop, start the isolated local Supabase stack, and apply migrations:
   ```powershell
   cd "d:\Projects\Billing System"
   supabase start
   supabase status
   ```
3. Copy `.env.dev.example` to `.env.dev` with the local `supabase status` keys, then run both acceptance suites:
   ```powershell
   Get-Content supabase/tests/security_acceptance.sql -Raw | docker exec -i supabase_db_svmh-billing-dev psql -U postgres -d postgres -v ON_ERROR_STOP=1
   node tests/security-acceptance.mjs
   ```
4. Share the test output so we can verify `SEC-01..02` and all 25 E2E security/concurrency/storage tests pass, update this report with actual DB evidence, and clear the Phase 2 gate before starting Phase 3.
