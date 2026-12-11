# PHASE-3.1-INTEGRATION-AUDIT.md — Read-Only Cloud Integration Audit

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System
**Audit Mode:** Read-Only Architecture & Code Integration Audit
**Constraints Honored:** Zero source files modified, deleted, or formatted; zero packages installed; zero remote Supabase connections; zero local DB or real data changes; existing Vanilla JS architecture preserved.

---

## 1. Current Architecture Map

### 1.1 Entry Point & Global Script Load Order
- **Entry HTML:** [`index.html`](index.html) loads `Inter` font, [`src/styles/main.css`](src/styles/main.css), and 23 global IIFE scripts sequentially (lines 35–67) with no bundler or module loader:
  1. Seed data: [`src/database/products/products.js`](src/database/products/products.js) (`SampleProducts`)
  2. Core utilities & storage: [`KeyboardShortcuts.js`](src/utils/KeyboardShortcuts.js), [`BillingCalculator.js`](src/utils/BillingCalculator.js), [`diskStorage.js`](src/database/diskStorage.js), [`db.js`](src/database/db.js), [`helpers.js`](src/utils/helpers.js)
  3. Components: [`Sidebar.js`](src/components/Sidebar/Sidebar.js), [`Navbar.js`](src/components/Navbar/Navbar.js), [`ProductSearch.js`](src/components/ProductSearch/ProductSearch.js), [`BillTable.js`](src/components/BillTable/BillTable.js) *(placeholder)*, [`InvoicePreview.js`](src/components/InvoicePreview/InvoicePreview.js)
  4. Pages: [`Dashboard.js`](src/pages/Dashboard/Dashboard.js), [`Billing.js`](src/pages/Billing/Billing.js), [`Products.js`](src/pages/Products/Products.js), [`Customers.js`](src/pages/Customers/Customers.js), [`Reports.js`](src/pages/Reports/Reports.js), [`Settings.js`](src/pages/Settings/Settings.js)
  5. Secondary utilities & bootstrap: [`storage-helper.js`](src/utils/storage-helper.js), [`folder-setup.js`](src/utils/folder-setup.js), [`export-helper.js`](src/utils/export-helper.js), [`invoice-archiver.js`](src/utils/invoice-archiver.js), [`safety-checks.js`](src/utils/safety-checks.js), [`database.js`](src/database/database.js), [`router.js`](src/utils/router.js), [`app.js`](src/app.js)
- **Dead / Placeholder Files Confirmed:** [`src/database/bills/bills.js`](src/database/bills/bills.js) (`BillsDB`), [`src/database/customers/customers.js`](src/database/customers/customers.js) (`CustomersDB`), [`src/components/BillTable/BillTable.js`](src/components/BillTable/BillTable.js), and `Helpers` in [`helpers.js`](src/utils/helpers.js#L9-L13) are unimplemented placeholders; [`safety-checks.js`](src/utils/safety-checks.js) is loaded globally but never invoked by `Billing.js` or `db.js`.

### 1.2 Boot & Routing Lifecycle
- [`src/app.js`](src/app.js#L8-L18) runs on `DOMContentLoaded`: calls `DB.init()`, `Sidebar.mount()`, `Navbar.mount()`, and `Router.init()`.
- [`src/utils/router.js`](src/utils/router.js#L10-L44) maps `#dashboard`, `#billing`, `#products`, `#customers`, `#reports`, `#settings` (default `dashboard`), calls `KeyboardShortcuts.clear()`, then calls `page.render(container)`.
- Page stylesheets (`Dashboard.css`, `Billing.css`, `Products.css`—shared by Customers & Reports—and `Settings.css`) are dynamically appended to `<head>` on first render.

### 1.3 Phase 2 Backend Contracts Inspected
- **5 Ordered Migrations:** [`202612100001_core_schema.sql`](supabase/migrations/202612100001_core_schema.sql) through [`202612100005_storage_buckets_and_policies.sql`](supabase/migrations/202612100005_storage_buckets_and_policies.sql).
- **11 Tables + `FORCE RLS`:** `shops`, `user_profiles`, `shop_settings`, `products`, `product_costs` (hidden from `cashier`), `product_history`, `customers`, `bill_sequences`, `bills`, `bill_items`, `audit_logs`.
- **11 `SECURITY DEFINER` RPCs:** `create_bill_atomic`, `update_bill_atomic`, `update_bill_payment_mode`, `soft_delete_bill_atomic`, `restore_bill_atomic`, `permanent_delete_bill_atomic`, `upsert_product_atomic`, `archive_product_atomic`, `archive_customer_atomic`, `update_shop_settings`, `update_shop_profile`.
- **Test Suites:** [`tests/run-tests.js`](tests/run-tests.js) (16 v1.0 unit/reliability tests — PASS), [`supabase/tests/security_acceptance.sql`](supabase/tests/security_acceptance.sql) (`NOT RUN`), [`tests/security-acceptance.mjs`](tests/security-acceptance.mjs) (35 E2E cases — `NOT RUN`).

---

## 2. Existing Storage & Data Flow

### 2.1 Four-Tier Local Storage Behavior (`src/database/db.js` & Utilities)
1. **In-Memory `_cache` (`db.js:28-53`):** All reads (`DB.Products.all()`, `DB.Bills.all()`, `DB.Customers.all()`, `DB.BillItems.forBill()`, `DB.stats()`, etc.) read synchronously from `_cache` (`< 1ms`). `T.set()` serializes to `localStorage` first and updates `_cache` only on success.
2. **`localStorage` (`svmh_*` keys):**
   - Canonical tables: `svmh_products`, `svmh_customers`, `svmh_bills` (includes `isDeleted: true`), `svmh_bill_items`, `svmh_product_history` (capped at 500 entries), `svmh_settings`, `svmh_meta`.
   - Auxiliary UI/backup keys: `editingInvoiceId` (used by `Dashboard.js`, `InvoicePreview.js`, `Billing.js`), `billing_draft` + `svmh_billing_draft` (duplicated in `Billing.js:1643-1644`), `svmh_storage_path`, `svmh_folders`, `svmh_archived_invoices`, `svmh_backup_before_restore`, `svmh_auto_backup_YYYY-MM-DD`, `svmh_auto_backup_last_date`.
3. **IndexedDB (`SVMH_Billing_DurableStore`, v1, `db.js:158-247`):**
   - `_openIDB()` creates 7 stores (`bills`, `bill_items`, `products`, `customers`, `settings`, `meta`, `product_history`).
   - **Confirmed Defect:** `_syncToIndexedDB()` clears and writes only 5 stores asynchronously (omits `settings` and `meta`), and `_checkAndRecoverFromIndexedDB()` is never called in `DB.init()`.
4. **DiskStorage (`diskStorage.js`) & FolderSetup (`folder-setup.js`):**
   - `DiskStorage._dirHandle` holds an ephemeral File System Access API directory handle (lost on reload).
   - `FolderSetup` runs a 60s `setInterval` that writes full JSON backups into `localStorage` at >= 19:30 (`svmh_auto_backup_YYYY-MM-DD`).

### 2.2 Confirmed Code Findings vs. Assumptions

| Category | Confirmed Code Findings (Directly Observed) | Assumptions / Unverified Runtime Behaviors |
| :--- | :--- | :--- |
| **Auth / Users** | Zero authentication or user roles exist anywhere in `src/` or `index.html`. | Staff will authenticate via Supabase Auth email/password (no self-signup; `enable_signup = false` in `supabase/config.toml`). |
| **DB Calls** | Every page and component calls `DB.*` **synchronously** (`Billing.js`, `Dashboard.js`, `Products.js`, `Customers.js`, `Reports.js`, `Settings.js`, `InvoicePreview.js`, `helpers.js`). | Phase 2 RPCs have not yet executed against a live local PostgreSQL/Supabase instance because Docker/Supabase CLI/`psql` are absent on this machine. |
| **Cache Wipe Trap** | `Dashboard.js:729`, `Products.js:564`, `Customers.js:514`, and `Reports.js:577` all invoke `DB.init()` on every `render()`, and `db.js:1114-1117` clears `_cache` on every `DB.init()` call. | Calling `DB.init()` on route changes in Cloud Mode without an idempotency guard would wipe hydrated cloud data or trigger redundant network fetches. |
| **Payment Modes** | `Billing.js:1272`, `Dashboard.js:220`, `Settings.js:289`, `Reports.js:310` all use the exact 6 modes: `Cash`, `GPay`, `PhonePe`, `Card`, `Bank Transfer`, `Credit`. `Billing.js` ignores `DB.Settings.get().defaultPaymentMode` on initial render. | None — verified directly in both UI and Phase 2.1 SQL constraints. |
| **5 Audited v1.0 Bugs** | 1) `Billing.js:500` reads `tr.dataset.productGst` instead of row-edited `tr.dataset.gstPct`.<br>2) `Reports.js:667` Product CSV export references undefined `rows`.<br>3) `Dashboard.js:37` & `Reports.js:42` use UTC `_todayISO()` vs `db.js:64` local `_today()`.<br>4) `db.js:1298` `restoreData()` writes `deleted_bills` instead of keeping `isDeleted` in `bills`.<br>5) `db.js` `_checkAndRecoverFromIndexedDB()` unused & `_syncToIndexedDB()` omits `settings`/`meta`. | Browser-level behavior of `IndexedDB` recovery & `Reports.js` CSV export on Windows Chrome has not been manually exercised in this session. |
| **Quick Add & Policy #4** | `Billing.js:1143-1162` calls `DB.Products.insert()` when clicking `"Save to Products & Add to Bill"`. | Under Approved Policy #4, `upsert_product_atomic` restricts product creation to `owner`/`manager`; cashiers must use `"Add to Bill"` (`product_id: null`) unless granted an insert-only RPC. |

---

## 3. Files & Functions Phase 3 Must Integrate With

| File | Exact Functions / Symbols to Integrate | Integration Purpose |
| :--- | :--- | :--- |
| [`index.html`](index.html#L34-L67) | `<script>` load chain | Load `@supabase/supabase-js` UMD, dev/runtime cloud config, `cloudClient.js`, `authManager.js`, `syncOutbox.js` before `db.js` & `app.js`. |
| [`src/app.js`](src/app.js#L8-L18) | `DOMContentLoaded` bootstrap | Enforce auth/session gate (when Cloud Mode active), hydrate `DB` asynchronously, mount `Sidebar`/`Navbar`, then call `Router.init()`. |
| [`src/components/Navbar/Navbar.js`](src/components/Navbar/Navbar.js#L9-L21) | `Navbar.mount()` | Replace hardcoded `"Disk Storage Active • Auto-Save ON"` badge with live user/role pill, connection/sync status (`Online • Synced`, `Syncing...`, `Offline • Pending (N)`), lock/logout button, and manual `"Sync Now"` trigger. |
| [`src/components/Sidebar/Sidebar.js`](src/components/Sidebar/Sidebar.js#L9-L50) | `Sidebar.mount()`, `menuItems` | Apply role-based nav visibility (e.g., hide `Settings` admin sections or `Billing` for `accountant`). |
| [`src/database/db.js`](src/database/db.js) | `DB.init`, `Products.*`, `Customers.*`, `Bills.*`, `BillItems.*`, `ProductHistory.*`, `Settings.*`, `nextBillNo`, `saveBill`, `updateBill`, `deleteBill`, `restoreBill`, `permanentlyDeleteBill`, `updateBillPaymentMode`, `backupData`, `restoreData`, `_hardReset` | Keep synchronous `_cache` reads & local fallback intact; add async cloud hydration, Realtime delta patching, RPC write delegation (`*Async` methods + backward-compatible local sync), `IndexedDB` outbox, and field mappers (`snake_case` ↔ `camelCase`). Disable `_hardReset()` in Cloud Mode. |
| [`src/database/database.js`](src/database/database.js#L10-L30) | `Database` abstraction | Wire `Database.getMode()` / `syncStatus()` or retire placeholder delegation safely. |
| [`src/pages/Billing/Billing.js`](src/pages/Billing/Billing.js) | `_collectBillData`, `_saveBill`, `_openInvoicePreview`, `_clearAll`, `_handleQuickAddSubmit`, `_buildHTML`, `loadBillForEdit`, `render` | Await `DB.saveBillAsync` / `DB.updateBillAsync` under existing `_isSaving` lock; handle `OFFLINE_GST_DISABLED`, `INSUFFICIENT_STOCK`, `CONFLICT_STALE_BILL`; display provisional `"PROVISIONAL / OFFLINE RECEIPT"` vs server `SVMH-YYYYMM-NNNN`; restrict Quick Add `"Save to Products"` by role; fix line 500 `gstPct` bug; apply `DB.Settings.get().defaultPaymentMode`. |
| [`src/components/InvoicePreview/InvoicePreview.js`](src/components/InvoicePreview/InvoicePreview.js#L65-L270) | `show()`, `_renderModal()` | Render provisional offline watermark when `bill.isProvisionalOffline === true`; hide `Edit Bill` button for `cashier` role on saved bills; resolve `shopSettings.logoUrl` via signed Storage URL. |
| [`src/pages/Dashboard/Dashboard.js`](src/pages/Dashboard/Dashboard.js) | `_todayISO`, `_updateUI`, `initializeDashboardEvents`, `render` | Await async payment edit / soft-delete / restore / permanent-delete calls; gate Edit/Delete/Restore by `manager`/`owner` and Permanent Delete by `owner`; show `Pending Cloud Sync` outbox rows & conflict retry/resolve action; fix UTC `_todayISO()`. |
| [`src/pages/Products/Products.js`](src/pages/Products/Products.js) | `_renderTable`, `_openModal`, `_saveProduct`, `_confirmDelete`, `render` | Hide `Purchase Price` column & modal field when role is `cashier`; hide Add/Edit/Delete buttons & `F3`/`F4`/`Del` handlers when role lacks permission; call async `upsert_product_atomic` / `archive_product_atomic`; map `product_code` (`PRD001`) cleanly alongside `UUID`. |
| [`src/pages/Customers/Customers.js`](src/pages/Customers/Customers.js) | `_openCustomerModal`, `_handleDelete`, `render` | Call async customer create/update and `archive_customer_atomic`; gate archive button to `manager`/`owner`. |
| [`src/pages/Reports/Reports.js`](src/pages/Reports/Reports.js) | `_todayISO`, `btn-export-excel` | Fix Product CSV export `rows` bug & UTC `_todayISO()`; gate report access per role matrix (`cashier` limited or blocked per policy). |
| [`src/pages/Settings/Settings.js`](src/pages/Settings/Settings.js) | `render`, `btn-save-settings`, `set-logo-file`, `btn-backup-now`, `btn-reset-db` | Wire `update_shop_settings` / `update_shop_profile` RPCs, upload logo to `shop-assets` bucket, list/download cloud `backups/` snapshots (owner/accountant), hide `"Reset System"` (`_hardReset`) in Cloud Mode, and add Owner-only Staff Management panel (if backed by Edge Function). |
| [`src/utils/helpers.js`](src/utils/helpers.js#L199-L210) | `deleteBill` global | Route to async `DB.deleteBillAsync` with permission guard or deprecate unsafe direct DOM removal. |
| [`src/utils/folder-setup.js`](src/utils/folder-setup.js#L26-L80) | `FolderSetup.checkAutoBackup` | Disable `localStorage` daily snapshot bloat when Cloud Mode is active to prevent `QuotaExceededError`. |

### 3.1 Schema Field Mapping (`PostgreSQL snake_case` ↔ `v1.0 camelCase`)
- **`products`:** `id` (`UUID`), `productCode` (`product_code` e.g. `PRD001`), `name`, `model`, `category`, `brand`, `hsn`, `unit`, `rate`, `gst` (`gst_pct`), `trackInventory` (`track_inventory`), `stock`, `minStock` (`min_stock`), `purchasePrice` (`product_costs.purchase_price` — only present for `owner`/`manager`/`accountant`), `version`, `isActive` (`is_active`).
  - *Important:* Because `Products.js` displays `p.id` as the `Code` column and `ProductSearch.js` displays `product.id` as `.ps-code-badge`, Phase 3 should display `p.productCode || p.id` in UI badges while using `p.id` (UUID in Cloud Mode, `PRD###` in Local Mode) as the relational key, and map `product_code` ↔ `UUID` during search/hydration.
- **`bills`:** `id`, `billNo` (`bill_no`), `offlineRef` (`offline_ref`), `date` (`bill_date`), `customerId` (`customer_id`), `customerName` (`customer_name`), `customerPhone` (`customer_phone`), `customerAddress` (`customer_address`), `billType` (`bill_type`), `paymentMode` (`payment_mode`), `itemCount` (`item_count`), `subtotal`, `totalItemDiscount` (`total_item_discount`), `totalTaxable` (`total_taxable`), `totalGst` (`total_gst`), `billDiscount` (`bill_discount`), `roundOff` (`round_off`), `grandTotal` (`grand_total`), `isDeleted` (`is_deleted`), `version`, `createdAt` (`created_at`), `updatedAt` (`updated_at`).

---

## 4. Proposed Authentication & Session Flow

1. **Runtime Mode Switch (`src/config/cloudConfig.js`):**
   - `mode: 'cloud' | 'local'` (plus `supabaseUrl` & public `supabaseAnonKey` **only**; zero `service_role` keys).
   - When `mode === 'local'` (or inside Node.js `tests/run-tests.js`), `DB` behaves identically to v1.0 with zero network calls.
2. **Startup Auth Gate (`src/services/authManager.js` + `src/app.js`):**
   - Load `@supabase/supabase-js` v2 UMD script from pinned CDN/local vendor file.
   - On `DOMContentLoaded`, call `supabase.auth.getSession()`.
   - **No session (or offline with no cached session):** Render a clean Vanilla JS Login Overlay (`Email` + `Password` form) *before* mounting `Sidebar`, `Navbar`, or `Router`, temporarily disabling `KeyboardShortcuts`.
   - **Valid session (or offline with valid cached profile in `IndexedDB`):** Query `public.user_profiles` + `public.shops` for `auth.uid()` (`is_active = true`). If `is_active === false` or no profile exists, sign out immediately and show `"Account inactive or unassigned"`.
3. **Session Lifecycle & Counter Continuity:**
   - Supabase JS handles automatic JWT refresh-token rotation. Subscribe to `onAuthStateChange('SIGNED_OUT' | 'TOKEN_REFRESHED')`.
   - If a token expires while offline at the counter, keep cached read/provisional-normal billing working only for the authenticated offline session, and prompt re-login before syncing queued outbox mutations upon reconnect.
   - Support an optional **Quick Screen Lock** (locks UI overlay without discarding in-progress `billing_draft`).

---

## 5. Proposed Cloud / Local Database Adapter Design

1. **Preserving Synchronous `< 1ms` Reads (`_cache`):**
   - All existing read methods (`DB.Products.all()`, `DB.Products.search()`, `DB.Bills.all()`, `DB.Bills.deleted()`, `DB.Customers.all()`, `DB.BillItems.forBill()`, `DB.Settings.get()`, `DB.stats()`) continue returning synchronously from `_cache`.
2. **Idempotent `DB.init()` & Two-Stage Hydration:**
   - **Stage 1 (Instant Boot):** Load cached shop tables (`products`, `product_costs` if privileged, `customers`, `bills`, `bill_items`, `product_history`, `shop_settings`) from `IndexedDB` (`SVMH_Billing_DurableStore`, scoped by `shop_id`) into `_cache` so the app renders immediately.
   - **Stage 2 (Cloud Sync):** Fetch authoritative rows from Supabase PostgREST (`SELECT` filtered by `FORCE RLS`), merge any pending `sync_outbox` provisional items into the view, persist fresh snapshots to `IndexedDB`, and start **Supabase Realtime** subscriptions (`postgres_changes` on `products`, `bills`, `bill_items`, `customers`, `shop_settings`) that patch `_cache` and emit a custom `svmh:data-updated` DOM event so active pages refresh smoothly.
   - **Guard:** Subsequent `DB.init()` calls inside page `render()` functions become no-ops once hydrated for the current `(shop_id, user_id)` session.
3. **Async Transactional Writes (`*Async` Bridge):**
   - `DB.saveBillAsync(payload)` → if online, calls `supabase.rpc('create_bill_atomic', ...)`; on commit, updates `_cache` (`bills`, `bill_items`, `products`, `customers`, `product_history`) + `IndexedDB` immediately.
   - `DB.updateBillAsync(...)` → calls `update_bill_atomic` passing `p_expected_version` (`online` required).
   - `DB.updateBillPaymentModeAsync(...)`, `DB.deleteBillAsync(...)`, `DB.restoreBillAsync(...)`, `DB.permanentlyDeleteBillAsync(...)`, `DB.Products.upsertAsync(...)`, `DB.Products.archiveAsync(...)`, `DB.Customers.archiveAsync(...)`, `DB.Settings.setAsync(...)` → call their corresponding Phase 2 `SECURITY DEFINER` RPCs and patch `_cache`.
   - Synchronous `DB.saveBill` / `DB.updateBill` remain intact for `local` mode and `tests/run-tests.js`.

---

## 6. Offline Outbox & Synchronization Design

1. **IndexedDB `sync_outbox` Object Store (`IDB_VER` upgraded `1 → 2`):**
   - Each queued offline bill stores:
     - `clientIdempotencyKey` (UUIDv4, generated once before save/retry)
     - `offlineRef`: `OFFLINE-{terminalId}-{YYYYMMDD}-{seq}` (never `SVMH-*`)
     - `status`: `'PENDING_SYNC' | 'SYNCING' | 'SYNC_CONFLICT'`
     - `payload`: normalized `create_bill_atomic` parameters
     - `createdAtClient`: ISO timestamp
     - `lastError`: string | null
2. **Pre-Flight Offline Guardrails (Client + Server):**
   - Before queuing an offline bill when `!navigator.onLine` (or network timeout during `create_bill_atomic`):
     - If `billType === 'gst'` and `!DB.Settings.get().allowOfflineGstBills`: **block save immediately** in `Billing.js` with clear error (`"Offline GST bills are disabled. Switch to Normal Bill (Provisional Receipt) or reconnect."`), matching server-side `OFFLINE_GST_DISABLED` enforcement.
     - Verify local cached `product.stock >= requestedQty` for `track_inventory` items (advisory pre-check; authoritative check happens on server sync).
     - **Saved-bill edits, soft-deletes, restores, and product/settings mutations** are disabled while offline (Read-Only Offline Guard) to prevent multi-terminal divergence.
3. **Provisional Receipt Printing (`InvoicePreview.js`):**
   - Bills saved offline carry `isProvisionalOffline: true` and print with a prominent `"PROVISIONAL / OFFLINE RECEIPT — Official Bill No. Pending Cloud Sync"` header showing `offlineRef`.
4. **FIFO Synchronization Worker:**
   - Triggered on `window.addEventListener('online')`, on app boot, and via `Navbar` `"Sync Now"` button, protected by an exclusive `_isSyncingOutbox` lock.
   - Processes `PENDING_SYNC` items sequentially in `createdAtClient` order via `create_bill_atomic` using the persisted `clientIdempotencyKey`.
   - On success (`bill` returned with official `SVMH-YYYYMM-NNNN`), removes item from `sync_outbox`, inserts official bill into `_cache`, and notifies the user so an official Tax Invoice can be viewed/printed.

---

## 7. Conflict-Resolution Strategy

| Conflict / Error Scenario | Server Signal | Client Resolution Strategy |
| :--- | :--- | :--- |
| **Network timeout after server commit** | `idempotent_replay: true` on retry with same `client_idempotency_key` | Treat as success; replace outbox entry with returned official `SVMH-YYYYMM-NNNN` bill; zero duplicate stock deduction. |
| **Insufficient stock on online save or offline reconnect** | `INSUFFICIENT_STOCK:code:name:avail:req` (`P0001`) | Transaction rolled back cleanly on server. For online save: keep items in Billing editor and highlight insufficient product. For offline outbox: mark entry `SYNC_CONFLICT`, alert manager in Dashboard Outbox panel to adjust physical stock or edit queued bill and retry. |
| **Concurrent edit on same bill (`version` mismatch)** | `CONFLICT_STALE_BILL` (`40001`) | Reject overwrite; prompt operator `"This bill was updated on another terminal. Reload latest version?"` and refresh `_cache` from server. |
| **Offline normal bill edited to GST while disabled** | `OFFLINE_GST_DISABLED` (`P0001`) | Reject conversion cleanly in Billing/Outbox UI; preserve original `normal` bill state. |
| **Inactive user / revoked permission mid-session** | `UNAUTHENTICATED` (`28000`) / `FORBIDDEN_*` (`42501`) | Clear privilege cache, refresh profile/session; if inactive/revoked, lock UI and prompt login. |

---

## 8. Security & Authorization Considerations

1. **Zero `service_role` Exposure:** Browser files (`src/**`, `index.html`) will contain **only** `SUPABASE_URL` and public `SUPABASE_ANON_KEY`. Staff management (`manage-staff`) and full-shop JSON backup generation remain server-side Edge Functions.
2. **Database as Authority:** UI role gating (`Sidebar`, `Products` Purchase Price hiding, `Dashboard` Edit/Delete/Trash buttons, `Billing` Quick Add `"Save to Products"` hiding for `cashier`) improves UX, while PostgreSQL `FORCE RLS`, `product_costs` separation, and `SECURITY DEFINER` RPC role checks remain the true enforcement boundary.
3. **XSS & Output Escaping:** Preserve existing `_esc()` HTML escaping across all dynamic DOM templates when rendering server-fetched names, addresses, and error messages.
4. **Disable Dev-Only `_hardReset()` in Cloud Mode:** Guard `DB._hardReset()` and remove `"Reset System"` button in `Settings.js` when `mode === 'cloud'`.
5. **Draft Isolation:** Namespace `billing_draft` and `editingInvoiceId` keys by `shop_id:user_id` in Cloud Mode so switching staff accounts on a shared counter PC never leaks another operator's draft.

---

## 9. Performance & Regression Risks

1. **Counter Typing & Shortcut Latency:**
   - **Risk:** Blocking `ProductSearch`, `BillingCalculator`, or `KeyboardShortcuts` on async DB calls would break fast counter entry (`F2`, `↑/↓`, `Enter`, `Tab`, `F6`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`, `Delete`, `Escape`).
   - **Mitigation:** Keep `ProductSearch.js`, `BillingCalculator.js`, and `KeyboardShortcuts.js` synchronous against `_cache`; only `_saveBill()` (which already has `_isSaving` lock) awaits network/outbox.
2. **Repeated `DB.init()` Wiping `_cache`:**
   - **Risk:** `Dashboard`, `Products`, `Customers`, and `Reports` call `DB.init()` on every route navigation (`db.js:1115` clears `_cache`).
   - **Mitigation:** Make `DB.init()` idempotent when already initialized for the active session.
3. **`localStorage` Quota Exhaustion:**
   - **Risk:** `FolderSetup` daily backups + `Settings` base64 logos + duplicate `billing_draft` keys exhaust 5–10 MB `localStorage`.
   - **Mitigation:** Store cloud tables in `IndexedDB` (hundreds of MB capacity), store logos in `shop-assets` bucket, and disable `FolderSetup` `localStorage` auto-backups in Cloud Mode.
4. **Backward Compatibility of `tests/run-tests.js`:**
   - **Risk:** Changing `DB.saveBill` or `DB.init` signatures could break the 16 existing local regression tests.
   - **Mitigation:** Keep `mode === 'local'` (default when no cloud config/session is loaded) 100% synchronous and API-compatible, and run `node tests/run-tests.js` after every sub-phase.

---

## 10. Recommended Implementation Order & Sub-Phase Test Gates

> **Prerequisite Gate Before Sub-Phase 3.2B+:** Provision local Docker + Supabase CLI (or isolated dev project) and execute Phase 2 [`security_acceptance.sql`](supabase/tests/security_acceptance.sql) + [`security-acceptance.mjs`](tests/security-acceptance.mjs) so the database layer is verified before live client wiring.

| Sub-Phase | Scope | Exact Required Test Cases After Sub-Phase |
| :--- | :--- | :--- |
| **3.2A — v1.0 Bug Fixes & IndexedDB Hardening (Local Safe)** | Fix the 5 audited v1.0 defects (`Billing.js` `gstPct`, `Reports.js` product CSV `rows`, local `_todayISO()`, `restoreData` `deleted_bills`, IndexedDB `settings`/`meta` sync & recovery). | 1. `node tests/run-tests.js` (16/16 PASS).<br>2. New regression tests for row-edited GST % save, Product CSV export, IST midnight date filter, and IndexedDB recovery.<br>3. Manual browser smoke test of `F2`, `F6`, `Esc`, `Ctrl+S/P/N`. |
| **3.2B — Config, Auth Gate & Role Session Manager** | Add `cloudConfig.js`, `@supabase/supabase-js` UMD, `authManager.js`, login/lock overlay, `Navbar` user/status pill, `Sidebar`/`Settings` role gating. | 1. Unauthenticated boot shows login overlay; shortcuts disabled until login.<br>2. Login as `owner`, `manager`, `cashier`, `accountant` verifies role claims & UI gating.<br>3. Inactive user forced sign-out.<br>4. `local` mode bypasses login & `tests/run-tests.js` passes 16/16. |
| **3.2C — Dual-Mode `DB` Adapter + Hydration + Realtime** | Implement `cloudClient.js` & `DB` Cloud Mode hydration (`IndexedDB` + PostgREST + Realtime CDC), `snake_case`↔`camelCase` mappers, idempotent `DB.init()`, `product_costs` hiding. | 1. `<1ms` `ProductSearch` & route switches (no `_cache` wipe).<br>2. Two browser tabs/profiles reflect new bill & stock update via Realtime.<br>3. `cashier` network/DOM inspection confirms zero `purchase_price` exposure. |
| **3.2D — Atomic Billing, Catalog, Customer & Settings Wiring** | Wire `Billing.js`, `Dashboard.js`, `Products.js`, `Customers.js`, `Settings.js`, `InvoicePreview.js` to `*Async` RPCs (`create_bill_atomic`, `update_bill_atomic`, etc.) & Storage logo upload. | 1. Online GST & Normal bill save, edit (`version` increment), payment mode update, soft-delete, restore, permanent delete.<br>2. Concurrent edit triggers `CONFLICT_STALE_BILL` prompt.<br>3. Insufficient stock rejected cleanly without clearing user's bill rows.<br>4. All billing keyboard shortcuts (`F2`, `F3`, `F4`, `F6`, `Ctrl+S/P/N`, `Tab`, `Del`, `Esc`) verified. |
| **3.2E — Offline Outbox & Conflict Resolution UI** | Upgrade `IndexedDB` v2 (`sync_outbox`), offline provisional normal billing, offline GST block, FIFO reconnect sync, `SYNC_CONFLICT` Dashboard panel. | 1. Offline GST blocked when `allow_offline_gst_bills = false`.<br>2. Offline Normal bill prints `"PROVISIONAL / OFFLINE RECEIPT"` with `OFFLINE-*` ref.<br>3. Reconnect syncs idempotently & assigns official `SVMH-YYYYMM-NNNN`.<br>4. Simulated two-terminal stock exhaustion surfaces `SYNC_CONFLICT` cleanly. |
| **3.2F — Full End-to-End Verification** | Re-run all Phase 2 SQL/E2E acceptance suites + Phase 3 UI/offline/shortcut E2E checklist before Phase 4 migration. | 1. `tests/run-tests.js` (100% PASS).<br>2. `supabase/tests/security_acceptance.sql` + `tests/security-acceptance.mjs` (100% PASS).<br>3. Multi-terminal, offline/reconnect, and keyboard workflow sign-off. |

---

*End of Phase 3.1 Read-Only Cloud Integration Audit. Stopping here as instructed; awaiting your review before beginning Phase 3.2.*
