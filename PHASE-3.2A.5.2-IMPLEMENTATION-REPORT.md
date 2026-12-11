# Phase 3.2A.5.2 Implementation Report
## Correct All Pipe Units to `Metre`
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected & Modified

### Modified Files
- `src/database/products/products.js`
  - Updated seeded pipe items (`PVC Pipe 1/2 inch`, `PVC Pipe 1 inch`, `CPVC Pipe 3/4 inch`, `GI Pipe 1 inch`) from `'Length'` to `'Metre'` while preserving existing rates.
- `src/utils/product-importer.js`
  - Reversed `Length` normalization: `_isPipeUnitNeedingMetre` converts `'Length'`, `'Meter'`, `'Meters'`, `'Mtr'`, `'Mtrs'`, `'M'`, or blank units on pipe products (`PVC`, `CPVC`, `UPVC`, `SWR`, `Agri`, `Electrical`, `GI` pipes) to `'Metre'` without multiplying or dividing prices.
  - Expanded fitting exclusions (`coupler`, `elbow`, `tee`, `t-joint`, `valve`, `reducer`, `bend`, `socket`, `end cap`, `clamp`, `clip`, `union`, `nipple`, `bushing`, `adaptor`, `connector`, `mta`, `fta`, etc.) so fittings preserve `'Piece'` or their existing unit.
- `src/database/db.js`
  - Removed `fixPipeUnitsToLength` and reversed automatic `Length` normalization.
  - Updated `DB.Products.normalizeUnitForProduct` so newly inserted, edited, or imported pipe products default/normalize to `'Metre'`.
  - Replaced migration helper with idempotent `DB.Products.fixPipeUnitsToMetre(options)` running inside a snapshot transaction: converts existing persisted pipe products stored with `'Length'` (or `'Meter'`/`'Mtr'`/blank) to `'Metre'` while keeping selling/purchase prices, stock, HSN, GST, product codes, fittings, and historical `bills` / `bill_items` unchanged, and synchronizes `localStorage`, `DiskStorage`, and `IndexedDB`.
  - Updated `Meta` flags on initialization and reset (`pipeMetreNormalized: true`, `pipeLengthMigrationDisabled: true`, `pipeLengthNormalized: true`) so the previous `Length` migration is permanently blocked from running again.
- `src/pages/Products/Products.js`
  - Placed `'Metre'` first in `UNITS` (replacing `'Length'`).
  - Updated `#btn-fix-pipe-units` ("📏 Fix Pipe Units") preview and confirmation modal to convert pipes with `'Length'` or non-`Metre` units back to `'Metre'`.
- `tests/run-tests.js`
  - Updated **Tests 82–84** to verify `'Metre'` normalization for all 7 pipe families (`PVC`, `CPVC`, `UPVC`, `SWR`, `Agri`, `Electrical`, `GI` pipes), preservation of pipe fittings (`Coupler`, `Elbow`, `Tee`, `Valve`, `Reducer`, `Bend`) and non-pipe units (`Box`, `Kg`, `Sqft`), unchanged prices/stock/HSN/GST/codes, `Length -> Metre` idempotent startup migration, IndexedDB synchronization, `Meta` block flags (`pipeLengthMigrationDisabled`), and untouched historical bills.
  - Added **Test 88** verifying the Products UI `#btn-fix-pipe-units` manual modal converts `Length` pipes to `Metre` while preserving fittings.

### Deliverable Created
- `PHASE-3.2A.5.2-IMPLEMENTATION-REPORT.md`

---

## 2. Verification Results

All automated checks ran cleanly after the final edit:

- `node --check` (`src/database/products/products.js`, `src/utils/product-importer.js`, `src/database/db.js`, `src/pages/Products/Products.js`, `src/pages/Billing/Billing.js`, `tests/run-tests.js`): **PASSED** (`exit code 0`)
- `git diff --check`: **PASSED** (`exit code 0`)
- `node tests/run-tests.js`: **88 PASSED, 0 FAILED (TOTAL: 88)** (`exit code 0`)
  - **Tests 1–81 & 85–87:** All existing v1.0 through Phase 3.2A.5 regression tests and Excel-style Rate & Discount navigation tests passed.
  - **Tests 82–84 & 88:** Verified pipe imports/creation default to `'Metre'`, fittings stay `'Piece'`, persisted `'Length'` pipes migrate idempotently back to `'Metre'` across `localStorage` and `IndexedDB`, `Meta` blocks the obsolete `Length` migration (`pipeLengthMigrationDisabled: true`, `pipeLengthNormalized: true`, `pipeMetreNormalized: true`), prices/stock/HSN/GST/codes remain unchanged, and historical bills/items are untouched.
