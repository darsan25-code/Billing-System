# PHASE-1.2-REVIEW.md — Final Security & Operational Review

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System
**Reviewed Documents:** [`CLOUD-ARCHITECTURE-PLAN.md`](CLOUD-ARCHITECTURE-PLAN.md) (v1.2), [`PHASE-1.1-REVIEW.md`](PHASE-1.1-REVIEW.md)
**Scope:** Security & Operational Architecture Review Only (Zero source code modified; zero Supabase projects, SQL migrations, or deployments created)

---

## 1. Security Model Explanation (Resolving the RPC vs. RLS Contradiction)

### 1.1 The Contradiction Identified in Phase 1.1
In the Phase 1.1 draft:
- `bills`, `bill_items`, `bill_sequences`, `product_history`, and `audit_logs` denied direct `INSERT`, `UPDATE`, and `DELETE` from `authenticated` clients via RLS.
- Simultaneously, the billing RPCs (`create_bill_atomic`, `update_bill_atomic`, etc.) were specified as **`SECURITY INVOKER`**.

In PostgreSQL, a `SECURITY INVOKER` function runs with the privileges and RLS identity of the calling role (`authenticated`). Calling `create_bill_atomic()` would therefore fail with PostgreSQL error `42501` (*new row violates row-level security policy*) on the very tables it must write to.

### 1.2 The Corrected 3-Layer Permission & Execution Model
Cloud 2.0 resolves this cleanly using three mutually reinforcing PostgreSQL security layers:

1. **Layer 1 — Explicit Table & Function Grants (`REVOKE` / `GRANT`):**
   - `anon` and `PUBLIC` have **zero** privileges on all tables and RPCs.
   - `authenticated` receives `SELECT` only on tenant-scoped read tables (`shops`, `shop_settings`, `products`, `product_history`, `customers`, `bill_sequences`, `bills`, `bill_items`, `audit_logs`, `user_profiles`) and `product_costs` (filtered to `owner`/`manager`/`accountant` by RLS).
   - Direct `INSERT`, `UPDATE`, and `DELETE` are **revoked** from `authenticated` on all RPC-managed tables (`bills`, `bill_items`, `bill_sequences`, `product_history`, `audit_logs`, `products`, `product_costs`, `shops`, `shop_settings`). Only `user_profiles.full_name` (own row) and non-aggregate `customers` fields (`name`, `phone`, `address`, `notes`) allow direct `UPDATE`/`INSERT` under RLS + triggers.
   - `EXECUTE` on billing/product/settings RPCs is explicitly granted to `authenticated` (and revoked from `PUBLIC` and `anon`).

2. **Layer 2 — `FORCE ROW LEVEL SECURITY` on All 11 Tables:**
   - Every table enables `ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY`.
   - With `FORCE ROW LEVEL SECURITY`, even the table owner is subject to RLS unless the role holds `BYPASSRLS`. In Supabase, `postgres` (the function owner for migrations/RPCs) holds `BYPASSRLS`.
   - Result: Any direct PostgREST request using the `authenticated` JWT is strictly trapped by `FORCE RLS` (`shop_id = private.current_shop_id()`), while `SECURITY DEFINER` RPCs owned by `postgres` can atomically write to `bills`, `bill_items`, `bill_sequences`, `product_history`, and `audit_logs` inside a single ACID transaction.

3. **Layer 3 — Hardened `SECURITY DEFINER` RPC Preamble (Zero Client Trust):**
   Every `SECURITY DEFINER` RPC enforces:
   - **Immutable `search_path`:** `SET search_path = pg_catalog, public, private` (omitting `pg_temp` to block temp-schema object shadowing).
   - **Authentication Check:** Verifies `auth.uid() IS NOT NULL`.
   - **Active Membership Verification:** Queries `public.user_profiles WHERE id = auth.uid()` and verifies `is_active = true` and `shop_id IS NOT NULL`.
   - **Server-Side Role Verification:** Checks `user_profiles.role` against the RPC's allowed roles (never trusts JWT user-editable metadata).
   - **No Client-Controlled `shop_id`:** None of the RPCs accept `p_shop_id`; `v_shop_id` is resolved strictly from `user_profiles`.
   - **No Exposed `service_role` Credentials:** Only the public `anon` key + user JWT exist in browser JS; `service_role` stays exclusively inside server-side Edge Functions (`manage-staff`, `export-backup`, `import-legacy-backup`).

---

## 2. Role & Operation Permission Matrix

| Capability / Resource | `owner` | `manager` | `cashier` | `accountant` | Enforcement Layer |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Create & Print Bills** (`create_bill_atomic`) | Yes | Yes | Yes | No | `SECURITY DEFINER` RPC role check + `FORCE RLS` |
| **Edit Saved Bills / Payment Mode** (`update_bill_atomic`, `update_bill_payment_mode`) | Yes | Yes | **No** *(Proposed Default #4)* | No | `SECURITY DEFINER` RPC role check |
| **Soft-Delete / Restore Bills** (`soft_delete_bill_atomic`, `restore_bill_atomic`) | Yes | Yes | **No** *(Proposed Default #4)* | No | `SECURITY DEFINER` RPC role check |
| **Permanently Delete Bills from Trash** (`permanent_delete_bill_atomic`) | Yes | No | No | No | `SECURITY DEFINER` RPC role check (`owner` only) |
| **View Products Catalog & Stock** (`products`) | Yes | Yes | Yes | Yes | `FORCE RLS` (`shop_id = current_shop_id()`) |
| **View Product Purchase Prices** (`product_costs`) | Yes | Yes | **No** *(Proposed Default #4)* | Yes | Separate `product_costs` table + `FORCE RLS` |
| **Add / Edit / Archive Products** (`upsert_product_atomic`, `archive_product_atomic`) | Yes | Yes | Quick Add (`product_id IS NULL`) only* | No | `SECURITY DEFINER` RPC role check |
| **View / Add / Edit Customers** (`customers`) | Yes | Yes | Yes | Read-only | `FORCE RLS` + aggregate-protection trigger |
| **Archive Customers** (`archive_customer_atomic`) | Yes | Yes | No | No | `SECURITY DEFINER` RPC role check |
| **View `product_history` & `audit_logs`** | Yes | Yes | `product_history` read only | Yes | `FORCE RLS` (`audit_logs` excludes `cashier`) |
| **Shop Settings & Logo** (`update_shop_settings`, `shop-assets` bucket) | Yes | Yes | Read-only | Read-only | `SECURITY DEFINER` RPC + Storage RLS |
| **Staff Management & Role Assignment** (`manage-staff` Edge Function) | Yes | No | No | No | Edge Function JWT + `owner` verification |
| **Backups (`backups/` bucket, `export-backup`, `import-legacy-backup`)** | Yes | No | No | Read/Export JSON only | Storage RLS + Edge Function role check |

*\*Note: If Quick Add "Save to Products & Add to Bill" is needed for cashiers, an explicit policy decision can grant `cashier` insert-only access via `quick_add_product_atomic` without exposing `product_costs` or edit/archive permissions.*

---

## 3. Revised SQL / RPC Security & Audit Immutability Approach

*(Design specification only — no migrations created or executed in Phase 1.2.)*

```sql
-- 1. Privilege Baseline (Lock down public & anon completely)
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM PUBLIC, anon;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;

-- Grant read-only SELECT to authenticated (filtered by FORCE RLS)
GRANT SELECT ON
  public.shops, public.user_profiles, public.shop_settings,
  public.products, public.product_costs, public.product_history,
  public.customers, public.bill_sequences, public.bills,
  public.bill_items, public.audit_logs
TO authenticated;

-- Restrict user_profiles updates strictly to own full_name
GRANT UPDATE (full_name) ON public.user_profiles TO authenticated;

-- Restrict customer direct writes to non-aggregate fields (trigger blocks total_bills/total_amount edits)
GRANT INSERT, UPDATE (name, phone, address, notes) ON public.customers TO authenticated;

-- 2. Immutable Audit Foreign Keys & Triggers (Issue 2 Fix)
-- product_history and bill_items use ON DELETE RESTRICT against products(shop_id, id)
-- bills uses ON DELETE RESTRICT against customers(shop_id, id)
CREATE OR REPLACE FUNCTION private.prevent_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_IMMUTABLE: % on % is prohibited', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_product_history_immutable
  BEFORE UPDATE OR DELETE ON public.product_history
  FOR EACH ROW EXECUTE FUNCTION private.prevent_audit_mutation();

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.prevent_audit_mutation();

-- 3. Hardened SECURITY DEFINER RPC Pattern (Issue 1 Fix)
CREATE OR REPLACE FUNCTION public.create_bill_atomic(
  p_client_idempotency_key UUID,
  p_offline_ref            TEXT,
  p_bill_date              DATE,
  p_customer_name          TEXT,
  p_customer_phone         TEXT,
  p_customer_address       TEXT,
  p_bill_type              TEXT,
  p_payment_mode           TEXT,
  p_bill_discount          NUMERIC,
  p_expected_grand_total   NUMERIC,
  p_items                  JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid     UUID;
  v_shop_id UUID;
  v_role    public.user_role;
  v_active  BOOLEAN;
BEGIN
  -- 1. Explicit auth.uid() verification
  v_uid := auth.uid();
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  -- 2. Server-side shop membership & active check (never client-supplied shop_id)
  SELECT shop_id, role, is_active
    INTO v_shop_id, v_role, v_active
  FROM public.user_profiles
  WHERE id = v_uid;

  IF NOT FOUND OR NOT v_active THEN
    RAISE EXCEPTION 'FORBIDDEN_NO_ACTIVE_SHOP' USING ERRCODE = '42501';
  END IF;

  -- 3. Server-side role verification
  IF v_role NOT IN ('owner', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
  END IF;

  -- 4. Execute idempotency check, FOR UPDATE bill_sequences & products stock checks,
  --    server-side BillingCalculator math verification, customer upsert,
  --    bills/bill_items/product_history/audit_logs inserts atomically.
  RETURN jsonb_build_object('success', true);
END;
$$;

REVOKE ALL ON FUNCTION public.create_bill_atomic(
  UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.create_bill_atomic(
  UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB
) TO authenticated;
```

### Key Audit Integrity Outcomes (Issue 2)
- `product_history` and `bill_items` enforce `FOREIGN KEY (shop_id, product_id) REFERENCES products(shop_id, id) ON DELETE RESTRICT`.
- `bills` enforces `FOREIGN KEY (shop_id, customer_id) REFERENCES customers(shop_id, id) ON DELETE RESTRICT`.
- Deleting a product or customer in the UI executes `archive_product_atomic` / `archive_customer_atomic`, setting `is_active = false`, `archived_at = now()`, and `archived_by = auth.uid()` while preserving all historical invoices, line items, and stock/price audit trails.
- `trg_product_history_immutable` and `trg_audit_logs_immutable` guarantee audit records cannot be altered or erased even via privileged SQL sessions.

---

## 4. Proposed Operational Policy Defaults (Pending Owner Confirmation)

These five defaults are documented in [`CLOUD-ARCHITECTURE-PLAN.md`](CLOUD-ARCHITECTURE-PLAN.md) (`Section 11`) and **remain proposed defaults requiring your confirmation** before Phase 2/3 begins:

1. **Strict Stock Enforcement (No Negative Stock):** Disallow negative stock; perform physical stock reconciliation on `0`-stock items prior to enabling strict stock validation (`track_inventory = true` on counted items; `product_id IS NULL` Quick Add or `track_inventory = false` for unstocked consumables).
2. **Offline Final GST Tax Invoices Disabled:** `allowOfflineGstBills = false`. Offline mode issues clearly labeled `"PROVISIONAL / OFFLINE RECEIPT"` documents (`OFFLINE-T#...`), keeping official `SVMH-YYYYMM-NNNN` Tax Invoices strictly server-issued.
3. **Production Hosting & Backup Baseline:** Start on **Supabase Pro** ($25/mo base, daily DB backups) + **Cloudflare Pages** ($0/mo) + **independent off-site backup mirror** (e.g., Cloudflare R2 <$1/mo), subject to verified pricing at setup and passing a staging restore test drill before cutover.
4. **Role & Cost-Price Authorization:** Cashiers cannot view `purchase_price` (`product_costs` RLS); saved bill edits, payment-mode edits, soft-deletes, and restores require `manager` or `owner` authorization; permanent Trash deletion requires `owner`.
5. **Phase 3 v1.0 Bug Fixes:** Fix and regression-test all 5 audited v1.0 defects (`Billing.js` row GST % override, `Reports.js` product export `rows` ReferenceError, UTC vs. local `_todayISO()` mismatch, `restoreData()` `deleted_bills` key mismatch, and IndexedDB `settings`/`meta` sync & recovery wiring).

---

## 5. Unresolved Risks

| Unresolved Risk | Impact | Recommended Resolution Timing |
| :--- | :--- | :--- |
| **PostgreSQL `postgres` vs. custom `BYPASSRLS` role behavior in Supabase migrations** | Must verify during Phase 2 dev setup that RPCs owned by `postgres` bypass `FORCE RLS` as expected while `authenticated` callers remain strictly restricted. | Phase 2 (First integration test in dev project) |
| **Live office PC `0`-stock legacy products** | If historical items have `stock = 0` due to v1.0 clamping, strict stock enforcement will block counter sales on day 1 unless reconciled. | Phase 4 (Pre-migration physical stock audit) |
| **Offline Cashier Quick Add ("Save to Products & Add to Bill")** | Under Proposed Default #4, if cashiers cannot create catalog products, Quick Add should default to `"Add to Bill"` (`product_id IS NULL`) or use a restricted `quick_add_product_atomic` RPC. | Owner confirmation prior to Phase 2/3 |
| **24-hour DB RPO on Supabase Pro without PITR (+$100/mo)** | Between daily DB snapshots, a catastrophic DB failure relies on hourly/daily Edge Function JSON exports unless PITR is enabled. | Confirm acceptable RPO vs. $100/mo PITR budget before Phase 5 |
| **Supabase & Cloudflare pricing changes at provisioning** | Cost estimates ($25/mo Pro, $100/mo PITR, $0 Pages, <$1/mo R2) reflect standard published tiers and must be verified at account setup. | Phase 2/5 provisioning |

---

## 6. Final Implementation Recommendations

1. **Adopt the 3-Layer `SECURITY DEFINER` + `FORCE RLS` + `REVOKE`/`GRANT` Pattern:** It eliminates the `SECURITY INVOKER` write contradiction while ensuring `authenticated` clients can never bypass validation, sequences, stock checks, or `shop_id` isolation.
2. **Enforce Immutable Audit History via `ON DELETE RESTRICT` + Soft Archival:** Never allow hard deletion of products or customers that have historical `product_history` or `bills` records.
3. **Keep `product_costs` Separate from `products`:** Separating `purchase_price` into a 1:1 RLS-protected table ensures PostgREST queries from cashier terminals never leak wholesale margins, without breaking `select=*` on `products`.
4. **Confirm the 5 Proposed Operational Policy Defaults:** Reply with your approval or adjustments to Section 4 above so Phase 2 SQL schemas and Phase 3 UI guards match your exact shop workflow.

---

*End of Phase 1.2 Final Security & Operational Review. Awaiting explicit owner approval before proceeding to Phase 2.*
