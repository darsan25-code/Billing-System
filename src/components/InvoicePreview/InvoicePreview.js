/**
 * InvoicePreview.js – Printable Invoice Modal Component
 *
 * Renders an A4 printable invoice modal for any bill object.
 * Features:
 *   • Shop details & GSTIN header
 *   • Customer details (or Walk-in Customer fallback)
 *   • GST Tax Invoice: Swipe-inspired compact A4 10-column layout with
 *     3 print copies (Original / Duplicate / Triplicate) unless e-invoice applies
 *   • Retail Bill: Single-copy layout preserved unchanged
 *   • GST Breakdown (CGST / SGST or IGST) & Grand Total in words
 *   • Print & PDF export options
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const InvoicePreview = (() => {

  const GST_COPY_DESIGNATIONS = Object.freeze([
    'ORIGINAL FOR RECIPIENT',
    'DUPLICATE FOR TRANSPORTER',
    'TRIPLICATE FOR SUPPLIER',
  ]);

  const TAX_NOTE_EXCLUSIVE = 'GST is charged extra at the applicable rates and is shown separately in this invoice.';
  const TAX_NOTE_INCLUSIVE = 'Prices are inclusive of applicable GST; tax breakup is shown separately in this invoice.';

  const _round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

  /* ── Number to Words converter (Indian Rupees) ───────────────── */
  function _numToWords(num) {
    if (!num || isNaN(num)) return 'Rupees Zero Only';
    const a = ['','One ','Two ','Three ','Four ','Five ','Six ','Seven ','Eight ','Nine ','Ten ','Eleven ','Twelve ','Thirteen ','Fourteen ','Fifteen ','Sixteen ','Seventeen ','Eighteen ','Nineteen '];
    const b = ['', '', 'Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];

    function inWords(n) {
      if ((n = n.toString()).length > 9) return 'overflow';
      const n_arr = ('000000000' + n).substr(-9).match(/^(\d{2})(\d{2})(\d{2})(\d{1})(\d{2})$/);
      if (!n_arr) return '';
      let str = '';
      str += (n_arr[1] != 0) ? (a[Number(n_arr[1])] || (b[n_arr[1][0]] + ' ' + a[n_arr[1][1]])) + 'Crore ' : '';
      str += (n_arr[2] != 0) ? (a[Number(n_arr[2])] || (b[n_arr[2][0]] + ' ' + a[n_arr[2][1]])) + 'Lakh ' : '';
      str += (n_arr[3] != 0) ? (a[Number(n_arr[3])] || (b[n_arr[3][0]] + ' ' + a[n_arr[3][1]])) + 'Thousand ' : '';
      str += (n_arr[4] != 0) ? (a[Number(n_arr[4])] || (b[n_arr[4][0]] + ' ' + a[n_arr[4][1]])) + 'Hundred ' : '';
      str += (n_arr[5] != 0) ? ((str != '') ? 'and ' : '') + (a[Number(n_arr[5])] || (b[n_arr[5][0]] + ' ' + a[n_arr[5][1]])) : '';
      return str;
    }

    const rupees = Math.floor(num);
    const words  = inWords(rupees).trim();
    return `Rupees ${words || 'Zero'} Only`;
  }

  const _esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const fmtINR = (n) => '₹\u00a0' + (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtNum = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function _isEInvoice(bill) {
    if (!bill || typeof bill !== 'object') return false;
    return bill.isEInvoice === true || Boolean(bill.irn && String(bill.irn).trim()) || Boolean(bill.ackNo && String(bill.ackNo).trim());
  }

  /**
   * Remove invalid Windows filename characters (< > : " / \ | ? * and control chars)
   * and normalize surrounding whitespace/dots for safe PDF filenames.
   */
  function sanitizeFilenamePart(raw) {
    const cleaned = String(raw ?? '')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/^[.\-]+|[.\-]+$/g, '');
    return cleaned || 'Invoice';
  }

  /**
   * Build Chrome/Edge document title stem used as suggested PDF filename.
   * GST Tax Invoice -> <invoiceNo>_Tax-Invoice
   * Retail Bill     -> <invoiceNo>_Retail-Bill
   */
  function getSuggestedPdfTitle(bill) {
    const rawNo = bill ? (bill.billNo || bill.invoiceNo || bill.id || 'Invoice') : 'Invoice';
    const safeNo = sanitizeFilenamePart(rawNo);
    const isGst = !bill || bill.billType !== 'normal';
    return `${safeNo}_${isGst ? 'Tax-Invoice' : 'Retail-Bill'}`;
  }

  function getPdfFilename(bill) {
    return `${getSuggestedPdfTitle(bill)}.pdf`;
  }

  /**
   * Determine copy designations to print without mutating bill data.
   * Retail bills always remain single-copy with no copy label.
   * GST invoices covered by e-invoice / IRN default to a single copy instead of the 3-copy goods rule.
   */
  function getCopyDesignations(bill) {
    const isGst = !bill || bill.billType !== 'normal';
    if (!isGst) return [null];
    if (_isEInvoice(bill)) return ['ORIGINAL FOR RECIPIENT'];
    return [...GST_COPY_DESIGNATIONS];
  }

  function _renderQrBlock() {
    return `
      <div class="inv-qr-block">
        <div class="inv-qr-code">
          <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 33 33" shape-rendering="crispEdges" role="img" aria-label="Scan to find us on Google" style="display:block;width:48px;height:48px;margin:0 auto">
            <path fill="#ffffff" d="M0 0h33v33H0z"/>
            <path stroke="#000000" d="M2 2.5h7m2 0h1m2 0h2m1 0h6m1 0h7M2 3.5h1m5 0h1m5 0h1m2 0h2m1 0h1m3 0h1m5 0h1M2 4.5h1m1 0h3m1 0h1m1 0h1m1 0h1m1 0h1m2 0h1m2 0h2m2 0h1m1 0h3m1 0h1M2 5.5h1m1 0h3m1 0h1m1 0h1m2 0h3m1 0h2m3 0h1m1 0h1m1 0h3m1 0h1M2 6.5h1m1 0h3m1 0h1m1 0h1m1 0h3m1 0h3m2 0h2m1 0h1m1 0h3m1 0h1M2 7.5h1m5 0h1m1 0h2m3 0h1m1 0h1m1 0h2m1 0h1m1 0h1m5 0h1M2 8.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M10 9.5h1m3 0h1m1 0h1m4 0h2M2 10.5h1m1 0h5m2 0h1m1 0h1m3 0h2m2 0h1m2 0h5M10 11.5h1m1 0h4m3 0h1m1 0h1m1 0h4m3 0h1M3 12.5h3m1 0h2m1 0h2m3 0h3m2 0h1m1 0h1M2 13.5h1m2 0h3m1 0h3m2 0h2m4 0h1m1 0h1m3 0h2m1 0h1M4 14.5h1m3 0h1m1 0h2m2 0h1m1 0h1m6 0h1m1 0h1m1 0h2M2 15.5h1m7 0h1m1 0h1m1 0h1m2 0h2m2 0h6m3 0h1M2 16.5h2m2 0h1m1 0h4m1 0h1m3 0h4m3 0h5M2 17.5h2m2 0h1m2 0h1m2 0h1m3 0h2m2 0h1m1 0h3m1 0h1m2 0h1M7 18.5h2m1 0h2m1 0h2m2 0h1m1 0h1m1 0h1m5 0h2M2 19.5h2m3 0h1m3 0h1m2 0h3m1 0h1m2 0h6m1 0h1m1 0h1M2 20.5h1m4 0h3m5 0h4m1 0h1m1 0h1m3 0h1m1 0h1M2 21.5h1m1 0h1m1 0h1m3 0h1m1 0h1m2 0h1m1 0h2m2 0h2m1 0h1m4 0h1M2 22.5h1m2 0h7m4 0h1m5 0h5m1 0h3M10 23.5h2m5 0h2m3 0h1m3 0h5M2 24.5h7m8 0h1m1 0h4m1 0h1m1 0h3M2 25.5h1m5 0h1m1 0h1m1 0h1m1 0h1m1 0h1m3 0h3m3 0h1m2 0h2M2 26.5h1m1 0h3m1 0h1m1 0h1m3 0h1m2 0h1m1 0h1m2 0h5m1 0h1M2 27.5h1m1 0h3m1 0h1m1 0h1m1 0h2m2 0h3m2 0h2m4 0h4M2 28.5h1m1 0h3m1 0h1m1 0h4m3 0h1m3 0h9M2 29.5h1m5 0h1m2 0h1m2 0h2m4 0h1m1 0h1m1 0h2m1 0h1m1 0h1M2 30.5h7m1 0h2m2 0h2m5 0h1m2 0h1m1 0h3"/>
          </svg>
        </div>
        <div class="inv-qr-label">Scan to find us on Google</div>
      </div>`;
  }

  function _resolveGstRow(it) {
    const name = it.name || it.productName || '—';
    const hsn = (it.hsn !== undefined && it.hsn !== null && String(it.hsn).trim() !== '') ? String(it.hsn).trim() : '—';
    const qty = Number(it.quantity ?? it.qty ?? 0);
    const unit = it.unit || '—';
    const rate = Number(it.rate || 0);
    const discPct = Number(it.discPct || 0);
    const gstPct = Number(it.gstPct ?? it.gst ?? 0);
    const baseAmount = (it.baseAmount !== undefined && it.baseAmount !== null)
      ? Number(it.baseAmount)
      : _round2(qty * rate);
    const discountAmount = (it.discountAmount !== undefined && it.discountAmount !== null)
      ? Number(it.discountAmount)
      : _round2(baseAmount * discPct / 100);
    const taxableAmount = (it.taxableAmount !== undefined && it.taxableAmount !== null)
      ? Number(it.taxableAmount)
      : ((it.taxableValue !== undefined && it.taxableValue !== null)
          ? Number(it.taxableValue)
          : _round2(baseAmount - discountAmount));
    const gstAmount = (it.gstAmount !== undefined && it.gstAmount !== null)
      ? Number(it.gstAmount)
      : ((it.taxAmount !== undefined && it.taxAmount !== null)
          ? Number(it.taxAmount)
          : _round2(taxableAmount * gstPct / 100));
    const rowTotal = (it.rowTotal !== undefined && it.rowTotal !== null)
      ? Number(it.rowTotal)
      : ((it.total !== undefined && it.total !== null)
          ? Number(it.total)
          : _round2(taxableAmount + gstAmount));

    return {
      name,
      hsn,
      qty,
      unit,
      rate,
      discPct,
      taxableAmount,
      gstPct,
      gstAmount,
      rowTotal,
    };
  }

  function _estimateGstRowMm(r) {
    const nameLen = String(r.name || '').length;
    const descLines = Math.max(1, Math.ceil(nameLen / 30));
    const hasSubLine = Number(r.discPct || 0) > 0 ? 1 : 0;
    return 4.2 + descLines * 3.6 + hasSubLine * 3.2;
  }

  /**
   * Paginate resolved GST rows into explicit A4 physical sheets.
   * Ensures every page stays within A4 printable bounds, keeps total summary + QR
   * attached to trailing rows (never orphaned alone), and gives continuation sheets
   * accurate Page X of Y numbering across all 3 GST copies.
   */
  function paginateGstRows(resolvedRows, bill = {}) {
    const rows = Array.isArray(resolvedRows) ? resolvedRows : [];
    const custAddr = String(bill.customerAddress || bill.address || '');
    const extraAddrLines = custAddr ? Math.max(0, Math.ceil(custAddr.length / 48) - 1) : 0;
    const words = _numToWords(bill.grandTotal || 0);
    const extraWordsLines = Math.max(0, Math.ceil(words.length / 44) - 1);
    const totalItemDiscount = Number(bill.totalItemDiscount || 0);
    const billDiscount = Number(bill.billDiscount || 0);
    const roundOff = Number(bill.roundOff || 0);

    const PAGE_PRINT_HEIGHT_MM = 258; // 297mm A4 - 20mm margins - 19mm printer safety cushion
    const headerAndMetaMm = 52 + extraAddrLines * 4;
    const theadMm = 9;
    const footerMetaMm = 8;
    const bottomSectionMm = 74
      + (totalItemDiscount > 0 ? 9 : 0)
      + (billDiscount > 0 ? 5 : 0)
      + (roundOff !== 0 ? 5 : 0)
      + extraWordsLines * 4;

    const continuationRowBudgetMm = Math.max(70, PAGE_PRINT_HEIGHT_MM - headerAndMetaMm - theadMm - footerMetaMm);
    const finalPageRowBudgetMm = Math.max(35, continuationRowBudgetMm - bottomSectionMm);

    if (rows.length === 0) {
      return [{ pageNumber: 1, totalPages: 1, startSeq: 1, rows: [], isFirstPage: true, isLastPage: true }];
    }

    const totalRowsMm = rows.reduce((sum, r) => sum + _estimateGstRowMm(r), 0);
    if (totalRowsMm <= finalPageRowBudgetMm) {
      return [{ pageNumber: 1, totalPages: 1, startSeq: 1, rows: rows.slice(), isFirstPage: true, isLastPage: true }];
    }

    const chunks = [];
    let currentChunk = [];
    let currentMm = 0;

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rMm = _estimateGstRowMm(r);
      if (currentChunk.length > 0 && currentMm + rMm > continuationRowBudgetMm) {
        chunks.push({ rows: currentChunk, mm: currentMm });
        currentChunk = [r];
        currentMm = rMm;
      } else {
        currentChunk.push(r);
        currentMm += rMm;
      }
    }
    if (currentChunk.length > 0) {
      chunks.push({ rows: currentChunk, mm: currentMm });
    }

    // Ensure final sheet has room for bottom tax summary + words + QR + signatures
    const last = chunks[chunks.length - 1];
    if (last.mm > finalPageRowBudgetMm) {
      const carryRows = [];
      let carryMm = 0;
      while (last.rows.length > 1 && carryRows.length < 3) {
        const candidate = last.rows[last.rows.length - 1];
        const candMm = _estimateGstRowMm(candidate);
        if (carryMm + candMm > finalPageRowBudgetMm && carryRows.length >= 1) break;
        carryRows.unshift(last.rows.pop());
        carryMm += candMm;
        last.mm -= candMm;
      }
      if (carryRows.length > 0) {
        chunks.push({ rows: carryRows, mm: carryMm });
      }
    }

    const totalPages = chunks.length;
    let seqCursor = 1;
    return chunks.map((ch, idx) => {
      const pageObj = {
        pageNumber: idx + 1,
        totalPages,
        startSeq: seqCursor,
        rows: ch.rows,
        isFirstPage: idx === 0,
        isLastPage: idx === totalPages - 1,
      };
      seqCursor += ch.rows.length;
      return pageObj;
    });
  }

  function _renderGstCopy(bill, items, copyLabel, setObj, copyIndex, totalCopies) {
    const words = _numToWords(bill.grandTotal);
    const logoUrl = setObj.logoUrl || '';
    const shopName = setObj.shopName || 'SREE VEL MURUGAN HARDWARE & TILES';
    const shopAddress = setObj.address || 'No.143, Kundrathur Main Road, Porur, Chennai - 600116';
    const shopPhone = setObj.phone || '7305274926 / 9840461152';
    const shopGstin = setObj.gstin || '33ARRPJ3902G3ZU';
    const isInclusive = bill.taxMode === 'inclusive';
    const taxNote = isInclusive ? TAX_NOTE_INCLUSIVE : TAX_NOTE_EXCLUSIVE;
    const footerExtra = setObj.footerText
      ? _esc(setObj.footerText)
      : 'Goods once sold will not be taken back or exchanged. Subject to local jurisdiction only.';
    const billDate = bill.date || (bill.createdAt ? ((d => isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date(bill.createdAt))) : '');

    const resolvedRows = items.map(_resolveGstRow);
    const derivedTaxable = _round2(resolvedRows.reduce((s, r) => s + r.taxableAmount, 0));
    const totalTaxable = (bill.totalTaxable !== undefined && bill.totalTaxable !== null)
      ? Number(bill.totalTaxable)
      : (derivedTaxable || Number(bill.subtotal || 0));
    const totalItemDiscount = Number(bill.totalItemDiscount || 0);
    const totalGst = Number(bill.totalGst || 0);
    const isIgst = bill.isIgst === true;

    const paginatedPages = paginateGstRows(resolvedRows, bill);

    const renderPageHeader = (pg) => {
      const badgeClass = pg.isFirstPage ? 'inv-copy-designation' : 'inv-copy-cont-badge';
      return `
        <!-- Shop Header + Top-Right Copy Designation -->
        <div class="inv-header inv-gst-header">
          <div class="inv-shop-brand">
            ${logoUrl ? `<div class="inv-logo-box has-img"><img src="${_esc(logoUrl)}" alt="Logo" /></div>` : `<div class="inv-logo-box">SVMH</div>`}
            <div class="inv-shop-title">
              <h1>${_esc(shopName.toUpperCase())}</h1>
              <p>Wholesale &amp; Retail Dealers in Cement, Tiles, Bricks, Plumbing &amp; Hardware</p>
              <div class="inv-shop-meta">
                ${_esc(shopAddress)} &nbsp;·&nbsp;
                Ph: ${_esc(shopPhone)} &nbsp;·&nbsp; GSTIN: <strong>${_esc(shopGstin)}</strong>
              </div>
            </div>
          </div>
          <div class="inv-header-right">
            ${copyLabel ? `<div class="${badgeClass}">${_esc(copyLabel)}</div>` : ''}
            <div class="inv-type-badge">TAX INVOICE</div>
          </div>
        </div>

        <div class="inv-divider inv-gst-divider"></div>

        <!-- Meta Grid -->
        <div class="inv-meta-grid inv-gst-meta-grid">
          <div class="inv-meta-block">
            <span class="inv-meta-label">Billed To (Customer Details):</span>
            <div class="inv-cust-name">${_esc((bill.customerName || 'Walk-in Customer').toUpperCase())}</div>
            ${bill.customerPhone ? `<div class="inv-cust-phone">Phone: ${_esc(bill.customerPhone)}</div>` : ''}
            ${bill.customerGstin ? `<div class="inv-cust-phone">Customer GSTIN: <strong>${_esc(bill.customerGstin)}</strong></div>` : ''}
            ${(bill.customerAddress || bill.address) ? `<div class="inv-cust-address" style="font-size:0.78rem;color:#475569;margin-top:2px;word-break:break-word;overflow-wrap:break-word">Address: ${_esc(bill.customerAddress || bill.address)}</div>` : ''}
          </div>
          <div class="inv-meta-block inv-meta-right">
            <table class="inv-meta-tbl">
              <tr><td>Invoice No:</td><td><strong>${_esc(bill.billNo)}</strong></td></tr>
              <tr><td>Date:</td><td>${_esc(billDate)}</td></tr>
              <tr><td>Payment Mode:</td><td><strong style="color:#0f172a">${_esc(bill.paymentMode || 'Cash')}</strong></td></tr>
              ${bill.reference ? `<tr><td>Reference:</td><td><strong>${_esc(bill.reference)}</strong></td></tr>` : ''}
              ${bill.irn ? `<tr><td>IRN:</td><td class="txt-mono">${_esc(bill.irn)}</td></tr>` : ''}
              <tr><td>Page:</td><td><strong>${pg.pageNumber} of ${pg.totalPages}</strong></td></tr>
            </table>
          </div>
        </div>`;
    };

    const renderBottomSection = () => `
        <!-- Bottom Section: Summary & Signatures -->
        <div class="inv-bottom-section">
          <div class="inv-summary-wrap inv-gst-summary-wrap">
            <div class="inv-words-box">
              <span class="words-label">Amount in Words:</span>
              <div class="words-val">${words}</div>
              <div class="inv-terms-note">
                <strong>Terms &amp; Conditions:</strong><br>
                1. ${taxNote}<br>
                2. ${footerExtra}
              </div>
            </div>
            <div class="inv-totals-box">
              <table class="inv-totals-tbl">
                ${totalItemDiscount > 0 ? `
                <tr>
                  <td class="inv-label-cell">Subtotal:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(bill.subtotal)}</td>
                </tr>
                <tr>
                  <td class="inv-label-cell">Item Discount:</td>
                  <td class="txt-right inv-num-cell">- ${fmtINR(totalItemDiscount)}</td>
                </tr>` : ''}
                <tr>
                  <td class="inv-label-cell">Taxable Value:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(totalTaxable)}</td>
                </tr>
                ${isIgst ? `
                <tr>
                  <td class="inv-label-cell">IGST (Output):</td>
                  <td class="txt-right inv-num-cell">${fmtINR(totalGst)}</td>
                </tr>` : `
                <tr>
                  <td class="inv-label-cell">CGST (Output):</td>
                  <td class="txt-right inv-num-cell">${fmtINR(totalGst / 2)}</td>
                </tr>
                <tr>
                  <td class="inv-label-cell">SGST (Output):</td>
                  <td class="txt-right inv-num-cell">${fmtINR(totalGst / 2)}</td>
                </tr>`}
                <tr class="highlight-row">
                  <td class="inv-label-cell">Total GST Amount:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(totalGst)}</td>
                </tr>
                ${bill.billDiscount > 0 ? `
                <tr>
                  <td class="inv-label-cell">Bill Discount:</td>
                  <td class="txt-right inv-num-cell">- ${fmtINR(bill.billDiscount)}</td>
                </tr>` : ''}
                ${(bill.roundOff || 0) !== 0 ? `
                <tr>
                  <td class="inv-label-cell">Round Off:</td>
                  <td class="txt-right inv-num-cell">${bill.roundOff > 0 ? '+' : ''}${fmtINR(bill.roundOff)}</td>
                </tr>` : ''}
                <tr class="grand-total-row">
                  <td class="inv-label-cell">Grand Total:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(bill.grandTotal)}</td>
                </tr>
              </table>
            </div>
          </div>

          <div class="inv-footer-sig">
            <div class="sig-block">
              <div class="sig-space"></div>
              <span>Customer Signature</span>
            </div>
            ${_renderQrBlock()}
            <div class="sig-block sig-right">
              <span>For <strong>${_esc(setObj.shopName || 'Sree Vel Murugan Hardware & Tiles')}</strong></span>
              <div class="sig-space"></div>
              <span>Authorized Signatory</span>
            </div>
          </div>
        </div>`;

    const sheetsHtml = paginatedPages.map((pg) => `
      <div class="inv-a4-sheet" data-copy-index="${copyIndex + 1}" data-page-number="${pg.pageNumber}" data-page-total="${pg.totalPages}">
        ${renderPageHeader(pg)}

        <!-- Swipe-inspired 10-column GST Line Items Table -->
        <table class="inv-items-table inv-gst-table">
          <thead>
            <tr>
              <th class="inv-gst-col-seq txt-center">S.No.</th>
              <th class="inv-gst-col-desc">Item Description</th>
              <th class="inv-gst-col-hsn txt-center">HSN</th>
              <th class="inv-gst-col-qty txt-center">Qty</th>
              <th class="inv-gst-col-unit txt-center">Unit</th>
              <th class="inv-gst-col-rate txt-right inv-num-cell">Rate (₹)</th>
              <th class="inv-gst-col-taxable txt-right inv-num-cell">Taxable (₹)</th>
              <th class="inv-gst-col-gstpct txt-center inv-num-cell">GST %</th>
              <th class="inv-gst-col-taxamt txt-right inv-num-cell">Tax Amt (₹)</th>
              <th class="inv-gst-col-total txt-right inv-num-cell">Line Total (₹)</th>
            </tr>
          </thead>
          <tbody>
            ${pg.rows.map((r, idx) => `
              <tr>
                <td class="txt-center inv-num-cell inv-gst-col-seq">${pg.startSeq + idx}</td>
                <td class="inv-gst-col-desc">
                  <div class="inv-item-name">${_esc(r.name)}</div>
                  ${r.discPct > 0 ? `<div class="inv-item-sub">Disc: ${r.discPct}%</div>` : ''}
                </td>
                <td class="txt-center inv-num-cell inv-gst-col-hsn">${_esc(r.hsn)}</td>
                <td class="txt-center font-bold inv-num-cell inv-gst-col-qty">${r.qty}</td>
                <td class="txt-center inv-num-cell inv-gst-col-unit">${_esc(r.unit)}</td>
                <td class="txt-right inv-num-cell inv-gst-col-rate">${fmtNum(r.rate)}</td>
                <td class="txt-right inv-num-cell inv-gst-col-taxable">${fmtNum(r.taxableAmount)}</td>
                <td class="txt-center inv-num-cell inv-gst-col-gstpct">${r.gstPct}%</td>
                <td class="txt-right inv-num-cell inv-gst-col-taxamt">${fmtNum(r.gstAmount)}</td>
                <td class="txt-right font-bold inv-num-cell inv-gst-col-total">${fmtNum(r.rowTotal)}</td>
              </tr>`).join('')}
          </tbody>
        </table>

        ${pg.isLastPage ? renderBottomSection() : `
        <div class="inv-continuation-note">
          Continued on Page ${pg.pageNumber + 1} of ${pg.totalPages} — ${_esc(bill.billNo)}
        </div>`}

        <div class="inv-copy-page-foot print-only-meta">
          <span>Invoice: ${_esc(bill.billNo)}</span>
          <span>${copyLabel ? `Copy ${copyIndex + 1} of ${totalCopies} — ${_esc(copyLabel)} · ` : ''}Page ${pg.pageNumber} of ${pg.totalPages}</span>
        </div>
      </div>`).join('');

    return `
      <div class="inv-copy-page inv-copy-page--gst" data-copy-index="${copyIndex + 1}" data-copy-total="${totalCopies}" data-copy-label="${_esc(copyLabel || '')}" data-page-count="${paginatedPages.length}">
        ${sheetsHtml}
      </div>`;
  }

  function _renderRetailCopy(bill, items, setObj) {
    const words = _numToWords(bill.grandTotal);
    const logoUrl = setObj.logoUrl || '';
    const billDate = bill.date || (bill.createdAt ? ((d => isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date(bill.createdAt))) : '');

    return `
      <div class="inv-copy-page inv-copy-page--retail" data-copy-index="1" data-copy-total="1">
        <!-- Shop Header -->
        <div class="inv-header">
          <div class="inv-shop-brand">
            ${logoUrl ? `<div class="inv-logo-box has-img"><img src="${_esc(logoUrl)}" alt="Logo" /></div>` : `<div class="inv-logo-box">SVMH</div>`}
            <div class="inv-shop-title">
              <h1>SREE VEL MURUGAN HARDWARE &amp; TILES</h1>
              <p>Wholesale &amp; Retail Dealers in Cement, Tiles, Bricks, Plumbing &amp; Hardware</p>
              <div class="inv-shop-meta">
                No.143, Kundrathur Main Road, Porur, Chennai - 600116 &nbsp;·&nbsp;
                Ph: 7305274926 / 9840461152 &nbsp;·&nbsp; GSTIN: <strong>33ARRPJ3902G3ZU</strong>
              </div>
            </div>
          </div>
          <div class="inv-type-badge">RETAIL BILL</div>
        </div>

        <div class="inv-divider"></div>

        <!-- Meta Grid -->
        <div class="inv-meta-grid">
          <div class="inv-meta-block">
            <span class="inv-meta-label">Billed To (Customer Details):</span>
            <div class="inv-cust-name">${_esc((bill.customerName || 'Walk-in Customer').toUpperCase())}</div>
            ${bill.customerPhone ? `<div class="inv-cust-phone">Phone: ${_esc(bill.customerPhone)}</div>` : ''}
            ${(bill.customerAddress || bill.address) ? `<div class="inv-cust-address" style="font-size:0.82rem;color:#475569;margin-top:2px;word-break:break-word;overflow-wrap:break-word">Address: ${_esc(bill.customerAddress || bill.address)}</div>` : ''}
          </div>
          <div class="inv-meta-block inv-meta-right">
            <table class="inv-meta-tbl">
              <tr><td>Invoice No:</td><td><strong>${_esc(bill.billNo)}</strong></td></tr>
              <tr><td>Date:</td><td>${_esc(billDate)}</td></tr>
              <tr><td>Payment Mode:</td><td><strong style="color:#0f172a">${_esc(bill.paymentMode || 'Cash')}</strong></td></tr>
              ${bill.reference ? `<tr><td>Reference:</td><td><strong>${_esc(bill.reference)}</strong></td></tr>` : ''}
            </table>
          </div>
        </div>

        <!-- Line Items Table -->
        <table class="inv-items-table">
          <thead>
            <tr>
              <th class="inv-col-seq txt-center">#</th>
              <th class="inv-col-desc">ITEM DESCRIPTION</th>
              <th class="inv-col-qty txt-center">QTY</th>
              <th class="inv-col-unit txt-center">UNIT</th>
              <th class="inv-col-rate txt-right inv-num-cell">RATE (₹)</th>
              <th class="inv-col-total txt-right inv-num-cell">TOTAL (₹)</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((it, idx) => {
              const name = it.name || it.productName || '—';
              const qty = it.quantity ?? it.qty ?? 0;
              const unit = it.unit || '—';
              const rate = it.rate || 0;
              const total = it.total ?? it.rowTotal ?? (qty * rate);
              const rateFmt = (typeof rate === 'number') ? rate.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : rate;
              const totalFmt = (typeof total === 'number') ? total.toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : total;
              return `
              <tr>
                <td class="txt-center inv-num-cell inv-col-seq">${idx + 1}</td>
                <td class="inv-col-desc">
                  <div class="inv-item-name">${_esc(name)}</div>
                </td>
                <td class="txt-center font-bold inv-num-cell inv-col-qty">${qty}</td>
                <td class="txt-center inv-num-cell inv-col-unit">${_esc(unit)}</td>
                <td class="txt-right inv-num-cell inv-col-rate">${rateFmt}</td>
                <td class="txt-right font-bold inv-num-cell inv-col-total">${totalFmt}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>

        <!-- Bottom Section: Summary & Signatures -->
        <div class="inv-bottom-section">
          <div class="inv-summary-wrap">
            <div class="inv-words-box">
              <span class="words-label">Amount in Words:</span>
              <div class="words-val">${words}</div>
              <div class="inv-terms-note">
                <strong>Terms &amp; Conditions:</strong><br>
                ${(setObj && setObj.footerText) ? _esc(setObj.footerText) : '1. Goods once sold will not be taken back or exchanged.<br>2. Subject to local jurisdiction only.'}
              </div>
            </div>
            <div class="inv-totals-box">
              <table class="inv-totals-tbl">
                <tr>
                  <td class="inv-label-cell">Subtotal:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(bill.subtotal)}</td>
                </tr>
                ${bill.billDiscount > 0 ? `
                <tr>
                  <td class="inv-label-cell">Discount:</td>
                  <td class="txt-right inv-num-cell">- ${fmtINR(bill.billDiscount)}</td>
                </tr>` : ''}
                ${bill.roundOff !== 0 ? `
                <tr>
                  <td class="inv-label-cell">Round Off:</td>
                  <td class="txt-right inv-num-cell">${bill.roundOff > 0 ? '+' : ''}${fmtINR(bill.roundOff)}</td>
                </tr>` : ''}
                <tr class="grand-total-row">
                  <td class="inv-label-cell">Grand Total:</td>
                  <td class="txt-right inv-num-cell">${fmtINR(bill.grandTotal)}</td>
                </tr>
              </table>
            </div>
          </div>

          <div class="inv-footer-sig">
            <div class="sig-block">
              <div class="sig-space"></div>
              <span>Customer Signature</span>
            </div>
            ${_renderQrBlock()}
            <div class="sig-block sig-right">
              <span>For <strong>Sree Vel Murugan Hardware &amp; Tiles</strong></span>
              <div class="sig-space"></div>
              <span>Authorized Signatory</span>
            </div>
          </div>
        </div>
      </div>`;
  }

  /**
   * Open the Invoice Preview Modal for a bill object or billId.
   * @param {object|string} billOrId - Bill record object or bill ID string
   */
  function show(billOrId) {
    let bill = null;
    if (typeof billOrId === 'object' && billOrId !== null) {
      bill = billOrId;
    } else if (typeof DB !== 'undefined') {
      bill = DB.Bills.find(billOrId) || DB.Bills.findByNo(billOrId);
    }

    if (!bill) {
      console.warn('[InvoicePreview] Invoice details not found for:', billOrId);
      return;
    }

    const items = (bill.items && bill.items.length > 0)
      ? bill.items
      : (bill.cartItems || bill.products || (typeof DB !== 'undefined' ? DB.BillItems.forBill(bill.id) : []));
    _renderModal(bill, items);
  }

  function _renderModal(bill, items) {
    const stale = document.getElementById('invoice-modal-overlay');
    if (stale) {
      if (stale._kh) document.removeEventListener('keydown', stale._kh);
      if (stale._bp) window.removeEventListener('beforeprint', stale._bp);
      if (stale._ap) window.removeEventListener('afterprint', stale._ap);
      if (stale._prevTitle !== undefined) {
        document.title = stale._prevTitle;
        delete stale._prevTitle;
      }
      stale.remove();
    }

    const isGst = bill.billType !== 'normal';
    const setObj = (typeof DB !== 'undefined') ? DB.Settings.get() : {};
    const copies = getCopyDesignations(bill);
    const pdfTitle = getSuggestedPdfTitle(bill);
    const pdfFilename = getPdfFilename(bill);

    const copiesHtml = isGst
      ? copies.map((label, idx) => _renderGstCopy(bill, items, label, setObj, idx, copies.length)).join('')
      : _renderRetailCopy(bill, items, setObj);

    const docClass = `invoice-document${copies.length > 1 ? ' inv-doc-multi' : ''}${isGst ? ' inv-doc-gst' : ' inv-doc-retail'}`;
    const copyHint = (isGst && copies.length > 1)
      ? `<span class="inv-copy-count-pill print-hide">${copies.length} A4 Print Copies</span>`
      : '';

    const overlay = document.createElement('div');
    overlay.id = 'invoice-modal-overlay';
    overlay.className = 'invoice-modal-overlay';

    overlay.innerHTML = /* html */`
      <div class="invoice-modal-container">

        <!-- Toolbar (screen only) -->
        <div class="invoice-toolbar print-hide">
          <div class="invoice-toolbar-title">
            <span>📄 Invoice Preview</span>
            <span class="inv-no-pill">${_esc(bill.billNo)}</span>
            ${copyHint}
          </div>
          <div class="invoice-toolbar-actions">
            ${(bill && bill.id && bill.id !== 'PREVIEW') ? `
            <button class="inv-btn" id="inv-btn-manage-bill" style="background:rgba(255,255,255,0.14);color:#fff;border:1px solid rgba(255,255,255,0.28)">
              🏷️ Ref / Bill No.
            </button>` : ''}
            <button class="inv-btn" id="inv-btn-edit-bill" style="background:#f59e0b;color:#0f172a;border:none;font-weight:700">
              ✏️ Edit Bill
            </button>
            <button class="inv-btn inv-btn-print" id="inv-btn-print">
              🖨️ Print Invoice
            </button>
            <button class="inv-btn inv-btn-pdf" id="inv-btn-pdf">
              📄 Download PDF
            </button>
            <button class="inv-btn inv-btn-close" id="inv-btn-close">
              ✕ Close
            </button>
          </div>
        </div>

        <!-- Printable Document Area -->
        <div class="inv-print-hint print-hide">
          <span>Print Tip: Use <strong>A4</strong> · <strong>Portrait</strong> · Scale <strong>Default (100%)</strong> and uncheck <strong>Headers and footers</strong> in Chrome Print for clean multi-copy invoices.</span>
        </div>
        <div class="${docClass}" id="invoice-preview" data-bill-no="${_esc(bill.billNo || '')}" data-bill-type="${isGst ? 'gst' : 'normal'}" data-pdf-title="${_esc(pdfTitle)}" data-pdf-filename="${_esc(pdfFilename)}">
          ${copiesHtml}
        </div><!-- /printable-invoice -->

      </div>
    `;

    document.body.appendChild(overlay);

    const bp = () => {
      if (overlay._prevTitle === undefined) overlay._prevTitle = document.title;
      document.title = pdfTitle;
    };
    const ap = () => {
      if (overlay._prevTitle !== undefined) {
        document.title = overlay._prevTitle;
        delete overlay._prevTitle;
      }
    };
    window.addEventListener('beforeprint', bp);
    window.addEventListener('afterprint', ap);
    overlay._bp = bp;
    overlay._ap = ap;
    overlay._pdfTitle = pdfTitle;

    /* Event Handlers */
    const closeFn = () => {
      if (overlay._kh) document.removeEventListener('keydown', overlay._kh);
      if (overlay._bp) window.removeEventListener('beforeprint', overlay._bp);
      if (overlay._ap) window.removeEventListener('afterprint', overlay._ap);
      ap();
      overlay.remove();
    };

    document.getElementById('inv-btn-close')?.addEventListener('click', closeFn);
    document.getElementById('inv-btn-manage-bill')?.addEventListener('click', () => {
      if (typeof openBillManagementModal === 'function' && bill && bill.id) {
        openBillManagementModal(bill.id, (updatedBill) => {
          show(updatedBill || bill.id);
        });
      }
    });
    document.getElementById('inv-btn-edit-bill')?.addEventListener('click', () => {
      closeFn();
      const no = bill ? (bill.billNo || bill.invoiceNo || bill.id) : null;
      if (no) {
        localStorage.setItem('editingInvoiceId', no);
      }
      if (window.location.hash === '#billing' && typeof BillingPage !== 'undefined' && typeof BillingPage.loadBillForEdit === 'function' && no) {
        BillingPage.loadBillForEdit(no);
      } else {
        window.location.hash = 'billing';
      }
    });
    document.getElementById('inv-btn-print')?.addEventListener('click', () => printInvoice());
    document.getElementById('inv-btn-pdf')?.addEventListener('click', () => printInvoice());

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeFn();
    });

    const kh = (e) => { if (e.key === 'Escape') closeFn(); };
    document.addEventListener('keydown', kh);
    overlay._kh = kh;
  }

  /* Legacy mount compatibility */
  function mount(container) {
    // No-op
  }

  return {
    show,
    mount,
    getCopyDesignations,
    paginateGstRows,
    sanitizeFilenamePart,
    getSuggestedPdfTitle,
    getPdfFilename,
    TAX_NOTE_EXCLUSIVE,
    TAX_NOTE_INCLUSIVE,
  };
})();
