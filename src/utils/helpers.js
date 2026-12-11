/**
 * helpers.js – General utility / helper functions (placeholder)
 *
 * Will contain shared utilities: date formatting, currency formatting,
 * number rounding, ID generation, etc.
 * Not implemented yet.
 */

const Helpers = (() => {
  // TODO: Add helper functions here

  return {};
})();

function showToast(msg, type = 'info', ms = 3000) {
  if (typeof window.showToast === 'function' && window.showToast !== showToast) {
    window.showToast(msg, type, ms);
    return;
  }
  let t = document.getElementById('billing-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'billing-toast';
    t.className = 'billing-toast';
    t.innerHTML = '<span class="toast-msg"></span>';
    document.body.appendChild(t);
  }
  t.className = `billing-toast billing-toast-${type}`;
  const m = t.querySelector('.toast-msg');
  if (m) m.textContent = msg;
  requestAnimationFrame(() => t.classList.add('billing-toast-visible'));
  setTimeout(() => t.classList.remove('billing-toast-visible'), ms);
}

function _sanitizePdfTitle(raw) {
    const cleaned = String(raw ?? '')
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
        .trim()
        .replace(/\s+/g, '-')
        .replace(/^[.\-]+|[.\-]+$/g, '');
    return cleaned || 'Invoice';
}

function _escapeHtmlTitle(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getInvoicePrintTitle(targetEl) {
    const attrTitle = targetEl?.getAttribute?.('data-pdf-title') || targetEl?.dataset?.pdfTitle;
    if (attrTitle && String(attrTitle).trim()) {
        return _sanitizePdfTitle(attrTitle);
    }
    const previewEl = document.getElementById('invoice-preview');
    const previewAttr = previewEl?.getAttribute?.('data-pdf-title') || previewEl?.dataset?.pdfTitle;
    if (previewAttr && String(previewAttr).trim()) {
        return _sanitizePdfTitle(previewAttr);
    }
    const pillNo = document.querySelector('#invoice-modal-overlay .inv-no-pill')?.textContent?.trim();
    if (pillNo) {
        const isNormal = Boolean(previewEl?.classList?.contains('inv-doc-retail'));
        return `${_sanitizePdfTitle(pillNo)}_${isNormal ? 'Retail-Bill' : 'Tax-Invoice'}`;
    }
    return 'Print-Invoice_SVMH';
}

function printCurrentWindowWithTitle(titleStr) {
    const targetEl = document.getElementById("invoice-preview") || document.getElementById("printable-invoice");
    const nextTitle = (titleStr && String(titleStr).trim()) ? _sanitizePdfTitle(titleStr) : getInvoicePrintTitle(targetEl);
    const prevTitle = document.title;
    let restored = false;

    const restore = () => {
        if (restored) return;
        restored = true;
        document.title = prevTitle;
        if (typeof window.removeEventListener === 'function') {
            window.removeEventListener('afterprint', restore);
        }
    };

    document.title = nextTitle;
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('afterprint', restore);
    }
    window.print();
}

function printInvoice() {
    const targetEl = document.getElementById("invoice-preview") || document.getElementById("printable-invoice") || document.getElementById("invoice-modal-overlay");

    if (!targetEl) {
        showToast("Invoice not found", "error");
        return;
    }

    const pdfTitle = getInvoicePrintTitle(targetEl);
    const clonedNode = targetEl.cloneNode(true);
    clonedNode.querySelectorAll('.print-hide, .invoice-toolbar, button').forEach(el => el.remove());

    const styles = Array.from(
      document.querySelectorAll(
        'link[rel="stylesheet"], style'
      )
    )
    .map(el => el.outerHTML)
    .join('\n');

    const baseHref = (typeof window !== 'undefined' && window.location && typeof window.location.href === 'string' && /^https?:/i.test(window.location.href))
      ? new URL('.', window.location.href).href
      : '';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        printCurrentWindowWithTitle(pdfTitle);
        return;
    }

    printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
${baseHref ? `<base href="${_escapeHtmlTitle(baseHref)}">` : ''}
<title>${_escapeHtmlTitle(pdfTitle)}</title>
${styles}
<style>
@page {
    size: A4 portrait;
    margin: 10mm;
}
html, body {
    display: block !important;
    margin: 0 !important;
    padding: 0 !important;
    width: auto !important;
    height: auto !important;
    overflow: visible !important;
    background: #ffffff !important;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    color: #0f172a !important;
}
.no-print, .invoice-toolbar, .inv-print-hint, .print-hide, .inv-copy-count-pill, button {
    display: none !important;
}
.invoice-modal-overlay, .invoice-modal-container {
    display: block !important;
    position: static !important;
    background: transparent !important;
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    box-shadow: none !important;
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    height: auto !important;
    overflow: visible !important;
}
#invoice-preview, .invoice-document, .invoice-document.inv-doc-multi {
    display: block !important;
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    height: auto !important;
    overflow: visible !important;
    font-size: 8.5pt !important;
    line-height: 1.35 !important;
    background: #ffffff !important;
}
.inv-copy-page, .invoice-document.inv-doc-multi .inv-copy-page {
    display: block !important;
    position: relative !important;
    padding: 0 !important;
    margin: 0 !important;
    border: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
    box-sizing: border-box !important;
    overflow: visible !important;
    background: #ffffff !important;
    page-break-after: always !important;
    break-after: page !important;
}
.inv-copy-page + .inv-copy-page, .invoice-document.inv-doc-multi .inv-copy-page + .inv-copy-page {
    page-break-before: always !important;
    break-before: page !important;
}
.inv-copy-page:last-child, .invoice-document.inv-doc-multi .inv-copy-page:last-child {
    page-break-after: auto !important;
    break-after: auto !important;
}
.inv-a4-sheet {
    display: block !important;
    position: relative !important;
    width: 100% !important;
    max-width: 100% !important;
    padding: 0 !important;
    margin: 0 !important;
    border: none !important;
    border-radius: 0 !important;
    box-shadow: none !important;
    box-sizing: border-box !important;
    overflow: visible !important;
    background: #ffffff !important;
    page-break-after: always !important;
    break-after: page !important;
}
.inv-a4-sheet + .inv-a4-sheet {
    page-break-before: always !important;
    break-before: page !important;
}
.inv-a4-sheet:last-child {
    page-break-after: auto !important;
    break-after: auto !important;
}
.inv-type-badge, .inv-copy-designation, .inv-copy-cont-badge, .inv-items-table th, .grand-total-row td {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.inv-header {
    display: flex !important;
    justify-content: space-between !important;
    align-items: flex-start !important;
    gap: 10px !important;
    width: 100% !important;
    box-sizing: border-box !important;
    margin-bottom: 0 !important;
    page-break-inside: avoid !important;
    break-inside: avoid !important;
}
.inv-shop-brand {
    flex: 1 1 auto !important;
    min-width: 0 !important;
    gap: 10px !important;
}
.inv-shop-title {
    min-width: 0 !important;
    flex: 1 1 auto !important;
}
.inv-header-right {
    flex: 0 0 auto !important;
    max-width: 40% !important;
}
.inv-gst-header .inv-logo-box {
    width: 64px !important;
    height: 52px !important;
    min-width: 64px !important;
    min-height: 52px !important;
}
.inv-gst-header .inv-shop-title h1 {
    font-size: 12.5pt !important;
    line-height: 1.2 !important;
}
.inv-divider, .inv-gst-divider {
    margin: 7px 0 9px 0 !important;
}
.inv-meta-grid, .inv-gst-meta-grid {
    display: flex !important;
    justify-content: space-between !important;
    align-items: flex-start !important;
    gap: 12px !important;
    width: 100% !important;
    box-sizing: border-box !important;
    margin-bottom: 9px !important;
    page-break-inside: avoid !important;
    break-inside: avoid !important;
}
.inv-meta-block {
    flex: 1 1 auto !important;
    min-width: 0 !important;
}
.inv-meta-right {
    flex: 0 0 auto !important;
    min-width: 165px !important;
}
.inv-items-table {
    width: 100% !important;
    max-width: 100% !important;
    table-layout: fixed !important;
    border-collapse: collapse !important;
    box-sizing: border-box !important;
    margin-bottom: 10px !important;
    page-break-inside: auto !important;
    break-inside: auto !important;
}
.inv-items-table th, .inv-items-table td {
    vertical-align: top !important;
    padding: 4px 5px !important;
    border: 1px solid #cbd5e1 !important;
    box-sizing: border-box !important;
}
.inv-col-seq   { width: 6% !important; }
.inv-col-desc  { width: 46% !important; }
.inv-col-qty   { width: 9% !important; }
.inv-col-unit  { width: 10% !important; }
.inv-col-rate  { width: 14% !important; }
.inv-col-total { width: 15% !important; }
.inv-gst-table {
    font-size: 7.5pt !important;
    margin-bottom: 8px !important;
    width: 100% !important;
    table-layout: fixed !important;
}
.inv-gst-table th {
    font-size: 6.6pt !important;
    padding: 3.5pt 3pt !important;
    background: #f1f5f9 !important;
    white-space: normal !important;
    line-height: 1.15 !important;
}
.inv-gst-table td {
    padding: 3.5pt 3pt !important;
    font-variant-numeric: tabular-nums !important;
}
.inv-gst-col-seq     { width: 4% !important; }
.inv-gst-col-desc    { width: 26% !important; }
.inv-gst-col-hsn     { width: 8% !important; }
.inv-gst-col-qty     { width: 5.5% !important; }
.inv-gst-col-unit    { width: 6.5% !important; }
.inv-gst-col-rate    { width: 9.5% !important; }
.inv-gst-col-taxable { width: 10.5% !important; }
.inv-gst-col-gstpct  { width: 6% !important; }
.inv-gst-col-taxamt  { width: 10.5% !important; }
.inv-gst-col-total   { width: 13.5% !important; }
.inv-items-table thead {
    display: table-header-group !important;
}
.inv-items-table tbody {
    display: table-row-group !important;
}
.inv-items-table tr {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
    height: auto !important;
}
.inv-bottom-section, .inv-summary-wrap, .inv-footer-sig, .inv-qr-block, .inv-copy-page-foot {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
}
.inv-summary-wrap, .inv-gst-summary-wrap {
    display: flex !important;
    justify-content: space-between !important;
    align-items: stretch !important;
    gap: 12px !important;
    margin-bottom: 8px !important;
}
.inv-words-box {
    flex: 1 1 auto !important;
    min-width: 0 !important;
    padding: 8px 10px !important;
}
.inv-totals-box {
    flex: 0 0 240px !important;
    width: 240px !important;
    min-width: 220px !important;
    max-width: 42% !important;
    box-sizing: border-box !important;
}
.inv-cust-address, .inv-item-name, .inv-col-desc {
    word-break: break-word !important;
    overflow-wrap: anywhere !important;
    white-space: normal !important;
}
.inv-num-cell, .inv-totals-tbl td.txt-right {
    white-space: nowrap !important;
    word-break: keep-all !important;
}
.inv-footer-sig {
    display: flex !important;
    justify-content: space-between !important;
    align-items: flex-end !important;
    gap: 10px !important;
    width: 100% !important;
    box-sizing: border-box !important;
    margin-top: 8px !important;
    padding: 6px 2px 2px 2px !important;
}
.sig-block {
    flex: 1 1 0% !important;
    min-width: 0 !important;
}
.inv-continuation-note {
    font-size: 7.5pt !important;
    font-weight: 600 !important;
    font-style: italic !important;
    color: #475569 !important;
    text-align: right !important;
    padding: 4px 2px 2px 2px !important;
    border-top: 1px dashed #cbd5e1 !important;
}
.sig-space {
    height: 24px !important;
}
.inv-qr-block {
    display: block !important;
    flex: 0 0 auto !important;
    text-align: center !important;
    margin: 0 12px !important;
}
.inv-qr-code {
    display: block !important;
    width: 56px !important;
    height: 56px !important;
    background: #ffffff !important;
    padding: 3px !important;
    margin: 0 auto !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 4px !important;
    box-sizing: border-box !important;
    overflow: visible !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.inv-qr-code svg {
    display: block !important;
    width: 48px !important;
    height: 48px !important;
    margin: 0 auto !important;
    overflow: visible !important;
}
.inv-qr-label {
    font-size: 6.5pt !important;
    font-weight: 600 !important;
    color: #334155 !important;
    margin-top: 3px !important;
    white-space: nowrap !important;
}
.inv-copy-page-foot {
    display: flex !important;
    justify-content: space-between !important;
    margin-top: 6px !important;
    padding-top: 4px !important;
    border-top: 1px solid #cbd5e1 !important;
    font-size: 7pt !important;
    color: #475569 !important;
}
</style>
</head>
<body>
${clonedNode.outerHTML}
</body>
</html>`);

    printWindow.document.close();
    try { printWindow.document.title = pdfTitle; } catch {}

    let printed = false;
    const triggerPrint = () => {
        if (printed) return;
        printed = true;
        try { printWindow.focus(); } catch {}
        try { printWindow.print(); } catch {}
        try { printWindow.close(); } catch {}
    };

    if (typeof printWindow.addEventListener === 'function') {
        printWindow.addEventListener('load', () => setTimeout(triggerPrint, 120), { once: true });
    }
    setTimeout(triggerPrint, 550);
}

function deleteBill(id) {
    if (!id) return;
    if (typeof DB !== 'undefined') {
        const res = DB.deleteBill(id);
        if (res && res.success) {
            const row = document.querySelector(`.dash-bill-row[data-bill-id="${id}"]`);
            if (row && row.parentNode) row.remove();
            showToast("Bill deleted successfully", "success");
        }
    }
}
window.deleteBill = deleteBill;
window.printCurrentWindowWithTitle = printCurrentWindowWithTitle;
window.getInvoicePrintTitle = getInvoicePrintTitle;

/**
 * Shared Bill Management Modal:
 * - Edit optional Bill Name / Reference (without replacing official invoice number)
 * - Controlled Invoice Number correction with mandatory reason, GST compliance warning,
 *   duplicate prevention, and permanent bill-number change history.
 */
function openBillManagementModal(billOrId, onUpdated) {
    if (typeof DB === 'undefined') {
        showToast('Database unavailable', 'error');
        return;
    }
    const bill = (typeof billOrId === 'object' && billOrId !== null)
        ? (DB.Bills.find(billOrId.id) || billOrId)
        : (DB.Bills.find(billOrId) || DB.Bills.findByNo(billOrId));

    if (!bill) {
        showToast('Saved bill not found', 'error');
        return;
    }

    const stale = document.getElementById('bill-manage-modal-overlay');
    if (stale) stale.remove();

    const esc = _escapeHtmlTitle;
    const currentNo = String(bill.billNo || bill.invoiceNo || '');
    const currentRef = String(bill.reference || '');
    const isGst = bill.billType !== 'normal';
    const history = Array.isArray(bill.billNumberHistory) ? bill.billNumberHistory : [];

    const overlay = document.createElement('div');
    overlay.id = 'bill-manage-modal-overlay';
    overlay.className = 'prod-modal-overlay';
    overlay.innerHTML = /* html */`
      <div class="prod-modal" role="dialog" aria-modal="true" style="max-width:520px">
        <div class="prod-modal-header" style="background:#0f172a">
          <h2>🏷️ Manage Bill Reference &amp; Invoice Number</h2>
          <button class="modal-close-btn" id="bm-modal-close">✕</button>
        </div>
        <div class="prod-modal-body" style="padding:18px 22px;display:flex;flex-direction:column;gap:12px;max-height:75vh;overflow-y:auto">
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-size:0.8rem;display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px">
            <span>Current Invoice No: <strong id="bm-existing-no" style="font-family:monospace;color:#0f172a">${esc(currentNo)}</strong></span>
            <span>Type: <strong>${isGst ? 'GST Tax Invoice' : 'Retail Bill'}</strong> &nbsp;·&nbsp; Customer: <strong>${esc(bill.customerName || 'Walk-in Customer')}</strong></span>
          </div>

          <div style="display:flex;flex-direction:column;gap:4px">
            <label for="bm-reference-input" style="font-size:0.75rem;font-weight:700;color:#475569;text-transform:uppercase">Bill Name / Reference (Optional)</label>
            <input id="bm-reference-input" type="text" value="${esc(currentRef)}" placeholder="e.g. DA21 - Bathroom Renovation, Kundrathur Site Order"
              style="padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:6px;font-size:0.86rem" />
            <span style="font-size:0.72rem;color:#64748b">Used in search and bill history. Does not replace the official invoice number or affect GST.</span>
          </div>

          <div style="border-top:1px dashed #cbd5e1;padding-top:10px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;flex-direction:column;gap:4px">
              <label for="bm-billno-input" style="font-size:0.75rem;font-weight:700;color:#475569;text-transform:uppercase">Edit Invoice Number (Controlled Correction)</label>
              <input id="bm-billno-input" type="text" value="${esc(currentNo)}"
                style="padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:6px;font-size:0.88rem;font-family:monospace;font-weight:700" />
            </div>

            <div id="bm-renumber-fields" style="display:none;flex-direction:column;gap:8px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 12px">
              ${isGst ? `
              <div style="font-size:0.76rem;color:#92400e;line-height:1.45">
                <strong>⚠️ GST Statutory Compliance Warning:</strong> GST Tax Invoice serial numbers must follow sequential GST Rules. Changing an issued GST invoice number can affect returns and audit trails. Only proceed to correct a verified numbering error.
              </div>
              <label style="font-size:0.78rem;font-weight:700;color:#78350f;display:flex;align-items:flex-start;gap:6px;cursor:pointer">
                <input type="checkbox" id="bm-gst-confirm" style="margin-top:2px" />
                <span>I confirm this GST invoice number correction is authorized and documented.</span>
              </label>` : ''}
              <div style="display:flex;flex-direction:column;gap:4px">
                <label for="bm-reason-input" style="font-size:0.74rem;font-weight:700;color:#78350f;text-transform:uppercase">Reason for Number Change *</label>
                <input id="bm-reason-input" type="text" placeholder="Mandatory reason (min 3 characters)"
                  style="padding:7px 10px;border:1.5px solid #f59e0b;border-radius:6px;font-size:0.84rem;background:#fff" />
              </div>
            </div>
          </div>

          ${history.length > 0 ? `
          <div style="border-top:1px solid #e2e8f0;padding-top:8px">
            <div style="font-size:0.72rem;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px">Permanent Invoice Number History</div>
            <div style="display:flex;flex-direction:column;gap:4px;font-size:0.74rem;color:#334155">
              ${history.map(h => `
                <div style="background:#f1f5f9;padding:5px 8px;border-radius:5px">
                  <strong style="font-family:monospace">${esc(h.oldBillNo)} → ${esc(h.newBillNo)}</strong>
                  <span style="color:#64748b"> (${esc(new Date(h.changedAt).toLocaleString('en-IN'))})</span><br>
                  <span>Reason: ${esc(h.reason)}</span>
                </div>`).join('')}
            </div>
          </div>` : ''}

          <div id="bm-error-box" style="display:none;padding:8px 10px;border-radius:6px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:0.78rem;font-weight:600"></div>
        </div>
        <div class="prod-modal-footer">
          <button class="modal-btn modal-btn-cancel" id="bm-modal-cancel">Cancel</button>
          <button class="modal-btn" id="bm-modal-save" style="background:#0f172a;color:#f59e0b">Save Changes</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeFn = () => overlay.remove();
    document.getElementById('bm-modal-close')?.addEventListener('click', closeFn);
    document.getElementById('bm-modal-cancel')?.addEventListener('click', closeFn);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeFn(); });

    const noInput = document.getElementById('bm-billno-input');
    const renumBox = document.getElementById('bm-renumber-fields');
    const errBox = document.getElementById('bm-error-box');
    const toggleRenumFields = () => {
        const val = (noInput?.value || '').trim();
        const changed = val !== '' && val !== currentNo;
        if (renumBox) renumBox.style.display = changed ? 'flex' : 'none';
    };
    noInput?.addEventListener('input', toggleRenumFields);

    document.getElementById('bm-modal-save')?.addEventListener('click', () => {
        const newRef = (document.getElementById('bm-reference-input')?.value || '').trim();
        const newNo = (noInput?.value || '').trim();
        const reason = (document.getElementById('bm-reason-input')?.value || '').trim();
        const gstConfirmed = Boolean(document.getElementById('bm-gst-confirm')?.checked);

        if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }

        let latestBill = bill;

        if (newNo !== currentNo) {
            const renRes = DB.renumberBill({
                billId: bill.id,
                newBillNo: newNo,
                reason,
                gstComplianceConfirmed: gstConfirmed,
            });
            if (!renRes || !renRes.success) {
                if (errBox) {
                    errBox.textContent = renRes?.error || 'Could not renumber invoice.';
                    errBox.style.display = 'block';
                }
                return;
            }
            latestBill = renRes.bill;
        }

        if (newRef !== currentRef) {
            const refRes = DB.updateBillReference(bill.id, newRef);
            if (!refRes || !refRes.success) {
                if (errBox) {
                    errBox.textContent = refRes?.error || 'Could not update bill reference.';
                    errBox.style.display = 'block';
                }
                return;
            }
            latestBill = refRes.bill;
        }

        closeFn();
        showToast('✅ Bill details updated', 'success', 2600);
        if (typeof onUpdated === 'function') onUpdated(latestBill);
    });
}
window.openBillManagementModal = openBillManagementModal;


