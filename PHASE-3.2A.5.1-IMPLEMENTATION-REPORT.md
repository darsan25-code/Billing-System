# Phase 3.2A.5.1 Implementation Report
## Pipe Unit Consistency & Discount Navigation
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected & Modified

### Modified Files
- `src/database/products/products.js`
  - Updated seeded pipe sample products (`id: 13–16`) from `'Metre'` to `'Length'` while keeping existing selling rates untouched.
- `src/utils/product-importer.js`
  - Added `_isPipeProduct` and `_isMetreOrBlankUnit` helpers so imported Finolex and pipe catalogue rows (CPVC Pipes, PVC Pipes, UPVC Pipes, SWR Pipes, Agri Pipes, Electrical Pipes — excluding fittings such as elbows, tees, couplers, and valves) normalize `'Metre'`/`'Meter'`/`'Mtr'`/blank units to `'Length'` without modifying purchase or selling prices.
  - Added informational review flag `'Pipe unit set to Length (price kept per length)'`; non-pipe units (`Box`, `Piece`, `Metre`, `Kg`, `Sqft`, etc.) remain unchanged.
- `src/database/db.js`
  - Added `DB.Products.isPipeProduct`, `DB.Products._isMetreLikeOrBlankUnit`, `DB.Products.normalizeUnitForProduct`, and transactional `DB.Products.fixPipeUnitsToLength(options)`.
  - Applied pipe-unit normalization inside `Products.insert`, `Products.update`, and `Products.importBatch`, and ran `fixPipeUnitsToLength()` once safely during `DB.init()` when `meta.pipeLengthNormalized` is not yet set, without altering prices, non-pipe products, or historical `bills` / `bill_items`.
- `src/pages/Products/Products.js`
  - Added `'Length'`, `'Metre'`, and `'Sqft'` to `UNITS` so `'Length'` is directly selectable in Add/Edit Product.
  - Added `#btn-fix-pipe-units` ("📏 Fix Pipe Units") button and `_confirmFixPipeUnits()` preview/confirmation modal invoking `DB.Products.fixPipeUnitsToLength()`, syncing `ProductSearch` and refreshing catalogue stats.
- `src/pages/Billing/Billing.js`
  - Extracted shared `_wireExcelNumericCell(inputEl, tr, opts)` helper used cleanly by both Rate (`.rate-input`) and Discount (`.disc-input`) inputs.
  - Updated `.disc-input` to `type="text" inputmode="decimal" autocomplete="off"` with decimal percentage validation (`0–100` highlight, preserving `BillingCalculator.calcRow` behavior), `ArrowDown`/`ArrowUp` row navigation with destination select-all and first/last row boundary guards, and first-click select-all vs second-click caret positioning.
- `src/pages/Billing/Billing.css`
  - Extended native number spinner suppression (`::-webkit-inner-spin-button`, `::-webkit-outer-spin-button`, `-moz-appearance: textfield`, `appearance: textfield`) to `.col-disc input` and `.disc-input` alongside `.col-rate input` and `.rate-input`.
- `tests/run-tests.js`
  - Updated Test 51 row 2 synthetic product from pipe to non-pipe (`Finolex FR Copper Wire 2.5sqmm`) so Test 51 continues asserting non-pipe `'Metre'` unit preservation.
  - Added **Tests 82–87** (`runPhase32A51Tests`).

### Deliverable Created
- `PHASE-3.2A.5.1-IMPLEMENTATION-REPORT.md`

---

## 2. Verification Summary

All automated checks ran after the final edit:

- `node --check` (`src/database/products/products.js`, `src/utils/product-importer.js`, `src/database/db.js`, `src/pages/Products/Products.js`, `src/pages/Billing/Billing.js`, `tests/run-tests.js`): **PASSED** (`exit code 0`)
- `git diff --check`: **PASSED** (`exit code 0`)
- `node tests/run-tests.js`: **87 PASSED, 0 FAILED (TOTAL: 87)** (`exit code 0`)
  - **Tests 1–81:** Existing v1.0, Phase 3.2A, 3.2A.1, 3.2A.2, 3.2A.3, 3.2A.4, optional-fields import, and Phase 3.2A.5 tests all passed.
  - **Test 82:** CPVC, PVC, UPVC, SWR, Agri, and Electrical pipe imports normalize to `'Length'` without modifying rates or purchase prices, while non-pipe `Metre`, `Box`, `Piece`, `Kg`, and `Sqft` units remain unchanged.
  - **Test 83:** Pipe added to Billing displays `Length` and computes `Qty 2 × Rate ₹358 = ₹716` directly without per-metre conversion.
  - **Test 84:** Safe bulk pipe unit correction fixes existing `Metre` pipe products to `Length` cleanly while leaving prices, non-pipe `Metre` products, and historical bills (`bills` and `bill_items`) completely untouched.
  - **Test 85:** Discount input removes native spinners, accepts valid decimal percentages (`12.5%`), and recalculates item discount, GST, and grand total accurately.
  - **Test 86:** `ArrowDown` / `ArrowUp` navigates across Discount inputs with full selection of destination values and safe first/last row boundary behavior.
  - **Test 87:** First click on Discount selects entire value; second click preserves caret positioning; Rate navigation and existing keyboard shortcuts (`F2`, `F6`, `Escape`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`, `Tab`, `Shift+Tab`) remain intact.

### Manual Browser Note
- Automated checks ran in the Node VM/mock-DOM environment (`tests/run-tests.js`). Visual inspection in Chrome of the Products `#btn-fix-pipe-units` modal and live caret placement on Discount inputs is recommended before release.
