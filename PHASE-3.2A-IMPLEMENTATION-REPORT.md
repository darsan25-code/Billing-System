# PHASE-3.2A-IMPLEMENTATION-REPORT.md — Local Bug Fixes & IndexedDB Hardening

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System
**Phase Status:** **COMPLETE** (Local mode only; zero cloud/Supabase auth/adapters/migrations touched)
**Next Phase:** Stopping after Phase 3.2A as instructed. Do not begin Phase 3.2B until approved.

---

## 1. Summary of Changes Implemented

### Task 1 — GST Percentage Override ([`src/pages/Billing/Billing.js`](src/pages/Billing/Billing.js#L495-L512))
- Fixed `_collectBillData()` so it reads the live row `.gst-input` value (and `tr.dataset.gstPct`) rather than overwriting manual edits with `tr.dataset.productGst`.
- Also updated `_collectBillData()` to read `.rate-input` cleanly and updated `loadBillForEdit()` ([`Billing.js`](src/pages/Billing/Billing.js#L1808-L1828)) to restore overridden `rate` and `gstPct` (including `0%`) when reopening a saved GST bill for editing.

### Task 2 — Product Sales CSV Export ([`src/pages/Reports/Reports.js`](src/pages/Reports/Reports.js#L670-L699))
- Fixed the `ReferenceError: rows is not defined` in the `Product Sales Report` (`else`) branch of `#btn-export-excel`.
- Built `rows` matching `_renderProductReport()` (`Code`, `Product Name`, `Category`, `Selling Rate (INR)`, `Stock Left`, `Qty Sold`, `Revenue Generated (INR)`) using the active filtered bills.

### Task 3 — Local Date Consistency Across IST Midnight ([`db.js`](src/database/db.js#L63-L70), [`Dashboard.js`](src/pages/Dashboard/Dashboard.js#L36-L45), [`Reports.js`](src/pages/Reports/Reports.js#L42-L48), [`folder-setup.js`](src/utils/folder-setup.js#L34-L36))
- Replaced UTC `new Date().toISOString().split('T')[0]` and `.toISOString().slice(0, 7)` calls in date filters, daily/weekly/monthly charts, CSV filenames, `DB.Bills.weeklyRevenue()`, and `FolderSetup.checkAutoBackup()` with deterministic local calendar `YYYY-MM-DD` formatting (`_localDateISO`), eliminating day/month boundary shifts between `00:00` and `05:30` IST.

### Task 4 — Deleted Bill Restoration ([`src/database/db.js`](src/database/db.js#L1360-L1377))
- Added `_mergeDeletedBillsIntoCanonical()` and updated `DB.restoreData()` so `deletedBills` are merged into the canonical `svmh_bills` collection with `isDeleted: true` instead of being written to an unused `svmh_deleted_bills` key.
- Updated `DB.init()` to reconcile any orphaned `svmh_deleted_bills` key from earlier restores into `svmh_bills`, and updated `restoreData()` rollback to restore `deletedBills` and `meta` cleanly.

### Task 5 — IndexedDB Reliability & Hardening ([`src/database/db.js`](src/database/db.js#L160-L465), [`src/app.js`](src/app.js#L8-L21))
- **No IDB Schema Bump Required:** Kept `IDB_NAME = 'SVMH_Billing_DurableStore'`, `IDB_VER = 1`. Stored singleton `settings` and `meta` objects inside their existing `keyPath: 'id'` object stores wrapped as `{ id: 'singleton_settings', data }` and `{ id: 'singleton_meta', data }`.
- **All 7 Stores Synced & Awaited:** `_syncToIndexedDB()` now serializes writes via `_idbSyncQueue`, awaits `tx.oncomplete` / `tx.onerror` / `tx.onabort`, syncs all 7 stores (`bills`, `bill_items`, `products`, `customers`, `product_history`, `settings`, `meta`), and also runs after standalone `Products.*`, `Customers.*`, and `Settings.set` mutations.
- **Safe Recovery on Init:** `DB.init()` marks fresh empty-storage seeds (`_freshSeed: true`) and defers `_syncToIndexedDB()` until `_checkAndRecoverFromIndexedDB()` finishes checking IndexedDB—preventing empty/seed startup from wiping real business records stored in IndexedDB. Added `DB.initAsync()` (awaited by [`src/app.js`](src/app.js#L10-L15)).
- **Freshness & Corruption Guards:** `_checkAndRecoverFromIndexedDB()` never overwrites newer valid `localStorage` data with stale IndexedDB snapshots, wraps writes in snapshot/rollback so `QuotaExceededError` cannot clear or leave partial data, and handles unavailable, blocked (`onblocked`), errored, or corrupted IndexedDB gracefully.

### Defensive Fixes Discovered During Phase 3.2A Testing
1. **Numeric Product ID Search Crash ([`ProductSearch.js`](src/components/ProductSearch/ProductSearch.js#L105-L112), [`db.js`](src/database/db.js#L496-L505)):** Wrapped `p.id`, `p.name`, `p.model`, `p.brand`, `p.unit` with `String(... || '')` before `.toLowerCase()` so seeded products with numeric `id` (`1..35`) do not throw `TypeError`.
2. **Post-Save Toast Crash on `Ctrl+N` ([`Billing.js`](src/pages/Billing/Billing.js#L113-L127)):** `_showToast()` now restores `<span class="toast-msg"></span>` and clears inline positioning styles if `_showSaveToast()` previously replaced `#billing-toast.innerHTML`.

---

## 2. Files Changed

| File | Summary of Change |
| :--- | :--- |
| [`src/pages/Billing/Billing.js`](src/pages/Billing/Billing.js) | Fixed `_collectBillData()` row `gstPct`/`rate` reading, `loadBillForEdit()` GST/rate hydration, and `_showToast()` `.toast-msg` guard. |
| [`src/pages/Reports/Reports.js`](src/pages/Reports/Reports.js) | Fixed Product CSV export `rows` definition and replaced UTC date slicing with `_localDateISO`. |
| [`src/pages/Dashboard/Dashboard.js`](src/pages/Dashboard/Dashboard.js) | Replaced UTC `_todayISO`, `_yesterdayISO`, and 7/30-day date filters with `_localDateISO`. |
| [`src/utils/folder-setup.js`](src/utils/folder-setup.js) | Used local calendar `YYYY-MM-DD` for daily auto-backup date tracking. |
| [`src/database/db.js`](src/database/db.js) | Local-date consistency, `deletedBills` canonical merge in `restoreData()`/`init()`, 7-store awaited `_syncToIndexedDB()`, safe freshness-checked `_checkAndRecoverFromIndexedDB()`, `initAsync()`, and `String()` search guard. |
| [`src/components/ProductSearch/ProductSearch.js`](src/components/ProductSearch/ProductSearch.js) | Coerced product fields via `String(... || '')` in `_filter()` to avoid numeric-`id` `TypeError`. |
| [`src/app.js`](src/app.js) | Awaited `DB.initAsync()` on `DOMContentLoaded` before mounting `Router`. |
| [`tests/run-tests.js`](tests/run-tests.js) | Added Tests 17–24 covering all 7 required Phase 3.2A cases plus keyboard shortcut verification. |
| [`PHASE-3.2A-IMPLEMENTATION-REPORT.md`](PHASE-3.2A-IMPLEMENTATION-REPORT.md) | This report. |

*(Zero Supabase migrations, Phase 2 test files, or cloud auth/adapter files were modified.)*

---

## 3. Verification & Test Results

### A. Syntax Verification
- Checked every `src/**/*.js` file and `tests/run-tests.js` via `node --check`: **PASS** (`SYNTAX_EXIT=0`).

### B. Automated Regression Suite (`node tests/run-tests.js`)
- **Result:** **24 PASSED, 0 FAILED (TOTAL: 24)** (`TEST_EXIT=0`).
  - **Tests 1–16 (Original Suite):** All **16 PASSED**.
  - **Test 17:** GST percentage override (`18%` → `5%`) survives bill save, DB reload, and `loadBillForEdit()` — **PASS**.
  - **Test 18:** Product Sales CSV export produces accurate headers and sold qty/revenue rows — **PASS**.
  - **Test 19:** IST midnight boundary (`2026-12-10T19:00:00.000Z` = `2026-12-11 00:30 IST`) resolves to `2026-12-11` across `DB.saveBill`, `DB.Bills.todayCount()`, `DashboardPage`, and `ReportsPage` — **PASS**.
  - **Test 20:** `DB.restoreData()` preserves deleted bills in canonical `DB.Bills.deleted()`, prevents `nextBillNo()` reuse, and allows `DB.restoreBill()` — **PASS**.
  - **Test 21:** IndexedDB recovery restores wiped `localStorage` data including `bills`, `products`, `customers`, `settings`, and `meta.billCounter` — **PASS**.
  - **Test 22:** Stale IndexedDB snapshot does NOT overwrite newer valid `localStorage` bills or settings — **PASS**.
  - **Test 23:** Unavailable, blocked, corrupted IndexedDB and mid-recovery `QuotaExceededError` fail safely without false success or data loss — **PASS**.
  - **Test 24:** Keyboard shortcuts (`F2`, `F6`, `Escape`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`, `ArrowDown`/`ArrowUp`/`Enter`, `Tab`/`Shift+Tab`) verified against real `KeyboardShortcuts.js`, `ProductSearch.js`, and `Billing.js` modules in the DOM-mocked VM harness — **PASS**.

### C. Keyboard Shortcut Verification Status
- **Verified Programmatically (`Test 24`):** `F2`, `F6`, `Escape`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`, `ArrowDown`/`ArrowUp`/`Enter`, and `Tab`/`Shift+Tab` all passed against the real JS modules in Node `vm`.
- **Live Browser Manual Check (Not Executed in Headless Terminal):** Physical browser keyboard focus/print dialog behavior in Windows Chrome/Edge has not been visually clicked through in this terminal-only environment and should be spot-checked by the operator opening `index.html`.

---

## 4. Unresolved Risks & Scope Notes

1. **Live Browser Spot-Check:** `Test 17–24` execute against an in-memory `MockStorage`, `MockIndexedDB`, and mock DOM in Node `vm`. Live browser behavior (`IndexedDB` persistence across Chrome/Edge restarts and real print preview) should be spot-checked in the desktop browser.
2. **Numeric `id` vs `PRD###` in `Products.adjustStock`:** Seeded `SampleProducts` retain numeric `id` (`1..35`) while `Billing.js` DOM `dataset.productId` stores stringified values (`'1'`). During Phase 3.2C/Phase 4 cloud migration, all product IDs normalize to UUIDs + `PRD###` codes; in local mode, newly added products already use `PRD###` strings.
3. **Phase 3.2B Not Started:** Per instructions, authentication, cloud adapters, and Realtime sync remain unimplemented until approved.
