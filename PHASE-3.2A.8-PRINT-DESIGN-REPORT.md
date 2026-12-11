# PHASE 3.2A.8 — PROFESSIONAL GST INVOICE PRINT DESIGN & DYNAMIC MULTI-PAGE LAYOUT REPORT
## Sree Vel Murugan Hardware & Tiles – Billing System

**Date:** 2026-12-11  
**Scope:** Swipe-inspired A4 portrait GST Tax Invoice layout, percentage-based non-clipping 10-column table, dynamic multi-page copy pagination, and unified print stylesheet fixes (Vanilla JS/CSS/HTML only; no commits or pushes).

---

## 1. Root Causes

1. **Fixed-Pixel Table Widths Causing Horizontal Overflow / Last-Column Clipping:**
   - The 10-column GST table in `src/styles/main.css` and `src/utils/helpers.js` used rigid pixel widths (`24px`, `50px`, `34px`, `38px`, `58px`, `62px`, `36px`, `56px`, `68px`) alongside `white-space: nowrap !important`, risking overflow or clipping on `Tax Amt (₹)` and `Line Total (₹)` across different Windows DPI/printer margin profiles.
   - Flex children inside `.inv-header` (`.inv-shop-brand`), `.inv-meta-grid` (`.inv-meta-block`), `.inv-summary-wrap` (`.inv-words-box`), and `.inv-footer-sig` (`.sig-block`) lacked `min-width: 0` / balanced sizing, pushing badges or signatures toward page boundaries.
2. **Lack of Dynamic Copy Sheet Pagination for Multi-Page Invoices:**
   - Long GST invoices relied on browser auto-splitting of a single flow block (`<div class="inv-copy-page">`). Chrome could not repeat the full SVMH header, copy designation badge, customer/invoice identity block, or accurate `Page X of Y` metadata on continuation pages, and could leave `.inv-bottom-section` (totals + QR + signatures) orphaned alone on a trailing page.
3. **Screen vs Print Container Alignment:**
   - Ensuring `.inv-a4-sheet` cards match A4 proportions (`max-width: 794px`) cleanly on screen while collapsing outer modal flex wrappers to `display: block !important; overflow: visible !important; backdrop-filter: none !important;` in both `main.css` `@media print` and `printInvoice()` keeps Page 1..N aligned consistently across print preview and PDF output.

---

## 2. Design Changes

1. **Balanced A4 Header & Summary Alignment (`src/styles/main.css`, `src/utils/helpers.js`):**
   - Configured `@page { size: A4 portrait; margin: 10mm; }` (`190mm × 277mm` printable area).
   - Updated `.inv-header`, `.inv-shop-brand`, `.inv-header-right`, `.inv-meta-grid`, `.inv-words-box`, and `.inv-totals-box` with `min-width: 0`, `box-sizing: border-box`, and constrained right/totals widths so header badges, customer addresses, and totals stay strictly inside A4 margins.
   - Balanced `.inv-footer-sig` using `flex: 1 1 0%` on left/right signature blocks with centered `.inv-qr-block` (`56px × 56px` box, `48px × 48px` crisp SVG) so the QR code remains centered and clear of signatures and margins.
2. **100% Percentage-Locked 10-Column GST Table (`src/styles/main.css`, `src/utils/helpers.js`):**
   - Replaced fixed pixel column widths with exact percentages totaling **100%** inside `table-layout: fixed`:
     - `S.No.` (`4%`), `Item Description` (`26%`), `HSN` (`8%`), `Qty` (`5.5%`), `Unit` (`6.5%`), `Rate (₹)` (`9.5%`), `Taxable (₹)` (`10.5%`), `GST %` (`6%`), `Tax Amt (₹)` (`10.5%`), `Line Total (₹)` (`13.5%`).
   - Enabled compact wrapping on multi-word `<th>` headers (`white-space: normal; line-height: 1.15;`) and `tabular-nums` alignment on numeric `<td>` cells while wrapping long product descriptions cleanly (`word-break: break-word; overflow-wrap: anywhere;`).

---

## 3. Dynamic Multi-Page Pagination Implementation

Implemented `paginateGstRows(resolvedRows, bill)` inside `src/components/InvoicePreview/InvoicePreview.js`:

1. **Physical Height Budgeting (`mm` units):**
   - Targets a conservative `258mm` printable content budget per A4 page (leaving `19mm` safety margin inside `277mm` printable height).
   - Accounts for customer address line wrapping, item discount / bill discount / round-off summary rows, `Amount in Words` wrapping, and per-row line wrapping height (`_estimateGstRowMm`) plus optional discount sublines.
2. **Per-Copy Multi-Sheet Output (`.inv-a4-sheet` inside `.inv-copy-page--gst`):**
   - Short GST invoices (e.g. 1–10 items) render **1 sheet per copy** (**3 A4 pages total** across Original, Duplicate, and Triplicate).
   - Longer GST invoices (e.g. 20 or 50 items) split evenly across `P` identical A4 sheets **for each of the 3 copies** (`ORIGINAL FOR RECIPIENT` 1..P, `DUPLICATE FOR TRANSPORTER` 1..P, `TRIPLICATE FOR SUPPLIER` 1..P).
   - Every sheet repeats: SVMH logo/company header, Copy Designation badge (`.inv-copy-designation` on page 1, `.inv-copy-cont-badge` with identical border styling on continuation pages), `TAX INVOICE` badge, Customer Details, Invoice No / Date / Payment Mode / `Page X of Y`, and full 10-column `<thead>`.
   - Continuous `S.No.` numbering (`startSeq + idx`) runs seamlessly across continuation sheets.
   - Non-final sheets end with `.inv-continuation-note` (`Continued on Page X+1 of Y — <billNo>`).
   - **No isolated totals page guard:** If a page ends too full for `.inv-bottom-section`, trailing item rows (up to 3 rows) carry forward to the final sheet alongside Amount in Words, Terms & Conditions, Tax Breakup, Grand Total, QR Code, and Signatures.
   - Both `.inv-copy-page` and `.inv-a4-sheet` enforce `break-before: page` / `break-after: page` with `:last-child { break-after: auto !important; }` so copies/sheets separate cleanly without trailing blank pages.
3. **Retail Bill & E-Invoice Preservation:**
   - Retail Bills remain untouched single-copy `.inv-copy-page--retail` invoices.
   - E-invoices (`isEInvoice` / `irn`) print single copy (`ORIGINAL FOR RECIPIENT`) across `P` paginated A4 sheets while preserving `IRN`.

---

## 4. Files Modified

- `src/components/InvoicePreview/InvoicePreview.js`
- `src/styles/main.css`
- `src/utils/helpers.js`
- `tests/run-tests.js`

---

## 5. Automated Test Results

| Check | Result | Details |
|---|---|---|
| `node tests/run-tests.js` | **PASS** | **113 PASSED, 0 FAILED (TOTAL: 113)** — includes new **Tests 110–113** covering 20-product & 50-product GST multi-page copy pagination, long wrapping names, no isolated totals page, 100% percentage column math across screen/`@media print`/`printInvoice()`, multi-page E-invoice single copy, and untouched Retail Bill single copy (alongside Tests 104–109 & 25–33) |
| JS syntax (`node --check` on all `.js`/`.mjs` under `src/` & `tests/`) | **PASS** | `ALL JS/MJS SYNTAX OK` |
| `git diff --check` | **PASS** | Exit code `0`, no whitespace issues |

---

## 6. Actual Chrome Print-Preview Results

| Scenario | Status | Details |
|---|---|---|
| Live Chrome Print Preview (A4 Portrait, 100% Scale): 1, 10, 20, and 50-product GST invoices + Retail Bill + E-invoice + QR scan check | **NOT RUN** | Chrome DevTools MCP remote debugging is not active on `DevToolsActivePort` (`chrome://inspect/#remote-debugging`), and neither Playwright nor Puppeteer is installed in this environment. |

---

## 7. Remaining Limitations & Office PC Check

1. **Physical Browser Visual Verification Pending:** Because Chrome live print preview was **NOT RUN** here, open Chrome/Edge on the office computer (`A4`, `Portrait`, `Scale: Default (100%)`, and uncheck **Headers and footers**) and test:
   - A 1-product, 10-product, and 20+ product GST invoice (confirm 3 copies × `P` pages, no clipped columns, no split rows, scannable centered QR code, and accurate `Page X of Y` per copy).
   - One Retail Bill (1 page, `<billNo>_Retail-Bill.pdf`).
2. **Estimated Page-Break Budget:** Multi-page breaking calculates row heights deterministically using character wrapping estimates (`30` chars/line on `Item Description` + discount line + customer address/words estimate) rather than post-layout DOM measurement so it works cleanly in detached/popup documents across computers; unusually tall custom fonts or multi-line `\n` item descriptions with many newlines could still slightly vary row heights.
