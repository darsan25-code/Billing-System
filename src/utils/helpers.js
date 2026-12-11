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

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        printCurrentWindowWithTitle(pdfTitle);
        return;
    }

    printWindow.document.write(`<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>${_escapeHtmlTitle(pdfTitle)}</title>
${styles}
<style>
@page {
    size: A4 portrait;
    margin: 8mm 10mm;
}
html, body {
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    color: #0f172a !important;
}
.no-print, .invoice-toolbar, .print-hide, .inv-copy-count-pill, button {
    display: none !important;
}
.invoice-modal-overlay, .invoice-modal-container {
    position: static !important;
    background: transparent !important;
    box-shadow: none !important;
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    max-width: 100% !important;
}
.invoice-document, .invoice-document.inv-doc-multi {
    padding: 0 !important;
    margin: 0 !important;
    width: 100% !important;
    font-size: 9pt !important;
    background: #ffffff !important;
}
.inv-copy-page, .invoice-document.inv-doc-multi .inv-copy-page {
    padding: 0 !important;
    margin: 0 !important;
    border: none !important;
    box-shadow: none !important;
    border-radius: 0 !important;
    width: 100% !important;
    background: #ffffff !important;
    page-break-after: always !important;
    break-after: page !important;
}
.inv-copy-page:last-child, .invoice-document.inv-doc-multi .inv-copy-page:last-child {
    page-break-after: auto !important;
    break-after: auto !important;
}
.inv-type-badge, .inv-copy-designation, .inv-items-table th, .grand-total-row td {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.inv-divider {
    margin: 10px 0 !important;
}
.inv-meta-grid {
    margin-bottom: 12px !important;
}
.inv-items-table {
    width: 100% !important;
    table-layout: fixed !important;
    border-collapse: collapse !important;
    margin-bottom: 14px !important;
    page-break-inside: auto !important;
    break-inside: auto !important;
}
.inv-items-table th, .inv-items-table td {
    vertical-align: top !important;
    padding: 5px 6px !important;
    border: 1px solid #cbd5e1 !important;
}
.inv-col-seq   { width: 36px !important; }
.inv-col-desc  { width: auto !important; }
.inv-col-qty   { width: 55px !important; }
.inv-col-unit  { width: 55px !important; }
.inv-col-rate  { width: 110px !important; }
.inv-col-total { width: 120px !important; }
.inv-gst-table {
    font-size: 7.8pt !important;
    margin-bottom: 10px !important;
}
.inv-gst-table th {
    font-size: 6.8pt !important;
    padding: 4px 4px !important;
    background: #f1f5f9 !important;
}
.inv-gst-table td {
    padding: 4px 4px !important;
}
.inv-gst-col-seq     { width: 26px !important; }
.inv-gst-col-desc    { width: auto !important; }
.inv-gst-col-hsn     { width: 52px !important; }
.inv-gst-col-qty     { width: 36px !important; }
.inv-gst-col-unit    { width: 38px !important; }
.inv-gst-col-rate    { width: 60px !important; }
.inv-gst-col-taxable { width: 64px !important; }
.inv-gst-col-gstpct  { width: 38px !important; }
.inv-gst-col-taxamt  { width: 58px !important; }
.inv-gst-col-total   { width: 70px !important; }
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
.inv-bottom-section, .inv-summary-wrap, .inv-footer-sig {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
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
    margin-top: 12px !important;
}
.sig-space {
    height: 28px !important;
}
.inv-qr-block {
    display: flex !important;
    flex-direction: column !important;
    align-items: center !important;
    justify-content: center !important;
    text-align: center !important;
    margin: 0 12px !important;
}
.inv-qr-code {
    width: 56px !important;
    height: 56px !important;
    background: #ffffff !important;
    padding: 3px !important;
    border: 1px solid #cbd5e1 !important;
    border-radius: 4px !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
}
.inv-qr-code svg {
    width: 100% !important;
    height: 100% !important;
    display: block !important;
}
.inv-qr-label {
    font-size: 6.5pt !important;
    font-weight: 600 !important;
    color: #334155 !important;
    margin-top: 2px !important;
    white-space: nowrap !important;
}
</style>
</head>
<body>
${clonedNode.outerHTML}
</body>
</html>`);

    printWindow.document.close();
    try { printWindow.document.title = pdfTitle; } catch {}

    setTimeout(() => {
        printWindow.focus();
        printWindow.print();
        printWindow.close();
    }, 450);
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


