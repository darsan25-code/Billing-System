# Phase 3.2A.6 Implementation Report
## Fix New Bill Navigation & Edit-State Reset
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Root Causes Identified

1. **`BillingPage.render()` retained closure edit state:** Re-rendering `BillingPage` reset `_lastSavedBill`, `_isGstBill`, `_rowCounter`, and `_itemCount`, but left `_editingBillId`, `_editingBillNo`, `_isSaving`, `_saveUnlockTimer`, and `_redirectTimer` in memory from a prior edit session.
2. **Stale `editingInvoiceId` across navigation:** Clicking Dashboard **New Bill** (`#qa-new-bill` / `#qa-empty-new-bill`) or Sidebar **Billing** did not clear `localStorage.editingInvoiceId`, causing `BillingPage.render()` to reopen the old `Edit Bill` screen instead of a blank invoice. Clicking Sidebar **Billing** while already on `#billing` also performed no reset.
3. **Incomplete reset in `_clearAll()`:** Previous clear logic did not reset `_isGstBill` to default (`false` / Normal Bill), did not reset `#payment-mode-select` (`Cash`), did not cancel pending post-save timers, had no unsaved-changes confirmation guard, and incremented `DB.nextBillNo()` even on repeated clicks of an already-empty New Bill.

---

## 2. Files Changed

### Modified Source Files
- `src/pages/Billing/Billing.js`
  - Implemented centralized `BillingPage.startNewBill(options)` delegating to `_clearAll(options)`, plus `BillingPage.hasUnsavedChanges()`.
  - Added dirty-state tracking via `_computeFormSignature()`, `_emptyBaselineSignature`, and `_baselineSignature` (updated on clean render, `loadBillForEdit`, and successful `_saveBill`).
  - Added `#billing-unsaved-modal` (`#btn-cancel-discard-bill`, `#btn-confirm-discard-bill`, Escape key & overlay close) when `startNewBill()` is triggered with unsaved edits.
  - Reset all edit/draft state completely: `_editingBillId`, `_editingBillNo`, `_lastSavedBill`, `_isSaving`, `_saveUnlockTimer`, `_redirectTimer`, `localStorage` (`editingInvoiceId`, `billing_draft`, `svmh_billing_draft`, `svmh_bill_draft`), header `<h1>` (`New Bill`), `.editing-badge` / `.saved-badge`, customer fields (`#customer-name`, `#customer-phone`, `#customer-address`, `#bill-reference`), bill rows, `_isGstBill` (`Normal Bill` default), `#payment-mode-select` (`Cash`), `#bill-discount-input` (`0`), totals, `#btn-manage-bill-no`, `#btn-view-invoice-*`, Save button text (`Save Bill`), `ProductSearch` focus/list sync, and safe `DB.nextBillNo()` allocation (preserving unused numbers on rapid duplicate clicks of a clean blank bill).
  - Added top header `#btn-new-bill-top` ("＋ New Bill") and wired `#btn-new-bill-top`, `#btn-clear-main`, and `Ctrl+N` to `startNewBill()`.
  - Updated `loadBillForEdit()` to isolate draft loading cleanly (`_isRestoringDraft = true`, silent item/toggle helpers) and capture `_baselineSignature`.
- `src/pages/Dashboard/Dashboard.js`
  - Cleared `localStorage.removeItem('editingInvoiceId')` on `#qa-new-bill` and `#qa-empty-new-bill`, calling `BillingPage.startNewBill()` if already on `#billing` before routing.
- `src/components/Sidebar/Sidebar.js`
  - Added click handling on `[data-page="billing"]` to clear stale `editingInvoiceId` when navigating to Billing and trigger `BillingPage.startNewBill()` directly when already on `#billing`.
- `src/components/InvoicePreview/InvoicePreview.js`
  - Handled `#inv-btn-edit-bill` cleanly even when previewed directly from `#billing` (calling `BillingPage.loadBillForEdit(no)` without relying solely on `hashchange`).
- `tests/run-tests.js`
  - Added **Tests 89–97** (`runPhase32A6Tests`) testing all New Bill, `Ctrl+N`, Dashboard/Sidebar routing, unsaved-changes Cancel/Confirm flows, edit isolation, and rapid-click idempotency.

### Report Created
- `PHASE-3.2A.6-IMPLEMENTATION-REPORT.md`

---

## 3. Verification Results

All automated checks ran cleanly after the final edit:

- `node --check` (`src/pages/Billing/Billing.js`, `src/pages/Dashboard/Dashboard.js`, `src/components/Sidebar/Sidebar.js`, `src/components/InvoicePreview/InvoicePreview.js`, `tests/run-tests.js`): **PASSED** (`exit code 0`)
- `git diff --check`: **PASSED** (`exit code 0`)
- `node tests/run-tests.js`: **97 PASSED, 0 FAILED (TOTAL: 97)** (`exit code 0`)
  - **Tests 1–88:** All existing regression, print, backup, importer, pipe unit, and Excel-style navigation tests passed.
  - **Test 89:** Edit Bill -> click `#btn-new-bill-top` clears edit state; Dashboard `#qa-new-bill` clears stale `editingInvoiceId` and opens New Bill.
  - **Test 90:** Edit Bill -> `Ctrl+N` resets edit state, bill type default (`Normal Bill`), payment mode (`Cash`), and focuses search input.
  - **Test 91:** New Bill from Edit mode empties customer fields, rows, discounts, and resets totals to zero.
  - **Test 92:** New Bill clears `Edit Bill` title, `.editing-badge`, and `#btn-manage-bill-no`.
  - **Test 93:** Saving a new bill after switching from edit mode creates a separate invoice without modifying the old bill.
  - **Test 94:** Cancelling `#billing-unsaved-modal` preserves unsaved edits and keeps edit mode active.
  - **Test 95:** Confirming discard in `#billing-unsaved-modal` opens a clean New Bill without altering the stored bill.
  - **Test 96:** Opening another existing bill after New Bill loads edit mode cleanly and updates only that target bill.
  - **Test 97:** Rapid repeated `#btn-new-bill-top` / `Ctrl+N` triggers and Sidebar Billing click do not create duplicate bills or waste invoice numbers.

### Manual Browser Verification Required
- Open the live application in Chrome/Edge (`index.html` or local server) and perform a visual smoke check: open an invoice from Dashboard **Edit**, modify a line, click **New Bill** / press `Ctrl+N` to inspect `#billing-unsaved-modal` styling and Cancel/Discard behavior, and click Sidebar **Billing** / Dashboard **New Bill** to confirm smooth navigation and focus placement.
