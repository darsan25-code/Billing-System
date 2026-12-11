# GST INVOICE PRINT ALIGNMENT FIX REPORT
## Sree Vel Murugan Hardware & Tiles – Billing System

**Date:** 2026-12-11  
**Scope:** Cross-browser A4 portrait GST Tax Invoice multi-copy page break, QR alignment, and print preview alignment fixes (Vanilla JS/CSS/HTML only; no commits or pushes).

---

## 1. Root Cause Analysis

Inspecting the uploaded Chrome Print Preview screenshots alongside `src/styles/main.css`, `src/utils/helpers.js`, `src/components/InvoicePreview/InvoicePreview.js`, and `src/pages/Dashboard/Dashboard.js` identified four interacting root causes:

1. **Modal Flex & `overflow: hidden` Ancestors Breaking Page Breaks:**
   - In `src/styles/main.css`, `#invoice-modal-overlay` uses `display: flex; flex-direction: column; backdrop-filter: blur(4px);` and `.invoice-modal-container` uses `display: flex; flex-direction: column; overflow: hidden;` for screen display.
   - Inside `@media print` (and inside `printInvoice()` inline styles in `src/utils/helpers.js`), neither container reset `display: block !important; overflow: visible !important; backdrop-filter: none !important;`.
   - In Chromium/Blink print layout, `break-after: page` / `page-break-after: always` inside a `display: flex` + `overflow: hidden` ancestor failed to isolate each `.inv-copy-page` onto its own physical A4 page, causing `ORIGINAL FOR RECIPIENT` and `DUPLICATE FOR TRANSPORTER` to render sequentially on Page 1 and splitting `DUPLICATE FOR TRANSPORTER` across Pages 1 and 2.
2. **QR Code SVG Cropping & Flex/Backdrop Compositing Across Pages:**
   - `_renderQrBlock()` in `InvoicePreview.js` emitted an inline `<svg viewBox="0 0 33 33">` without explicit pixel `width` and `height` attributes inside `.inv-qr-code { display: flex; }`, combined with `backdrop-filter: blur(4px)` left active on `#invoice-modal-overlay` in print mode.
   - In Page 2 (`Duplicate` and `Triplicate`), Chromium's print compositor clipped/mis-composited the SVG inside `.inv-qr-code`, leaving only the bottom edge visible.
3. **Dashboard Print Route Using Main Window Instead of `printInvoice()`:**
   - `Dashboard.js` `.btn-dash-print` called `printCurrentWindowWithTitle()` on the main window (`http://127.0.0.1:5501/#dashboard`), exposing the `#dashboard` route URL in Chrome's print header whenever Chrome's "Headers and footers" option was enabled and bypassing the clean `printInvoice()` isolated document used by `Billing.js` and `InvoicePreview.js`.
4. **Popup Relative Stylesheet Timing (`printInvoice()`):**
   - `helpers.js` `printInvoice()` copied relative `<link rel="stylesheet">` tags into an `about:blank` window without `<base href>` or a `load` listener before invoking `window.print()`, risking unstyled print layouts on slower machines.

---

## 2. Files Modified

- `src/styles/main.css`
- `src/utils/helpers.js`
- `src/components/InvoicePreview/InvoicePreview.js`
- `src/pages/Dashboard/Dashboard.js`
- `tests/run-tests.js`

---

## 3. Exact Fixes Implemented

1. **Force Clean Block Flow & A4 Copy Page Breaks (`src/styles/main.css` `@media print` & `src/utils/helpers.js` `printInvoice()`):**
   - Set `@page { size: A4 portrait; margin: 10mm; }`.
   - Reset `html, body`, `#invoice-modal-overlay`, `.invoice-modal-container`, `#invoice-preview`, `.invoice-document`, `.invoice-document.inv-doc-multi`, and `.inv-copy-page` to `display: block !important; position: static !important; width: 100% !important; height: auto !important; overflow: visible !important; backdrop-filter: none !important;`.
   - Enforced per-copy page breaks in both directions while preventing a trailing blank page:
     - `.inv-copy-page`: `page-break-after: always !important; break-after: page !important;`
     - `.inv-copy-page + .inv-copy-page`: `page-break-before: always !important; break-before: page !important;`
     - `.inv-copy-page:last-child`: `page-break-after: auto !important; break-after: auto !important;`
   - Tightened A4 print typography (`8.5pt` base, `7.8pt` GST table, compact divider/summary/signature margins, `break-inside: avoid` on `.inv-header`, `.inv-meta-grid`, `.inv-items-table tr`, `.inv-bottom-section`, `.inv-summary-wrap`, `.inv-footer-sig`, `.inv-qr-block`, `.inv-copy-page-foot`) so standard 1–10 item copies fit cleanly on one A4 page each with consistent vertical alignment while preserving multi-page wrapping (`overflow-wrap: anywhere`) for long descriptions and very large item counts.
2. **QR Code Alignment & Vector Rendering (`src/components/InvoicePreview/InvoicePreview.js`, `src/styles/main.css`, `src/utils/helpers.js`):**
   - Preserved the exact QR SVG vector paths while adding explicit `width="48" height="48"` and `style="display:block;width:48px;height:48px;margin:0 auto"`.
   - Switched `.inv-qr-code` to `display: block` (`58px × 58px` screen, `56px × 56px` print with `3px` padding and `overflow: visible !important` in print) and centered `.inv-qr-block` inside `.inv-footer-sig`.
3. **Popup Print Reliability & Dashboard Consistency (`src/utils/helpers.js`, `src/pages/Dashboard/Dashboard.js`):**
   - Added `<base href="...">` resolution and `load` listener (with `550ms` fallback) in `printInvoice()` so external CSS finishes loading before `print()` runs.
   - Updated Dashboard `.btn-dash-print` to call `printInvoice()` (with `printCurrentWindowWithTitle` fallback), matching `Billing.js` and `InvoicePreview.js`.
4. **Browser Print Headers/Footers User Guidance (`src/components/InvoicePreview/InvoicePreview.js`):**
   - Preserved dynamic PDF filename titles (`<billNo>_Tax-Invoice` / `<billNo>_Retail-Bill`).
   - Added a non-printing screen hint banner (`.inv-print-hint.print-hide`) instructing operators to use A4 Portrait at 100% scale and uncheck Chrome's **Headers and footers** option in the print dialog (browser native headers/footers cannot be disabled via CSS when `@page` margins are non-zero).

---

## 4. Automated Test Results

| Check | Result | Details |
|---|---|---|
| `node tests/run-tests.js` | **PASS** | **109 PASSED, 0 FAILED (TOTAL: 109)** — includes new **Tests 104–109** covering 1-product GST 3-copy output, 10-product mixed HSN/GST/long-description GST copies, Retail 1-copy bill + PDF filename, E-invoice single copy + IRN preservation, `@media print` & `printInvoice()` CSS block/QR/break rules, and Dashboard Print delegation |
| JS syntax check (`node --check` on all `.js`/`.mjs` under `src/` & `tests/`) | **PASS** | `ALL JS/MJS SYNTAX OK` |
| `git diff --check` | **PASS** | Exit code `0`, no whitespace issues |

---

## 5. Browser Print-Preview Verification Results

| Scenario | Status | Details |
|---|---|---|
| Live Chrome Print Preview (A4 Portrait, 100% scale): 1-item & 10-item GST Tax Invoices (3 copies, 3 pages), QR scanning, long descriptions, mixed GST slabs | **NOT RUN** | Chrome DevTools MCP remote debugging is not active on `DevToolsActivePort` and neither Playwright nor Puppeteer is installed in this environment. |
| Live Chrome Print Preview: Retail Bill (1 copy, `Retail-Bill.pdf` filename) & E-invoice (1 copy) | **NOT RUN** | Same reason as above. |

---

## 6. Remaining Manual Steps (Office PC Verification)

Before printing customer invoices on the office PC:
1. Open Chrome/Edge (`http://127.0.0.1:...`) and preview a saved GST Tax Invoice (both 1-item and 10-item with long descriptions):
   - Confirm Print Preview shows **3 pages total**: Page 1 = `ORIGINAL FOR RECIPIENT`, Page 2 = `DUPLICATE FOR TRANSPORTER`, Page 3 = `TRIPLICATE FOR SUPPLIER`.
   - Confirm no copy splits onto a second page and no copy leaves a blank trailing page.
   - Confirm the QR code renders completely and scans on all 3 pages.
2. In the Chrome Print dialog, click **More settings**:
   - **Paper size:** `A4`
   - **Margins:** `Default`
   - **Scale:** `Default` (100%)
   - **Options:** Uncheck **Headers and footers** (Chrome remembers this choice per browser profile so `001_Tax-Invoice`, `#dashboard` URL, date, and page numbers do not print on official invoices).
3. Test one **Retail Bill** (verify single page + `<billNo>_Retail-Bill.pdf`) and one **E-invoice** if applicable.
