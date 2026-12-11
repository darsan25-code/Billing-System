# PHASE 3.2A.7 — PRE-OFFICE DEPLOYMENT QUALITY REPORT
## Sree Vel Murugan Hardware & Tiles – Billing System

**Date:** 2026-12-11
**Scope:** Local-mode pre-release quality audit, targeted defect fixes, regression tests, and Git/office deployment preparation (no Phase 3.2B cloud work, no commits, no pushes).

---

## 1. Complete Files Inspected

- **Entry & Shell:** `index.html`, `src/app.js`, `src/utils/router.js`, `.gitignore`
- **Styles:** `src/styles/main.css`, `src/pages/Billing/Billing.css`, `src/pages/Dashboard/Dashboard.css`, `src/pages/Products/Products.css`, `src/pages/Settings/Settings.css`
- **Database & Storage:** `src/database/db.js`, `src/database/database.js`, `src/database/diskStorage.js`, `src/database/products/products.js`, `src/database/bills/bills.js`, `src/database/customers/customers.js`
- **Components:** `src/components/InvoicePreview/InvoicePreview.js`, `src/components/ProductSearch/ProductSearch.js`, `src/components/Sidebar/Sidebar.js`, `src/components/Navbar/Navbar.js`, `src/components/BillTable/BillTable.js`
- **Pages:** `src/pages/Billing/Billing.js`, `src/pages/Dashboard/Dashboard.js`, `src/pages/Products/Products.js`, `src/pages/Customers/Customers.js`, `src/pages/Reports/Reports.js`, `src/pages/Settings/Settings.js`
- **Utilities:** `src/utils/BillingCalculator.js`, `src/utils/KeyboardShortcuts.js`, `src/utils/helpers.js`, `src/utils/safety-checks.js`, `src/utils/export-helper.js`, `src/utils/invoice-archiver.js`, `src/utils/storage-helper.js`, `src/utils/folder-setup.js`, `src/utils/product-importer.js`
- **Tests & Supabase (Read-Only):** `tests/run-tests.js`, `tests/security-acceptance.mjs`, `supabase/config.toml`, `supabase/migrations/202612100001..0005*.sql`, `supabase/tests/security_acceptance.sql`

---

## 2. Every Bug Discovered

| ID | File | Severity | Summary | Status |
|---|---|---|---|---|
| **BUG-01** | `src/pages/Reports/Reports.js` | High | Date range filters (`Today`, `Week`, and `Apply Filter`) wiped the selected range and active report tab back to `month` and `gst`. | **FIXED** |
| **BUG-02** | `src/pages/Reports/Reports.js` | Medium | Product Sales table/CSV showed `₹ 0` / `0` for `rate: null` and rendered `undefined` if `unit` was missing; GST and Payment Mode reports/CSVs silently omitted custom GST slabs (e.g. `3%`) and non-standard payment modes. | **FIXED** |
| **BUG-03** | `src/pages/Customers/Customers.js`, `src/components/InvoicePreview/InvoicePreview.js`, `src/utils/export-helper.js` | Medium | UTC `.createdAt.split('T')[0]` date fallback caused off-by-1-day dates between `00:00` and `05:30` IST when `bill.date` was absent. | **FIXED** |
| **BUG-04** | `src/pages/Settings/Settings.js` | Low | Label above `<select id="set-default-payment">` incorrectly read `Round Off Strategy` instead of `Default Payment Mode`. | **FIXED** |
| **BUG-05** | `src/pages/Billing/Billing.js` | Medium | New Bill defaulted payment mode to hardcoded `'Cash'` on initial load and after `New Bill` / `Ctrl+N`, ignoring `DB.Settings.get().defaultPaymentMode`. | **FIXED** |
| **BUG-06** | `src/pages/Dashboard/Dashboard.js` | Medium | Dashboard bill search inspected `(b.items || [])`, missing item names stored in `DB.BillItems` on normalized bill header records. | **FIXED** |

---

## 3. Root Cause of Each Bug

1. **BUG-01 (`Reports.js`):** `render(container)` unconditionally executed `_activeReportTab = 'gst'; _dateFilterRange = 'month';`, and both `.rpt-filter-btn` clicks and `#btn-apply-custom-dates` clicks invoked `render(container)`.
2. **BUG-02 (`Reports.js`):** `_renderProductReport()` and the Product CSV exporter evaluated `p.rate || 0` and interpolated `${p.unit}` directly without null/empty guards. `_renderGstReport()` and its CSV exporter only checked fixed keys `[0, 5, 12, 18, 28]`; `_renderPaymentModeReport()` and its CSV exporter iterated only a fixed 6-mode array.
3. **BUG-03 (`Customers.js`, `InvoicePreview.js`, `export-helper.js`):** Fallback expressions used `createdAt.split('T')[0]`, which extracts the UTC calendar date from ISO-8601 UTC timestamps rather than local (`Asia/Kolkata`) calendar date.
4. **BUG-04 (`Settings.js`):** Copy/label mismatch on the settings grid left `Round Off Strategy` above `#set-default-payment`.
5. **BUG-05 (`Billing.js`):** `_buildHTML()`, `render()`, and `_clearAll()` initialized `#payment-mode-select` to `'Cash'` rather than reading `DB.Settings.get().defaultPaymentMode`.
6. **BUG-06 (`Dashboard.js`):** `DB.Bills.all()` returns bill headers without an embedded `items` array (items are stored separately in `svmh_bill_items`), so `(b.items || [])` evaluated to `[]` during Dashboard text filtering.

---

## 4. Fixes Implemented

- **`src/pages/Reports/Reports.js`:**
  - Added `preserveState = false` parameter to `render(container, preserveState = false)` so date-filter and custom-apply re-renders keep `_activeReportTab` and `_dateFilterRange`.
  - Updated `_renderProductReport()` and Product CSV export to render `Not set` (UI) and `''` (CSV) when `p.rate` is null/empty, and omit `undefined` when `p.unit` is unset.
  - Updated `_renderGstReport()`, `_renderPaymentModeReport()`, and their CSV exports to include dynamic GST slabs sorted numerically and dynamic payment modes present in filtered bills.
- **`src/pages/Customers/Customers.js`, `src/components/InvoicePreview/InvoicePreview.js`, `src/utils/export-helper.js`:**
  - Replaced UTC `.split('T')[0]` fallbacks with local date formatting (`getFullYear()` / `getMonth()` / `getDate()`).
- **`src/pages/Settings/Settings.js`:**
  - Corrected `<label for="set-default-payment">Default Payment Mode</label>`.
- **`src/pages/Billing/Billing.js`:**
  - Added `_getDefaultPaymentMode()` reading `DB.Settings.get()?.defaultPaymentMode || 'Cash'` and applied it in `render()` and `_clearAll()`.
- **`src/pages/Dashboard/Dashboard.js`:**
  - Updated `_filterBills()` to fall back to `DB.BillItems.forBill(b.id)` when `b.items` is absent or empty.

---

## 5. Tests Added

Added Phase 3.2A.7 regression suite (`runPhase32A7Tests`) in `tests/run-tests.js`:

- **Test 98:** Reports date filters (`Today` / `Custom Apply`) preserve selected date range and active report tab (`product` / `payment`).
- **Test 99:** Reports render `Not set` / blank CSV rate for null product rate, omit `undefined` units, and include custom GST slab (`3%`) and non-standard payment modes (`UPI`) in UI & CSV.
- **Test 100:** `CustomersPage` and `InvoicePreview` use local IST calendar date fallback instead of UTC split when `bill.date` is omitted (`00:15` local time).
- **Test 101:** `SettingsPage` labels `Default Payment Mode` accurately and `BillingPage` respects configured `defaultPaymentMode` on initial render and after `New Bill` / `Ctrl+N`.
- **Test 102:** `DashboardPage` bill search finds bills by product names resolved via `DB.BillItems` while excluding non-matching bills.

---

## 6. Automated Test Results

| Check | Command | Result | Status |
|---|---|---|---|
| **Full Regression Suite** | `node tests/run-tests.js` | **102 PASSED, 0 FAILED (TOTAL: 102)** | **PASS** |
| **JavaScript Syntax Check** | `node --check` on all `.js`/`.mjs` under `src/` and `tests/` | `ALL JS/MJS SYNTAX OK` | **PASS** |
| **Git Whitespace Check** | `git diff --check` | Exit code `0`, no issues | **PASS** |

*Note:* Automated UI tests run inside Node `vm` with an in-memory `MockStorage` / DOM shim (`createRichDomEnv` / `MockIndexedDB`), not inside a live browser engine.

---

## 7. Supabase Security Test Results

| Check | Command | Result | Status |
|---|---|---|---|
| **Security Acceptance Suite** | `node tests/security-acceptance.mjs` | **35 PASSED, 0 FAILED (TOTAL: 35)** (`PRIV-01`, `AUTH-01..05`, `ROLE-01..05`, `RLS-01..03`, `CONC-01..07`, `OFFLINE-01..08`, `PAY-01`, `AUDIT-01..02`, `STOR-01..03`) | **PASS** |

*Note:* Direct Docker CLI access inside the sandbox hit `npipe:////./pipe/docker_engine` Access Denied, while the already-running local Supabase development endpoints configured in `.env.dev` were reachable and all 35 integration tests executed and passed against the local stack. No production project or live shop data was touched.

---

## 8. Browser Testing Results

A temporary local HTTP server (`http://127.0.0.1:4173`) was started and the browser verification subagent was invoked, then stopped after connection failure.

| Area | Status | Details |
|---|---|---|
| Initial load & Console check | **NOT RUN** | Chrome DevTools MCP failed with `ENOENT` on `DevToolsActivePort` (`chrome://inspect/#remote-debugging` not enabled/connected). |
| Dashboard (`#dashboard`) | **NOT RUN** | Same Chrome DevTools connection failure. |
| Billing (`#billing`) & Keyboard Shortcuts | **NOT RUN** | Same Chrome DevTools connection failure. |
| Products (`#products`) & Importer | **NOT RUN** | Same Chrome DevTools connection failure. |
| Customers (`#customers`) | **NOT RUN** | Same Chrome DevTools connection failure. |
| Reports (`#reports`) | **NOT RUN** | Same Chrome DevTools connection failure. |
| Settings (`#settings`) & File Picker | **NOT RUN** | Same Chrome DevTools connection failure. |
| Invoice Preview / Print Preview | **NOT RUN** | Previously verified manually in Phase 3.2A.1; not re-run in Chrome after Phase 3.2A.7 edits. |
| Viewport Resize / Overflow Check | **NOT RUN** | Same Chrome DevTools connection failure. |

---

## 9. Backup and Recovery Results

| Verification | Status | Evidence |
|---|---|---|
| ZIP archive creation, CRC-32 & SHA-256 verification | **PASS** (Simulated Env) | `Tests 13–14`, `43–52` in `node tests/run-tests.js` |
| Manual Backup Now (`runManualBackup`), double-click lock & daily 7:30 PM scheduler (`checkAutoBackup`) | **PASS** (Simulated Env) | `Tests 43–52` in `node tests/run-tests.js` |
| Corrupted ZIP / invalid JSON rejection, pre-restore snapshot & rollback on failure | **PASS** (Simulated Env) | `Tests 44–50` in `node tests/run-tests.js` |
| IndexedDB recovery, stale-snapshot protection & failed-sync safety | **PASS** (Simulated Env) | `Tests 21–24`, `47–48`, `52` in `node tests/run-tests.js` |
| Live Browser Download & File System Access API (`showDirectoryPicker`) | **NOT RUN** | Requires interactive Chrome/Edge testing on the target machine. |

---

## 10. Remaining Known Limitations

1. **Live Chrome/Edge UI Verification Pending:** Interactive browser verification (console check, print preview, File System Access API backup folder picker, keyboard shortcuts, and responsive overflow check) is **NOT RUN** after the final Phase 3.2A.7 edits due to Chrome remote debugging port unavailability.
2. **Local-Only Persistence (Pre-Phase 3.2B):** Data currently lives on a single browser profile (`localStorage` + `IndexedDB` + optional DiskStorage folder via File System Access API). `localStorage` typically caps around 5–10 MB per origin; users must run periodic backups or enable Chrome/Edge folder backup until Phase 3.2B cloud sync is integrated.
3. **Browser Auto-Backup Constraint:** Browser downloads / File System Access writes cannot run when Chrome/Edge is closed; missed 7:30 PM backups are caught up on next app launch and only marked successful when actual download or disk write succeeds.
4. **Scanned Image-Only PDFs:** Product importer requires text-based PDFs, CSV, or XLSX; scanned image PDFs have no OCR and are rejected with an explanatory message.
5. **Unused Placeholder Module:** `src/components/BillTable/BillTable.js` remains an unused stub (`index.html` does not load it; `Billing.js` manages the bill rows table directly).

---

## 11. Final Git Status

- **Staged changes:** None (`git diff --cached --name-only` is empty).
- **Secret exclusion check:** `git check-ignore -v .env.dev` confirmed `.gitignore:21:.env.dev`. Neither `.env.dev` nor `supabase/.temp/` nor `service_role` keys appear in `git status`.
- **Modified tracked files (22):**
  - `index.html`
  - `src/app.js`
  - `src/components/InvoicePreview/InvoicePreview.js`
  - `src/components/ProductSearch/ProductSearch.js`
  - `src/components/Sidebar/Sidebar.js`
  - `src/database/db.js`
  - `src/database/diskStorage.js`
  - `src/database/products/products.js`
  - `src/pages/Billing/Billing.css`
  - `src/pages/Billing/Billing.js`
  - `src/pages/Customers/Customers.js`
  - `src/pages/Dashboard/Dashboard.js`
  - `src/pages/Products/Products.css`
  - `src/pages/Products/Products.js`
  - `src/pages/Reports/Reports.js`
  - `src/pages/Settings/Settings.js`
  - `src/styles/main.css`
  - `src/utils/export-helper.js`
  - `src/utils/folder-setup.js`
  - `src/utils/helpers.js`
  - `src/utils/storage-helper.js`
  - `tests/run-tests.js`
- **Untracked files:**
  - `src/utils/product-importer.js` (application source)
  - `PHASE-3.1-INTEGRATION-AUDIT.md`
  - `PHASE-3.2A-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.1-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.2-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.3-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.4-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.5-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.5.1-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.5.2-IMPLEMENTATION-REPORT.md`
  - `PHASE-3.2A.6-IMPLEMENTATION-REPORT.md`
  - `PRE-OFFICE-DEPLOYMENT-QUALITY-REPORT.md`

---

## 12. Exact Files Ready for Commit

**Required application & test files:**
- `index.html`
- `src/app.js`
- `src/components/InvoicePreview/InvoicePreview.js`
- `src/components/ProductSearch/ProductSearch.js`
- `src/components/Sidebar/Sidebar.js`
- `src/database/db.js`
- `src/database/diskStorage.js`
- `src/database/products/products.js`
- `src/pages/Billing/Billing.css`
- `src/pages/Billing/Billing.js`
- `src/pages/Customers/Customers.js`
- `src/pages/Dashboard/Dashboard.js`
- `src/pages/Products/Products.css`
- `src/pages/Products/Products.js`
- `src/pages/Reports/Reports.js`
- `src/pages/Settings/Settings.js`
- `src/styles/main.css`
- `src/utils/export-helper.js`
- `src/utils/folder-setup.js`
- `src/utils/helpers.js`
- `src/utils/product-importer.js`
- `src/utils/storage-helper.js`
- `tests/run-tests.js`

**Documentation / phase reports (optional to include in release or docs commit):**
- `PHASE-3.1-INTEGRATION-AUDIT.md` through `PHASE-3.2A.6-IMPLEMENTATION-REPORT.md`, and `PRE-OFFICE-DEPLOYMENT-QUALITY-REPORT.md`

**Explicitly excluded:**
- `.env.dev` (ignored by `.gitignore`, local dev secrets only)
- `supabase/.temp/` and `supabase/.branches/` (ignored by `.gitignore`)

---

## 13. Office Computer Deployment Checklist

1. **Before Going Live on Office PC:**
   - Pull/copy the approved application files onto the office PC and serve via Chrome or Edge (`http://localhost:...` or local static server — do not use `file://` if File System Access API backup folder selection is desired).
   - Open Chrome/Edge DevTools (`F12`) and perform one smoke run through:
     - New Bill (`Ctrl+N`), `F2` product search, `F6` Quick Add (`Esc` close), Rate/Discount `ArrowUp`/`ArrowDown` navigation, saving a Retail Bill & GST Tax Invoice, and verifying Print Preview PDF filename (`SVMH-YYYYMM-XXXX_Tax-Invoice.pdf`) + 3 GST copies.
     - Dashboard search (`#dash-bill-search`), Reports date filters (`Today` / `Week`) & tab switching, Products bulk selection & CSV/XLSX import, and `Default Payment Mode` setting.
   - Verify DevTools Console shows **0 errors**.
2. **Initial Shop Configuration (Settings):**
   - Enter Shop Name, GSTIN, Address, Phone, Footer Terms, and `Default Payment Mode`.
   - Connect a dedicated local backup folder (e.g. `D:\SVMH-Backups`) via Settings → Folder Setup / File System Access API so daily 7:30 PM auto-backups write directly to disk.
   - Run **Backup Now** once immediately after initial catalogue import/setup and verify the downloaded `.zip` archive opens cleanly.
3. **Clear Any Test Invoices:**
   - Remove any smoke-test invoices before issuing official customer bills.
4. **Daily Shop Discipline:**
   - Keep `Auto Backup` enabled and verify backup status timestamps at end-of-day.
   - Copy weekly ZIP backups to a secondary drive / USB / Google Drive until Phase 3.2B cloud sync is enabled.
