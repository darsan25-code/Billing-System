# Phase 3.2A.5 Implementation Report
## Bulk Product Deletion & Excel-Style Billing Rate Navigation
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected & Modified

### Modified Files
- `src/database/db.js`
  - Added archival/active filtering in `DB.Products.all(opts)`, `DB.Products.archived()`, `DB.Products.find(id, opts)`, `DB.Products.findByName(n)`, `DB.Products.search(query, max)`, and `DB.Products.count(opts)`.
  - Added `DB.Products._referencedIdSet()`, `DB.Products.isReferencedByBills(id)`, and transactional `DB.Products.removeBulk(ids)` (to which `DB.Products.remove(id)` delegates cleanly).
- `src/components/ProductSearch/ProductSearch.js`
  - Added `ProductSearch.setProducts(productsArray)` and support for live product source getters (`typeof _products === 'function'`), plus defensive `!p.isArchived && !p.isDeleted` filtering inside `_filter(query)`.
- `src/pages/Products/Products.js`
  - Added multi-select row state (`_selectedIds` Set), header Select All checkbox (`#prod-select-all`), per-row checkboxes (`.prod-row-checkbox`), selected counter (`#prod-selected-count`), `#btn-delete-selected` toolbar button, `_syncSelectionUI()`, `_confirmBulkDelete()`, and archival disclosure inside `_confirmDelete()` / `_confirmBulkDelete()`.
  - Syncs active catalogue with `ProductSearch` and refreshes counts, stock summaries, search results, and table immediately after product mutations.
- `src/pages/Products/Products.css`
  - Added styling for `.prod-bulk-actions`, `.prod-selected-count`, `.btn-delete-selected`, `.prod-row.prod-row-checked`, `.prod-chk-cell`, `.prod-row-checkbox`, and `#prod-select-all`.
- `src/pages/Billing/Billing.js`
  - Switched Billing Rate inputs (`.rate-input`) to `type="text" inputmode="decimal" autocomplete="off"`, added decimal input sanitization preserving caret position, added Excel-style `ArrowDown` / `ArrowUp` navigation across `#bill-table-body .rate-input` with boundary guards and full selection of destination values, and implemented first-click select-all (`mousedown`/`focus`/`mouseup`) vs subsequent-click normal caret positioning.
  - Updated `ProductSearch.init` calls in `Billing.js` to pass a live `() => DB.Products.all()` getter so archived or deleted products never appear in billing search.
- `src/pages/Billing/Billing.css`
  - Removed native browser number spinner arrows (`::-webkit-inner-spin-button`, `::-webkit-outer-spin-button`, `-moz-appearance: textfield`, `appearance: textfield`) on `.col-rate input` and `.rate-input`.
- `tests/run-tests.js`
  - Upgraded `createRichDomEnv` mock DOM elements (`focus()`, `blur()`, `select()`, `setSelectionRange()`) to support focus/selection tracking.
  - Added automated verification **Tests 74–81** (`runPhase32A5Tests`).

### Deliverable Documentation Created
- `PHASE-3.2A.5-IMPLEMENTATION-REPORT.md` (this report)

---

## 2. Implemented Behaviour

### Part A — Multi-Select Product Deletion
- **Table Checkboxes & Toolbar Controls:** Every product row renders a checkbox (`.prod-row-checkbox`), the table header renders a Select All toggle (`#prod-select-all` with indeterminate support for partial selection across filters), and the toolbar displays `#prod-selected-count` (`0 selected`) paired with `#btn-delete-selected`.
- **Single, Multiple & Filtered Selection:** Selected product IDs persist across search queries and automatically prune removed IDs via `_syncSelectionUI()`.
- **Confirmation Modal:** `_confirmBulkDelete(ids)` displays the selected count, previews selected items, distinguishes bill-referenced items from unreferenced items, and respects `#btn-cancel-delete` / backdrop dismissal without touching data.
- **Safe Archival & Historical Integrity:** `DB.Products.removeBulk(ids)` runs inside a snapshot transaction. Any product ID referenced in `bill_items` is archived (`isArchived: true`, `isDeleted: true`, `archivedAt`, `deletedAt`) with stock snapshot preserved and an `'archived'` audit entry added to `ProductHistory`. Unreferenced products are removed with a `'deleted'` audit record.
- **Immediate Refresh:** After confirmation, `#stat-total-products`, `#stat-total-stock`, `#stat-low-stock`, `#prod-count-pill`, `#prod-table-body`, `#prod-selected-count`, `DB.Products.search()`, and Billing `ProductSearch` reflect the updated active catalogue immediately.

### Part B — Excel-Style Billing Rate Navigation
- **Spinner Removal & Decimal Validation:** `.rate-input` uses `type="text" inputmode="decimal"` and `Billing.css` suppresses native spinner controls. Input sanitization allows numeric decimal entry while validating positive rates before saving.
- **Keyboard Arrow Navigation:** When a `.rate-input` is `document.activeElement`, `ArrowDown` moves focus to the next row's Rate field and `ArrowUp` moves to the previous row's Rate field, calling `e.preventDefault()`, selecting the entire destination rate value, leaving rate values unchanged, and staying safely at the first/last row boundaries without affecting `ProductSearch` arrow navigation or `Qty`/`Disc`/`GST` inputs.
- **Click-to-Edit & Live Recalculation:** First click onto an unfocused `.rate-input` selects the entire value (`mousedown` -> `focus` -> `mouseup`); clicking the already-focused `.rate-input` again allows normal cursor positioning for editing specific digits. Typing recalculates subtotal, GST, and grand total without stealing focus or disrupting selection.
- **Preserved Workflows:** `Tab`, `Shift+Tab`, `F2`, `F6`, `Escape`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`, and row `Delete` remain intact.

---

## 3. Verification Results

All automated checks ran after the final edit:

- `node --check` (`src/database/db.js`, `src/components/ProductSearch/ProductSearch.js`, `src/pages/Products/Products.js`, `src/pages/Billing/Billing.js`, `tests/run-tests.js`): **PASSED** (`exit code 0`)
- `git diff --check`: **PASSED** (`exit code 0`)
- `node tests/run-tests.js`: **81 PASSED, 0 FAILED (TOTAL: 81)** (`exit code 0`)
  - **Tests 1–73:** Existing v1.0, Phase 3.2A, 3.2A.1, 3.2A.2, 3.2A.3, and 3.2A.4 + optional-fields import suites all passed.
  - **Test 74:** Single and multiple product checkbox selection updates `#prod-selected-count` and `#btn-delete-selected`.
  - **Test 75:** Select All header checkbox selects/deselects all visible products and syncs counts.
  - **Test 76:** Bulk confirmation modal displays selected count and Cancel leaves DB and selection intact.
  - **Test 77:** Bulk deletion archives bill-referenced products (preserving bill items, stock snapshot, and `ProductHistory`), removes unreferenced products, and updates counts, stock summaries, and F2 `ProductSearch` results immediately.
  - **Test 78:** Billing Rate inputs remove native number spinner controls (`type="text"`, `inputmode="decimal"`, CSS rules).
  - **Test 79:** `ArrowDown` / `ArrowUp` navigates between Rate fields, selects destination rate, and stays safely at first/last row boundaries.
  - **Test 80:** First click selects full rate; second click preserves caret positioning; typing replacement updates live subtotal, GST, and grand total; `Shift+Tab` preserved.
  - **Test 81:** Existing billing keyboard shortcuts (`F2`, `F6`, `Escape`, `Ctrl+S`, `Ctrl+P`, `Ctrl+N`) and `ProductSearch` arrow navigation remain functional.

### Browser Verification Note
- Automated verification ran in the Node VM/mock-DOM test suite (`tests/run-tests.js`). Live Chromium visual inspection of the header/row checkboxes and physical mouse click/cursor selection in Chrome was not executed in this turn and is recommended as a quick visual sanity check before deployment.

---

## 4. Scope & Compliance Confirmation
- Preserved Vanilla JavaScript, HTML, and CSS architecture without React or new frameworks.
- Left all Supabase/cloud migrations and Phase 3.2B untouched.
- No Git commits or pushes performed.
