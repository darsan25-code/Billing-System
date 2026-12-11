# PHASE 3.2A.1 — GST TAX INVOICE PRINT LAYOUT ENHANCEMENT
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected and Changed

### Inspected (Read-Only Reference)
- `index.html` — verified CSS and Vanilla JS IIFE script load order (`helpers.js`, `InvoicePreview.js`, `Billing.js`, `Dashboard.js`).
- `src/utils/BillingCalculator.js` — verified exclusive-tax GST line & total calculations (`baseAmount`, `discountAmount`, `taxableAmount`, `gstAmount`, `rowTotal`).
- `src/database/db.js` — verified `DB.Settings.get()` defaults (`shopName`, `gstin`, `address`, `phone`, `footerText`, `logoUrl`) and `DB.saveBill` return shape.
- `src/pages/Dashboard/Dashboard.js` — verified `.btn-dash-print` opens `InvoicePreview.show(no)` and invokes `window.print()`.
- `src/utils/invoice-archiver.js` — confirmed archival utility references bill numbers only.
- Workspace PDF check (`Get-ChildItem -Recurse -Filter *.pdf`): confirmed no uploaded Swipe PDF binary file is present inside `D:\Projects\Billing System`, so layout enhancements follow the explicit Section 3 specification directly.

### Changed Files (Phase 3.2A.1)
1. **`src/components/InvoicePreview/InvoicePreview.js`** — refactored `_renderModal` into dedicated `_renderGstCopy`, `_renderRetailCopy`, `getCopyDesignations`, `_resolveGstRow`, and `_renderQrBlock`; removed duplicate `onclick="printInvoice()"` attribute on `#inv-btn-print` and cleaned up Escape `keydown` listener on modal close.
2. **`src/styles/main.css`** — added screen & `@media print` styling for `.inv-copy-page` (including `:last-child` `break-after: auto`), `.inv-header-right`, `.inv-copy-designation`, `.inv-gst-table` and `.inv-gst-col-*` columns, `.inv-copy-page-foot`, and `.inv-copy-count-pill`.
3. **`src/utils/helpers.js`** — updated `printInvoice()` popup `<style>` rules to mirror `@media print` for `.inv-copy-page` A4 page breaks, `:last-child` trailing-blank-page prevention, `.inv-gst-table` 10-column widths, `.inv-copy-designation` color printing, and `.inv-copy-count-pill` hiding.
4. **`src/pages/Billing/Billing.js`** — updated `_openInvoicePreview()` `tempBill` payload to include `paymentMode`, `totalItemDiscount`, and `totalTaxable` when previewing unsaved bills.
5. **`tests/run-tests.js`** — upgraded `makeNode` mock helpers (`cloneNode`, `outerHTML`, nested `innerHTML` reconstruction) and added automated Tests 25–32 (`runPhase32A1Tests`).
6. **`PHASE-3.2A.1-IMPLEMENTATION-REPORT.md`** — this deliverable report.

---

## 2. Design Changes

### GST Tax Invoice (`billType !== 'normal'`)
- **Header & Copy Label:** Preserves the SVMH logo/brand identity and reads shop name, address, phone, GSTIN, and optional `logoUrl` from `DB.Settings.get()` with existing defaults. Aligns `.inv-copy-designation` top-right above the `TAX INVOICE` badge (`.inv-header-right`), plus adds a compact copy footer (`Copy X of Y — <designation>`).
- **Customer & Invoice Meta:** Displays customer name, phone, optional `customerGstin`, and address on the left; Invoice No, Date, Payment Mode, and optional `IRN` on the right.
- **Swipe-Inspired 10-Column Table (`.inv-gst-table`):**
  1. `S.No.`
  2. `Item Description` (with optional item discount % sub-label when `discPct > 0`)
  3. `HSN`
  4. `Qty`
  5. `Unit`
  6. `Rate (₹)`
  7. `Taxable (₹)`
  8. `GST %`
  9. `Tax Amt (₹)`
  10. `Line Total (₹)`
- **Tax Breakup & Totals:** Displays `Subtotal` & `Item Discount` (when applicable), `Taxable Value`, intra-state `CGST (Output)` + `SGST (Output)` (or `IGST (Output)` when `bill.isIgst === true`), `Total GST Amount`, optional `Bill Discount` and `Round Off`, and `Grand Total`.
- **Footer & QR:** Keeps `Amount in Words`, `Terms & Conditions`, Customer Signature, the existing inline Google QR SVG block, and Authorized Signatory grouped inside `.inv-bottom-section` with `break-inside: avoid`.

### Retail Bill (`billType === 'normal'`)
- Unchanged single-copy layout (`.inv-copy-page--retail`), `RETAIL BILL` badge, original 6-column table (`#`, `ITEM DESCRIPTION`, `QTY`, `UNIT`, `RATE (₹)`, `TOTAL (₹)`), and original totals/terms with zero GST copy labels or GST fields added.

---

## 3. Copy-Generation Behaviour

- `InvoicePreview.getCopyDesignations(bill)`:
  - **Ordinary GST Tax Invoices (`bill.billType !== 'normal'` and not an e-invoice):** returns `['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER']` and renders three `.inv-copy-page--gst` nodes inside `#invoice-preview`.
  - **E-Invoice Exception (`bill.isEInvoice === true`, `bill.irn`, or `bill.ackNo` present):** returns a single `['ORIGINAL FOR RECIPIENT']` copy so the three-copy ordinary physical goods workflow is not blindly applied to IRN-covered e-invoices.
  - **Retail Bills (`bill.billType === 'normal'`):** returns `[null]` (1 copy, no copy designation rendered).
- All copies are rendered purely in memory from the single `bill` + `items` payload—no additional database records, invoice sequence numbers, stock deductions, customer balance changes, or bill total mutations occur.
- Removed the duplicate inline `onclick="printInvoice()"` attribute on `#inv-btn-print` while retaining `addEventListener('click', () => printInvoice())`, so clicking Print opens a single print job.

---

## 4. GST Note Behaviour

- Current `BillingCalculator.js` uses exclusive-tax calculation (`taxableAmount = baseAmount - discountAmount`, `gstAmount = taxableAmount * gstPct / 100`, `rowTotal = taxableAmount + gstAmount`).
- For exclusive-tax GST invoices (`bill.taxMode !== 'inclusive'`), `Terms & Conditions` always displays:
  > *"GST is charged extra at the applicable rates and is shown separately in this invoice."*
  (followed by configured `settings.footerText` or standard terms), with no hardcoded GST rates/amounts and without ever displaying `"GST Included"`.
- If a bill explicitly carries `bill.taxMode === 'inclusive'`, the Terms note switches to:
  > *"Prices are inclusive of applicable GST; tax breakup is shown separately in this invoice."*
- Retail Bills do not display the GST Terms note.

---

## 5. Automated Test Results

### Syntax Validation
Ran `node --check` on every modified JavaScript file (`src/components/InvoicePreview/InvoicePreview.js`, `src/utils/helpers.js`, `src/pages/Billing/Billing.js`, `tests/run-tests.js`):
- Result: `SYNTAX_EXIT=0` (all passed).

### Automated Suite (`node tests/run-tests.js`)
- **Total:** `32 PASSED, 0 FAILED (TOTAL: 32)` (exit code `0`).
- **Tests 1–16 (v1.0 regression):** All 16 passed.
- **Tests 17–24 (Phase 3.2A regression):** All 8 passed (including GST override, CSV export, IST midnight filter, deleted bill restore, IndexedDB recovery/freshness/failure handling, and keyboard shortcuts `F2`, `F6`, `Escape`, `Tab`/`Shift+Tab`, `Ctrl+P`, `Ctrl+S`, `Ctrl+N`).
- **Tests 25–32 (Phase 3.2A.1 new print-layout tests):**
  - `Test 25`: GST Tax Invoice produces 3 copy designations (`ORIGINAL FOR RECIPIENT`, `DUPLICATE FOR TRANSPORTER`, `TRIPLICATE FOR SUPPLIER`) and respects e-invoice (`isEInvoice` / `irn`) single-copy exception — **PASS**.
  - `Test 26`: All 3 copies share identical invoice number, date, customer, HSN, 10 GST columns, CGST/SGST (plus IGST when `isIgst=true`), words, signatures, and QR SVG — **PASS**.
  - `Test 27`: Copy generation & Print click fires 1 print job, creates 0 duplicate bills, and leaves stock, customer aggregates, and bill totals untouched — **PASS**.
  - `Test 28`: Exclusive GST note renders cleanly and never says `"GST Included"` (plus separate inclusive-mode guard) — **PASS**.
  - `Test 29`: Retail Bill remains single-copy with no GST copy labels, GST fields, or GST Terms note — **PASS**.
  - `Test 30`: Long 45-item GST invoice keeps all rows in every copy and preserves CSS table-header repeat + `break-inside: avoid` rules — **PASS**.
  - `Test 31`: `printInvoice()` and `@media print` CSS enforce A4 portrait `@page`, per-copy page breaks, `:last-child` `break-after: auto` (no trailing blank page), and hidden app UI — **PASS**.
  - `Test 32`: Unsaved GST bill preview (`_openInvoicePreview`) preserves `billType`, `paymentMode`, and `totalTaxable` — **PASS**.

---

## 6. Browser Manual Verification Still Required

Automated Node VM tests verify DOM output, math/state immutability, and print CSS declarations, not live browser rendering engines. Before rollout, manually test in **Google Chrome** and **Microsoft Edge**:
1. Open a saved **GST Tax Invoice** (both short ~3-item and long ~35-item bills) from **Billing → Print** and **Dashboard → Print** (`window.print()` path).
2. Confirm in Chrome & Edge Print Preview (`A4`, Portrait, Default margins):
   - Exactly 3 copy pages print for short GST bills (Page 1: `ORIGINAL FOR RECIPIENT`, Page 2: `DUPLICATE FOR TRANSPORTER`, Page 3: `TRIPLICATE FOR SUPPLIER`), with zero trailing blank page (Page 4 must not exist).
   - No horizontal clipping of the 10-column GST table (`Line Total` and numeric cells stay unclipped and single-line).
   - Long invoices repeat `<thead>`, never slice a row or `.inv-bottom-section` across a page break, and start the next copy cleanly on a new page.
   - Sidebar, navbar, toolbar buttons, and toasts remain hidden.
3. Open a saved **Retail Bill** (`Normal Bill`) and confirm Print Preview shows exactly 1 page with the unchanged retail layout.

---

## 7. Unresolved Legal / E-Invoice Applicability Assumptions

- **E-Invoice (Rule 48(4) CGST Rules) Applicability:** Under GST law, the three-copy rule (*Original for Recipient, Duplicate for Transporter, Triplicate for Supplier* under Rule 48(1)) applies to non-e-invoice ordinary goods invoices, whereas taxpayers/transactions mandated to generate an e-invoice (IRN + dynamic e-invoice QR from IRP) follow e-invoice procedures rather than relying on the manual triplicate stationery rule. Because the current local v1.x billing app does not integrate with an IRP and defaults bills without `irn`/`isEInvoice`, ordinary GST invoices print 3 copies unless `bill.isEInvoice === true` or `bill.irn` / `bill.ackNo` is present. Owner/tax-advisor confirmation is still required if the business crosses the e-invoice turnover threshold or issues service-only invoices (which use 2 copies under Rule 48(2)).
- **Place of Supply / IGST Detection:** Inter-state (`IGST`) rendering currently relies on `bill.isIgst === true`; local `DB.saveBill` currently assumes intra-state CGST + SGST (Tamil Nadu GSTIN `33...`). If inter-state billing is added in Phase 3.2B+, customer GSTIN / state-code comparison should set `isIgst`.
- **Swipe PDF Reference:** Because no uploaded Swipe PDF file existed inside the repository workspace, visual proportions were styled directly against the approved Section 3 requirements and existing SVMH palette; fine margin/font adjustments may be made after visual Chrome/Edge inspection.
