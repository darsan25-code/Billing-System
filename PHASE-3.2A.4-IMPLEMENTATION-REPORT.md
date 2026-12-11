# PHASE 3.2A.4 — PRODUCT CATALOGUE IMPORT & BILL NUMBER MANAGEMENT
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected and Changed

### Inspected (Read-Only Reference)
- Project root dependencies (`Get-ChildItem -Force`) — confirmed pure dependency-free Vanilla JS browser architecture (no `package.json`, SheetJS, or PDF.js).
- `src/utils/BillingCalculator.js`, `src/components/ProductSearch/ProductSearch.js` — confirmed billing calculation and `F2` product search compatibility.

### Created / Modified Files
1. **`src/utils/product-importer.js`** *(New)* — pure Vanilla JS `ProductImporter` supporting `.xlsx` (PKZIP + SharedStrings + Worksheet XML), `.csv` (delimiter-aware RFC-4180), and text-based `.pdf` (`FlateDecode` / raw `BT...ET` text extraction), plus scanned/image-only PDF detection, strict Product Code vs HSN separation, decimal & unit preservation, and duplicate/PRD-code analysis.
2. **`index.html`** — loaded `src/utils/product-importer.js`.
3. **`src/database/db.js`** — added `Products._nextCode()`, updated `Products.insert()` to honor unique explicit product codes, added transactional `Products.importBatch()`, updated `Bills.findByNo()` and `nextBillNo()` to account for `billNumberHistory`, added `reference` support in `saveBill()`/`updateBill()`, added `updateBillReference()`, and added controlled `renumberBill()`.
4. **`src/pages/Products/Products.js`** — added **📥 Import Products** button and the editable pre-import review modal (`Add New` / `Update Existing` / `Skip`, `Update Stock?` opt-in, New/Updated/Skipped/Invalid counters, final confirmation).
5. **`src/pages/Settings/Settings.js`** — added **📥 Import Products** shortcut button navigating to Products and opening the import modal.
6. **`src/utils/helpers.js`** — added shared `openBillManagementModal(billOrId, onUpdated)` for editing optional Bill Name / Reference and performing controlled invoice renumbering with mandatory reason, GST compliance confirmation warning, and permanent history display.
7. **`src/components/InvoicePreview/InvoicePreview.js`** — added **🏷️ Ref / Bill No.** toolbar button for saved invoices and renders optional `bill.reference` in invoice metadata without replacing the official `billNo`.
8. **`src/pages/Billing/Billing.js`** — added optional **Bill Name / Reference** input (`#bill-reference`) to new/edit bills and drafts, plus **🏷️ Ref / No.** button next to saved/editing bill numbers.
9. **`src/pages/Dashboard/Dashboard.js`** — added **🏷️ Ref / No.** action button, displays `bill.reference` and prior invoice number tags, and updated search to match current `billNo`, old retired numbers in `billNumberHistory`, `bill.reference`, and customer fields.
10. **`src/pages/Customers/Customers.js`** — updated customer search to also match `bill.reference` and `billNumberHistory[].oldBillNo`.
11. **`src/pages/Reports/Reports.js`** — added `Reference` column alongside current official `billNo` in detailed sales CSV export.
12. **`tests/run-tests.js`** — exposed `DecompressionStream` & `Response` in mock DOM sandbox and added Tests 51–70 (`runPhase32A4Tests`).
13. **`PHASE-3.2A.4-IMPLEMENTATION-REPORT.md`** — this deliverable report.

---

## 2. Supported File Formats & Extraction Limitations

### Supported Formats (Pure Vanilla JS)
- **Excel (`.xlsx`):** Multi-entry PKZIP reader (Method `0` Stored and Method `8` Deflate-raw via `DecompressionStream`) + `xl/sharedStrings.xml` + `xl/workbook.xml` / `workbook.xml.rels` + worksheet `<row>/<c>` cell parsing with column letter (`r="C5"`) sparse-cell alignment. Legacy binary `.xls` (`0xD0 0xCF 0x11 0xE0`) is rejected with a clear message to save as `.xlsx` or `.csv`.
- **CSV (`.csv`):** Delimiter auto-detection (`,`, `;`, `\t`), UTF-8 BOM stripping, quoted commas, and escaped `""` quotes.
- **Text-Based PDF (`.pdf`):** Extracts `BT ... ET` `Tj`/`TJ` text operators across uncompressed and `/FlateDecode` streams, grouping tokens by coordinates into tabular rows.

### Extraction Limitations
- **Scanned / Image-Only PDFs:** Automatically detected when no selectable text streams are found (especially alongside `/Subtype /Image`). Import stops cleanly with an explicit limitation message and **never runs OCR guesses** or invents HSN/prices/GST rates.
- **Complex PDF Layouts & Font Encodings:** Multi-page PDFs using custom ToUnicode CID font-glyph mappings (non-ASCII/non-UTF-16BE custom glyph indices) or multi-line wrapped cell descriptions may require Excel/CSV export for clean tabular mapping.
- **Legacy `.xls` Binary Format:** Not parsed natively; users must re-save as `.xlsx` or `.csv`.

---

## 3. Product Mapping & Duplicate Detection Rules

- **Strict Field Separation:** `Product Code` aliases (`product code`, `item code`, `code`, `sku`, `prd code`, `part no`) map strictly to internal `id` (`productCode`). `HSN Code` aliases (`hsn`, `hsn code`, `hsn/sac`, `sac`) map strictly to `hsn`. Missing `hsn` stays `''` (`Missing HSN` warning) and missing `gst` stays `''` in review (`Missing GST %` warning)—neither is ever fabricated or copied from `productCode`.
- **Decimal & Unit Preservation:** Currency symbols (`₹`, `Rs.`, commas, `%`) are stripped while keeping decimal precision (e.g., `845.75`, `12.5`), and original unit names (`Box`, `Piece`, `Metre`, `Kg`, `Sqft`, etc.) are kept intact.
- **PRD Code Generation:** Rows without a supplier code receive previewed sequential `PRD###` codes that avoid collisions with both existing `DB.Products` IDs and explicit codes inside the batch; explicit unique codes (`SUP-101`, `PRD777`) are preserved without overwriting existing IDs.
- **Duplicate Detection & Stock Safety:**
  - Matches existing products by `productCode` (`id`, case-insensitive) and `name` (case-insensitive trimmed exact match), plus flags in-file duplicates.
  - Duplicates default to `Skip` until the user explicitly chooses `Update Existing`.
  - When updating an existing product, existing `stock` is preserved by default (`updateStock: false`) unless the user explicitly checks `Update Stock?`.
  - `DB.Products.importBatch()` pre-validates all approved rows and uses `_createSnapshot()` + `_rollback()` so any validation or storage failure leaves zero partial products.

---

## 4. Bill-Number Editing Safeguards & Reference Feature

- **Optional Bill Name / Reference (`bill.reference`):** Editable during bill creation/editing and in **🏷️ Ref / Bill No.** modal (e.g., `"DA21 - Bathroom Renovation"`). Used in Dashboard/Customer search and Reports CSV without replacing `bill.billNo` or modifying GST/totals.
- **Controlled Invoice Renumbering (`DB.renumberBill`):**
  - Displays the current official invoice number before editing.
  - Validates format (`3–40` chars, `[A-Za-z0-9\-_/]`) and rejects collisions across ALL active bills, Trash (`isDeleted: true`) bills, and retired numbers in `billNumberHistory`.
  - Requires a mandatory documented reason (min 3 characters) and, for GST Tax Invoices (`billType !== 'normal'`), requires explicit confirmation of the **GST Statutory Compliance Warning**.
  - Permanently appends `{ oldBillNo, newBillNo, changedAt, reason, billType, gstComplianceConfirmed }` to `bill.billNumberHistory` without duplicating bills or modifying financial totals, tax amounts, stock, or customer balances.
  - Updates `nextBillNo()` / `billCounter` to prevent future collisions or reuse of retired numbers, updates `DiskStorage` bill JSON filenames and `svmh_archived_invoices` references, and updates `InvoicePreview` / PDF filenames (`<newBillNo>_Tax-Invoice.pdf` / `<newBillNo>_Retail-Bill.pdf`).

---

## 5. Automated Test Results

- **`node --check`** (`db.js`, `product-importer.js`, `helpers.js`, `InvoicePreview.js`, `Products.js`, `Settings.js`, `Billing.js`, `Dashboard.js`, `Customers.js`, `Reports.js`, `run-tests.js`): `SYNTAX_EXIT=0`.
- **`git diff --check`**: Exited `0` with zero whitespace/conflict issues.
- **`node tests/run-tests.js`**: **`70 PASSED, 0 FAILED (TOTAL: 70)`** (exit `0`):
  - Tests 1–16 (v1.0 regression): 16 passed.
  - Tests 17–24 (Phase 3.2A): 8 passed.
  - Tests 25–32 (Phase 3.2A.1): 8 passed.
  - Tests 33–36 (Phase 3.2A.2): 4 passed.
  - Tests 37–50 (Phase 3.2A.3): 14 passed.
  - Tests 51–70 (Phase 3.2A.4): 20 passed (covering `.xlsx` sharedStrings/sparse cells/decimals, `.csv` quoted commas/units/decimals, text-based PDF extraction & scanned PDF rejection, missing HSN/GST warnings, Product Code vs HSN separation, duplicate detection, `PRD` code generation, review-before-import modal, stock preservation on update, batch rollback, `F2` billing compatibility, reference renaming, controlled GST renumbering confirmation & reason, duplicate/historical collision rejection, history preservation, zero bill/stock/balance mutation, updated PDF filename, search across old/new/reference/customer, and unchanged Retail/GST flows).

---

## 6. Browser Verification Still Required & Unresolved Issues

- **Live Chrome/Edge Manual Verification:** Because Chrome DevTools MCP could not connect without `DevToolsActivePort`, manually test in **Chrome / Edge**:
  1. **Products → 📥 Import Products** (and **Settings → 📥 Import Products**): upload real supplier `.xlsx`, `.csv`, text `.pdf`, and a scanned `.pdf`, edit rows in the review table, verify duplicate skipping / stock preservation, and confirm `F2` search in Billing finds newly imported items.
  2. **Dashboard / Billing / Invoice Preview → 🏷️ Ref / Bill No.**: add a Bill Name/Reference, test controlled renumbering on both a Retail Bill and a GST Tax Invoice, confirm the PDF filename in Chrome `Save as PDF` reflects the updated `billNo`, and test searching by old number, new number, and reference.
- **Unresolved / Known Scope Notes:**
  - Text-based PDFs relying on custom glyph-remapped ToUnicode font tables without standard ASCII/UTF-16BE character codes inside `Tj`/`TJ` operators may extract garbled text or trigger the scanned-PDF rejection; users should export those supplier PDFs to `.xlsx`/`.csv`.
  - No Git changes were committed or pushed, and Phase 3.2B has not started.
