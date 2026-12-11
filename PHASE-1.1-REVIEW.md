# PHASE-1.1-REVIEW.md — Architecture Review, Gaps & Recommendations

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System
**Reviewed Document:** [`CLOUD-ARCHITECTURE-PLAN.md`](CLOUD-ARCHITECTURE-PLAN.md)
**Scope:** Architecture & Risk Review Only (Zero source code modified; zero Supabase/cloud resources or migrations created)

---

## 1. Issues Found & Corrections Applied

### Issue 1 — Silent Stock Clamping & Concurrent Overselling
- **Original Gap:** `CLOUD-ARCHITECTURE-PLAN.md` v1.0 mirrored the local `db.js` pattern (`GREATEST(0, stock - qty)`), which silently clamps inventory to `0` when stock is insufficient and lacked deterministic row-lock ordering or edit/restore stock validation.
- **Solution Applied (`Section 4.2`):**
  - Removed `GREATEST(0, stock - qty)` clamping and added `CHECK (stock >= 0)`.
  - Specified deterministic ascending UUID `FOR UPDATE` row locking on `products` to prevent deadlocks across concurrent terminals.
  - Added strict pre-deduction stock checks in `create_bill_atomic`, `update_bill_atomic` (net-delta validation), and `restore_bill_atomic` (re-validates stock before restoring from Trash).
  - Insufficient stock raises `INSUFFICIENT_STOCK` (`P0001`), rolling back the entire transaction cleanly (including `bill_sequences`, `bills`, `bill_items`, `customers`, and `product_history`).
  - Explicitly separated ad-hoc Quick Add items (`product_id IS NULL`) from inventory-tracked catalog items (`track_inventory = true`).

### Issue 2 — Cross-Tenant Foreign Key Gaps & Incomplete RLS Specification
- **Original Gap:** Foreign keys (`bills.customer_id`, `bill_items.bill_id`, `bill_items.product_id`, `product_history.product_id`) only referenced `(id)` rather than `(shop_id, id)`. RLS policies were summarized rather than defined per operation across all 10 tables, and `user_profiles` lacked explicit protections against client-side `shop_id`/`role` self-modification.
- **Solution Applied (`Sections 4.1 & 5`):**
  - Added `UNIQUE (shop_id, id)` on `products`, `customers`, and `bills`, and upgraded child FKs to **composite `(shop_id, ...)` foreign keys** (using PostgreSQL 15+ column-level `ON DELETE SET NULL (customer_id)` / `(product_id)`).
  - Defined `SECURITY DEFINER` membership helpers (`private.current_shop_id()`, `private.current_user_role()`) in a non-API `private` schema with locked `search_path`.
  - Documented complete `SELECT` / `INSERT` / `UPDATE` / `DELETE` RLS policies (`FORCE ROW LEVEL SECURITY`) for all 10 tables and Storage buckets (`shop-assets`, `invoices`, `backups`).
  - Blocked direct client `INSERT`/`DELETE` on `user_profiles` and `shops`, and restricted `UPDATE` via column-level `REVOKE`/`GRANT (full_name)` + `BEFORE UPDATE` trigger so users cannot tamper with `shop_id`, `role`, or `is_active`.

### Issue 3 — Incomplete Offline Billing & Multi-Terminal Reconnection Lifecycle
- **Original Gap:** Offline billing was described only as an "outbox queue" without specifying state transitions, temporary vs. official invoice numbering, printing before cloud confirmation, or stock conflict resolution when multiple offline terminals reconnect.
- **Solution Applied (`Section 7`):**
  - Defined the 5-state offline invoice lifecycle (`DRAFT_LOCAL` → `PENDING_SYNC` → `SYNCING` → `SYNCED` / `SYNC_CONFLICT`).
  - Enforced strict separation between temporary `OFFLINE-{terminal_id}-{YYYYMMDD}-{localSeq}` references (`bills.offline_ref`) and server-issued `SVMH-YYYYMM-NNNN` numbers (`CHECK` constraint on `bills.bill_no`).
  - Specified printing behavior: online bills wait briefly (~150–300ms) for official `SVMH-YYYYMM-NNNN`; offline bills print a clearly marked **"PROVISIONAL / OFFLINE RECEIPT"** (with configurable `allowOfflineGstBills` guardrail for GST compliance).
  - Defined FIFO reconnection sync with `UNIQUE (shop_id, client_idempotency_key)` idempotency and `[SYNC_CONFLICT]` handling when concurrent offline terminals exhaust shared stock.

### Issue 4 — IndexedDB Recovery Gaps & Unverified Data Migration Strategy
- **Original Gap:** Assumed `IndexedDB` could act as a clean fallback source without accounting for actual bugs in `src/database/db.js` (`_checkAndRecoverFromIndexedDB()` never called, `settings`/`meta` omitted from `_syncToIndexedDB()`, unawaited async clear+put, `deleted_bills` restore mismatch) or defining checksums and duplicate resolution.
- **Solution Applied (`Sections 2.1 & 8`):**
  - Documented the exact `IndexedDB` limitations found in `db.js`.
  - Added a deterministic Source-of-Truth selection matrix (`localStorage` vs. `IndexedDB` vs. manual JSON/ZIP backup) with explicit operator preflight confirmation.
  - Added mandatory pre-migration immutable backup export, SHA-256 canonical payload checksum, and financial/inventory reconciliation (`SUM(grandTotal)`, `SUM(totalGst)`, `SUM(stock)`).
  - Standardized walk-in customer mapping (`customer_id = NULL`), customer deduplication rules, non-silent historical duplicate invoice resolution, and zero-modification guarantee for original local data.

### Issue 5 — Backup vs. JSON Export Ambiguity & Untested Recovery
- **Original Gap:** Conflated PostgreSQL backups with v1.0-compatible JSON exports and lacked retention schedules, RPO/RTO targets, and a restoration verification procedure.
- **Solution Applied (`Section 9`):**
  - Separated Managed PostgreSQL backups (daily snapshots + PITR WAL) from Application JSON exports (`export-backup` Edge Function).
  - Defined concrete frequencies and retention windows (Daily DB snapshot, continuous PITR WAL, 90-day daily JSON + 12-month monthly JSON archives).
  - Added a 4-step quarterly & pre-go-live restoration drill covering staging DB restore, aggregate/RLS validation, and v1.0 local JSON fallback verification.

### Issue 6 — Database Integrity, Customer Matching & Server-Side Calculation Gaps
- **Original Gap:** `bills` lacked `version` conflict checks in the DDL/API contract, customer matching allowed walk-in bloat and phone-less duplicates, and server-side total recalculation was only briefly mentioned.
- **Solution Applied (`Sections 4.1, 4.3 & 4.4`):**
  - Added partial unique indexes (`idx_customers_shop_phone`, `idx_customers_shop_name_nophone`) and phone normalization rules.
  - Added `CHECK` constraints across `products`, `bills`, and `bill_items`.
  - Mandated PL/pgSQL server-side recalculation matching `BillingCalculator.js` with `TOTAL_MISMATCH` rejection (`> ₹0.01` delta).
  - Enforced `p_expected_version` optimistic locking (`CONFLICT_STALE_BILL` / HTTP `409`) and `CANNOT_EDIT_DELETED_BILL` guards in `update_bill_atomic`.

### Issue 7 — Cost & Production Plan Assumptions
- **Original Gap:** Mentioned ~$25/mo Supabase Pro without explicitly separating Free Tier disqualifications, PITR add-on pricing (+$100/mo), hosting, domain, and off-site backup storage costs.
- **Solution Applied (`Section 10`):**
  - Explicitly disqualified Supabase Free Tier for production (7-day inactivity pause, no automated backups, no PITR).
  - Documented two realistic production tiers: **Standard (~$26/mo)** using Supabase Pro daily backups + R2 off-site JSON mirror + Cloudflare Pages Free, and **Zero-RPO (~$126/mo)** adding Supabase 7-day PITR (+$100/mo).

---

## 2. Unresolved Risks & Decisions Requiring Owner Sign-Off

The following operational and policy decisions cannot be resolved purely in architecture and require your confirmation before Phase 2 implementation:

1. **Historical Negative/Zero Stock Items During Cutover:**
   - Because v1.0 clamped stock at `0` (`Math.max(0, ...)`), some existing products in the live office database may currently show `stock = 0` even though physical inventory exists on the shelf.
   - *Risk:* Once strict stock validation goes live in Cloud 2.0, cashiers will be blocked from billing any catalog item whose recorded `stock` is `0` until stock is updated.
   - *Decision Needed:* Before enabling strict stock enforcement at cutover, do you want to (a) run a stock audit/update on `0`-stock items during migration, (b) mark specific non-counted consumables as `track_inventory = false`, or (c) temporarily allow a per-shop `allow_negative_stock` setting during week 1 while stock counts are reconciled?
2. **Offline GST Tax Invoice Policy:**
   - Under Indian GST rules, an invoice without a sequential official tax invoice number cannot serve as a final Tax Invoice.
   - *Decision Needed:* During an internet outage, should GST Bills be blocked until online (`allowOfflineGstBills = false`) or permitted as Provisional Receipts requiring reprint/replacement once synced?
3. **Production Recovery Tier (RPO Budget):**
   - *Option 1 (~$26/mo):* Supabase Pro daily automated DB backups (24h DB RPO) + hourly/daily Edge Function JSON mirror to Cloudflare R2 (1h JSON RPO).
   - *Option 2 (~$126/mo):* Supabase Pro + 7-day PITR add-on (sub-5-minute DB RPO).
4. **Cashier Permissions on Edit/Delete & Purchase Price Visibility:**
   - Confirm whether `cashier` users should be allowed to edit same-day bills or view `purchase_price` in Product Search/Products page, or if edits/deletes/cost prices should be restricted strictly to `manager` and `owner`.
5. **Pre-Existing v1.0 Codebase Bugs:**
   - Confirm approval to fix the 5 audited v1.0 bugs in Phase 3 (`Billing.js` row GST % edit override, `Reports.js` product export `rows` ReferenceError, UTC vs. IST `_todayISO()` mismatch, `restoreData` `deleted_bills` key mismatch, and wiring `_checkAndRecoverFromIndexedDB()` for local mode).

---

## 3. Final Recommendations

1. **Proceed with the Revised Supabase Pro + Cloudflare Pages Architecture:** It preserves 100% of your working Vanilla JS codebase, `BillingCalculator`, and counter keyboard shortcuts while delivering true multi-device ACID integrity and strict multi-tenant RLS.
2. **Adopt Strict Atomic Stock Validation + `track_inventory` Flag:** Eliminating silent `GREATEST(0, ...)` clamping prevents silent inventory corruption, while a per-product `track_inventory` boolean (and `product_id IS NULL` for ad-hoc Quick Add) keeps counter billing flexible for unstocked miscellaneous hardware items.
3. **Prioritize the Pre-Migration Audit & Stock Count:** Before running Phase 4 data migration from the live office PC, export a fresh JSON backup and verify physical stock on any `0`-stock fast-moving items so strict stock checks do not slow down day-1 counter billing.
4. **Add an Off-Site R2/S3 JSON Backup Mirror Alongside Supabase Pro:** For <$1/month, an independent daily/hourly JSON snapshot in Cloudflare R2 gives you a vendor-independent recovery path that also remains 100% compatible with v1.0 `DB.restoreData()` rollback.

---

*Phase 1.1 Review complete. Awaiting your decisions on Section 2 and approval before starting Phase 2.*
