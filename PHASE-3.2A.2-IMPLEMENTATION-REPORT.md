# PHASE 3.2A.2 — AUTOMATIC PDF FILENAME
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected and Changed

### Inspected (Read-Only Reference)
- `src/components/InvoicePreview/InvoicePreview.js` — print/PDF preview modal and toolbar handlers (`#inv-btn-print`, `#inv-btn-pdf`).
- `src/utils/helpers.js` — `printInvoice()` popup creation and `window.print()` fallback.
- `src/pages/Dashboard/Dashboard.js` — `.btn-dash-print` direct `window.print()` print trigger.
- `src/pages/Billing/Billing.js` — `#btn-save-top`, `#btn-print-top`, `#btn-print-main` print flow (`_openInvoicePreview` + `printInvoice()`).
- `src/pages/Customers/Customers.js` — customer history invoice preview invocation.

### Changed Files (Phase 3.2A.2)
1. **`src/components/InvoicePreview/InvoicePreview.js`**
   - Added `sanitizeFilenamePart(raw)`, `getSuggestedPdfTitle(bill)`, and `getPdfFilename(bill)` helpers.
   - Emits `data-bill-no`, `data-bill-type`, `data-pdf-title`, and `data-pdf-filename` attributes on `#invoice-preview`.
   - Registers `beforeprint` and `afterprint` listeners on `window` while the preview modal is open so direct browser printing (`Ctrl+P`) temporarily applies `document.title = pdfTitle` and restores the original `document.title` when printing ends or the modal closes.
2. **`src/utils/helpers.js`**
   - Added `_sanitizePdfTitle(raw)`, `_escapeHtmlTitle(str)`, `getInvoicePrintTitle(targetEl)`, and `printCurrentWindowWithTitle(titleStr)`.
   - Updated `printInvoice()` to inject the dynamic sanitized `<title>` (`<invoiceNo>_Tax-Invoice` or `<invoiceNo>_Retail-Bill`) into the popup HTML and set `printWindow.document.title` before triggering `printWindow.print()`.
   - Updated the popup-blocked fallback to call `printCurrentWindowWithTitle(pdfTitle)` instead of raw `window.print()`.
3. **`src/pages/Dashboard/Dashboard.js`**
   - Updated `.btn-dash-print` handler to invoke `printCurrentWindowWithTitle(pdfTitle)` so printing from Dashboard sets `document.title` synchronously before `window.print()` and restores it via `afterprint`.
4. **`tests/run-tests.js`**
   - Added `title` property on `mockDoc` and added Tests 33–36 (`runPhase32A2Tests`).
5. **`PHASE-3.2A.2-IMPLEMENTATION-REPORT.md`** — this report.

---

## 2. Suggested Filename Format & Sanitization

- **GST Tax Invoice (`billType !== 'normal'`):** `<sanitizedInvoiceNo>_Tax-Invoice.pdf`
  - Example: `SVMH-202612-0002` → document title `SVMH-202612-0002_Tax-Invoice` → suggested PDF filename `SVMH-202612-0002_Tax-Invoice.pdf`.
- **Retail Bill (`billType === 'normal'`):** `<sanitizedInvoiceNo>_Retail-Bill.pdf`
  - Example: `SVMH-202612-0001` → document title `SVMH-202612-0001_Retail-Bill` → suggested PDF filename `SVMH-202612-0001_Retail-Bill.pdf`.
- **Windows Filename Sanitization:**
  - Removes invalid Windows characters `[<>:"/\\|?*\x00-\x1f]`, trims whitespace, replaces internal whitespace runs with `-`, trims leading/trailing `.` and `-`, and falls back to `Invoice` if empty.
  - Saved `billNo` / `invoiceNo` in database storage and on the printed invoice remain completely unchanged.

---

## 3. Print / PDF Behaviour & Limitations

- **Popup print path (`printInvoice()` via Billing & InvoicePreview Print/Download PDF):** Writes `<title>{pdfTitle}</title>` and sets `printWindow.document.title = pdfTitle` before calling `printWindow.print()`. All 3 GST copies (`.inv-copy-page--gst`) remain inside the single print popup document (3 A4 pages in one PDF); Retail Bills contain 1 `.inv-copy-page--retail` copy (1-page PDF).
- **Direct `window.print()` path (Dashboard `.btn-dash-print`, popup-blocked fallback, or `Ctrl+P` while modal is open):** Sets `document.title = pdfTitle` prior to `window.print()` and restores the original `document.title` on `afterprint` (and upon modal close).
- **OS Save Dialog Boundary:** Web applications cannot programmatically read, override, or auto-confirm the native Windows Save File dialog. Chrome/Edge normally use the active print document `<title>` (with `.pdf` appended) as the initial suggested filename in the Save as PDF flow, though users can still rename or choose another folder in the OS dialog.

---

## 4. Verification Results

### Executed Checks — PASS
- **Syntax checks (`node --check`):** Passed (`SYNTAX_EXIT=0`) on `src/components/InvoicePreview/InvoicePreview.js`, `src/utils/helpers.js`, `src/pages/Dashboard/Dashboard.js`, and `tests/run-tests.js`.
- **`git diff --check`:** Exited `0` with no output (zero whitespace or conflict issues).
- **`node tests/run-tests.js`:** Exited `0` — **`36 PASSED, 0 FAILED (TOTAL: 36)`**:
  - Tests 1–16 (v1.0 regression): 16 passed.
  - Tests 17–24 (Phase 3.2A): 8 passed.
  - Tests 25–32 (Phase 3.2A.1): 8 passed.
  - Tests 33–36 (Phase 3.2A.2):
    - `Test 33`: GST dynamic filename `SVMH-202612-0002_Tax-Invoice.pdf`, popup `<title>`, and all 3 GST copies in one print document — **PASS**.
    - `Test 34`: Retail dynamic filename `SVMH-202612-0001_Retail-Bill.pdf`, popup `<title>`, and single Retail copy — **PASS**.
    - `Test 35`: Invalid Windows chars (`<>:"/\|?*`), whitespace, dot-only fallback sanitized without mutating DB `billNo` — **PASS**.
    - `Test 36`: `window.print()` fallback, `beforeprint`/`afterprint` title restoration, and Dashboard `.btn-dash-print` path — **PASS**.

### Live Chrome Verification — BLOCKED / NOT RUN
- Actual Chrome "Save as PDF" dialog filename suggestion remains **NOT VERIFIED in live Chrome** because Chrome DevTools MCP could not connect without an active Chrome remote debugging session (`DevToolsActivePort` ENOENT observed earlier). Manual verification in Chrome (`Save as PDF` from both **InvoicePreview Download PDF** and **Dashboard Print**) is still required once Chrome is open.
