# PHASE-2.2-REVIEW.md — Close Offline GST Edit Bypass

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System 2.0
**Scope:** Phase 2.2 targeted security fix (`update_bill_atomic` offline GST enforcement + acceptance tests)
**Restrictions Honored:** Phase 3 not started; existing Vanilla JS application files (`src/**`, `index.html`) untouched; zero production connections; zero real shop data migrated; unrelated SQL unchanged.

---

## 1. Defect Summary

`create_bill_atomic` in [`supabase/migrations/202612100004_rpcs_billing_and_catalog.sql`](supabase/migrations/202612100004_rpcs_billing_and_catalog.sql) enforced `shop_settings.allow_offline_gst_bills`, whereas `update_bill_atomic` did not. As a result, a manager or owner could synchronize an offline-originated normal bill (`bills.offline_ref IS NOT NULL`, `bill_type = 'normal'`) and then edit it into `p_bill_type = 'gst'` even when `allow_offline_gst_bills` was `false`.

---

## 2. Exact SQL Changes

File modified: [`supabase/migrations/202612100004_rpcs_billing_and_catalog.sql`](supabase/migrations/202612100004_rpcs_billing_and_catalog.sql#L504-L565) inside `public.update_bill_atomic(...)`:

1. Added `v_allow_offline_gst BOOLEAN;` to the `DECLARE` block.
2. Immediately after resolving `(v_uid, v_shop_id, v_role)` via `private.require_active_member(...)`, locking `v_bill` (`FOR UPDATE`), and verifying `FOUND`, `NOT v_bill.is_deleted`, and optimistic version (`v_bill.version = p_expected_version`) — and **before** `compute_bill_payload`, `products FOR UPDATE`, `resolve_bill_customer`, `bill_items` replacement, or `bills` updates — added:

```sql
  -- Server-side offline GST enforcement on edit (uses existing bill.offline_ref & shop_settings)
  IF NULLIF(trim(COALESCE(v_bill.offline_ref, '')), '') IS NOT NULL AND p_bill_type = 'gst' THEN
    SELECT ss.allow_offline_gst_bills
      INTO v_allow_offline_gst
    FROM public.shop_settings AS ss
    WHERE ss.shop_id = v_shop_id;

    IF NOT COALESCE(v_allow_offline_gst, false) THEN
      RAISE EXCEPTION 'OFFLINE_GST_DISABLED' USING ERRCODE = 'P0001';
    END IF;
  END IF;
```

### Security & Integrity Properties Preserved
- Uses server-derived `v_shop_id` from `private.require_active_member` and existing persisted `v_bill.offline_ref` (never trusts client shop IDs or settings).
- Preserves `CONFLICT_STALE_BILL` (`40001`) optimistic version checks and `CANNOT_EDIT_DELETED_BILL` (`P0001`).
- Executes before any stock, customer aggregate, `bill_items`, or `bills` modifications; any failure rolls back cleanly.
- Leaves online normal → GST edits (`offline_ref IS NULL`) and offline normal → normal edits (`p_bill_type = 'normal'`) fully permitted.

---

## 3. Acceptance Tests Added

Added 4 isolated acceptance cases (`OFFLINE-05` through `OFFLINE-08`) to both [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql#L360-L435) and [`tests/security-acceptance.mjs`](tests/security-acceptance.mjs#L64-L67):

| Test ID | Scenario | Expected Verification |
| :--- | :--- | :--- |
| `OFFLINE-05` | Offline normal bill → GST edit when `allow_offline_gst_bills = false` | Rejected with `OFFLINE_GST_DISABLED`; product `stock`, `bills.version`, `bills.bill_type`, `bills.grand_total`, `bill_items`, and `customers.total_bills`/`total_amount` remain unchanged. |
| `OFFLINE-06` | Offline normal bill → GST edit when `allow_offline_gst_bills = true` | Accepted after manager/owner enables `allow_offline_gst_bills`; `bill_type` becomes `'gst'` and `version` increments. |
| `OFFLINE-07` | Online normal bill (`offline_ref IS NULL`) → GST edit when `allow_offline_gst_bills = false` | Permitted; `bill_type` updates to `'gst'`. |
| `OFFLINE-08` | Offline normal bill → normal edit (`p_bill_type = 'normal'`) when `allow_offline_gst_bills = false` | Permitted; `bill_type` remains `'normal'` and `version` increments. |

---

## 4. Syntax & Existing Regression Results

| Check | Command | Result |
| :--- | :--- | :--- |
| **JS Syntax Check** | `node --check tests/security-acceptance.mjs` | **PASS** (`exit 0`) |
| **Existing v1.0 Regression Suite** | `node tests/run-tests.js` | **16 PASSED, 0 FAILED** (`exit 0`) |
| **Phase 2.2 E2E Security Suite** | `node tests/security-acceptance.mjs` | **0 PASSED, 0 FAILED, 35 NOT RUN** (`exit 2`) |
| **Phase 2.2 SQL Verification** | `supabase/tests/security_acceptance.sql` | **NOT RUN** |

---

## 5. Tests Still Blocked by Missing Local Supabase Infrastructure

All **37 PostgreSQL / Supabase acceptance tests** remain **NOT RUN** until Docker Desktop, Supabase CLI, and PostgreSQL (`psql`) are available locally:
- `SEC-01`, `SEC-02`, and SQL-transaction checks in [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) (**NOT RUN**).
- All **35** HTTP/PostgREST/Auth/Concurrency/Offline/Audit/Storage cases in [`tests/security-acceptance.mjs`](tests/security-acceptance.mjs): `PRIV-01`, `AUTH-01`..`05`, `ROLE-01`..`05`, `RLS-01`..`03`, `CONC-01`..`07`, `OFFLINE-01`..`08`, `PAY-01`, `AUDIT-01`..`02`, `STOR-01`..`03` (**NOT RUN**).

---

*End of Phase 2.2 Review. Stopping here for your review.*
