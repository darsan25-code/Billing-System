/**
 * Products.js – Product Management Page
 *
 * Sree Vel Murugan Hardware and Tiles – Billing System
 */

const ProductsPage = (() => {

  /* ── State ───────────────────────────────────────────────────── */
  let _searchQuery = '';
  let _selectedId  = null;
  let _selectedIds = new Set();

  /* ── Constants ──────────────────────────────────────────────── */
  const CATEGORIES = [
    'Cement', 'Tiles', 'Bricks', 'Sand & Aggregates',
    'Steel & Iron', 'Hardware', 'Plumbing', 'Electrical',
    'Paint', 'Tools', 'Sanitaryware', 'Adhesives & Chemicals', 'Other'
  ];

  const UNITS = [
    'Metre', 'Piece', 'Box', 'Bag', 'Kg', 'Sqft', 'Meter',
    'Sq. Feet', 'Sq. Meter', 'Bundle', 'Liter', 'Litre', 'Set', 'Ton', 'Quintal', 'Roll', 'Pack', 'Unit', 'Nos'
  ];

  const GST_RATES = [0, 5, 12, 18, 28];

  /* ── Helpers ─────────────────────────────────────────────────── */
  const _$ = (id) => document.getElementById(id);
  const _esc = (s) => String(s || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /* ── Toast Notification ──────────────────────────────────────── */
  let _toastTimer = null;
  function _showToast(msg, type = 'success', ms = 2000) {
    let t = document.getElementById('prod-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'prod-toast';
      t.className = 'billing-toast';
      t.innerHTML = '<span class="toast-msg"></span>';
      document.body.appendChild(t);
    }
    t.className = `billing-toast billing-toast-${type}`;
    t.querySelector('.toast-msg').textContent = msg;
    clearTimeout(_toastTimer);
    requestAnimationFrame(() => t.classList.add('billing-toast-visible'));
    _toastTimer = setTimeout(() => t.classList.remove('billing-toast-visible'), ms);
  }

  if (typeof window !== 'undefined') {
    window.showToast = _showToast;
  }

  /* ── Stock Level Indicator Badge ────────────────────────────── */
  function _stockBadge(p) {
    const stock    = parseFloat(p.stock) || 0;
    const minStock = parseFloat(p.minStock) || 10;

    if (stock <= 0) {
      return `<span class="stock-badge stock-crit" style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;padding:3px 8px;border-radius:12px;font-size:0.75rem;font-weight:600;">🔴 Out of Stock</span>`;
    }
    if (stock <= minStock) {
      return `<span class="stock-badge stock-low" style="background:#fef3c7;color:#92400e;border:1px solid #fcd34d;padding:3px 8px;border-radius:12px;font-size:0.75rem;font-weight:600;">🟡 Low Stock</span>`;
    }
    return `<span class="stock-badge stock-ok" style="background:#dcfce7;color:#166534;border:1px solid #86efac;padding:3px 8px;border-radius:12px;font-size:0.75rem;font-weight:600;">🟢 In Stock</span>`;
  }

  /* ── Multi-field Search Filter ──────────────────────────────── */
  function _getProducts() {
    const all = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.all() : [];
    if (!_searchQuery) return all;
    const q = _searchQuery.toLowerCase().trim();
    return all.filter(p =>
      (p.name     || '').toLowerCase().includes(q) ||
      (p.id       || '').toLowerCase().includes(q) ||
      (p.model    || '').toLowerCase().includes(q) ||
      (p.brand    || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q) ||
      String(p.hsn || '').toLowerCase().includes(q)
    );
  }

  /* ── Row Selection ──────────────────────────────────────────── */
  function _selectRow(id) {
    document.querySelectorAll('.prod-row-selected').forEach(r => r.classList.remove('prod-row-selected'));
    if (!id) { _selectedId = null; return; }
    const tr = document.querySelector(`tr[data-prod-id="${id}"]`);
    if (tr) tr.classList.add('prod-row-selected');
    _selectedId = id;
  }

  function _syncSelectionUI(visibleProducts = null) {
    const allProducts = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.all() : [];
    const activeIds = new Set(allProducts.map(p => String(p.id)));
    for (const sid of Array.from(_selectedIds)) {
      if (!activeIds.has(String(sid))) _selectedIds.delete(sid);
    }

    const visible = visibleProducts || _getProducts();
    const selectAllEl = _$('prod-select-all');
    if (selectAllEl) {
      const visibleIds = visible.map(p => String(p.id));
      const selectedVisible = visibleIds.filter(id => _selectedIds.has(id)).length;
      selectAllEl.checked = visibleIds.length > 0 && selectedVisible === visibleIds.length;
      selectAllEl.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.length;
      selectAllEl.disabled = visibleIds.length === 0;
    }

    const countEl = _$('prod-selected-count');
    if (countEl) {
      countEl.textContent = `${_selectedIds.size} selected`;
    }

    const bulkWrap = _$('prod-bulk-actions');
    if (bulkWrap) {
      bulkWrap.classList.toggle('has-selection', _selectedIds.size > 0);
    }

    const delSelectedBtn = _$('btn-delete-selected');
    if (delSelectedBtn) {
      delSelectedBtn.disabled = _selectedIds.size === 0;
      delSelectedBtn.textContent = _selectedIds.size > 0
        ? `🗑️ Delete Selected (${_selectedIds.size})`
        : '🗑️ Delete Selected';
    }

    document.querySelectorAll('.prod-row').forEach(tr => {
      const pid = tr.dataset.prodId;
      const checked = pid ? _selectedIds.has(String(pid)) : false;
      tr.classList.toggle('prod-row-checked', checked);
      const cb = tr.querySelector('.prod-row-checkbox');
      if (cb) cb.checked = checked;
    });
  }

  function _syncSearchResults() {
    if (typeof ProductSearch !== 'undefined' && typeof ProductSearch.setProducts === 'function' && typeof DB !== 'undefined' && DB.Products) {
      ProductSearch.setProducts(DB.Products.all());
    }
  }

  /* ══════════════════════════════════════════════════════════════
     RENDER TABLE
     ══════════════════════════════════════════════════════════════ */
  function _renderTable() {
    const tbody = _$('prod-table-body');
    if (!tbody) return;

    const allProducts = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.all() : [];
    const products    = _getProducts();

    /* Calculate stats for header bar */
    const totalProducts = allProducts.length;
    const totalStock    = allProducts.reduce((sum, p) => sum + (parseFloat(p.stock) || 0), 0);
    const lowStockCount = allProducts.filter(p => {
      const s   = parseFloat(p.stock) || 0;
      const min = parseFloat(p.minStock) || 10;
      return s <= min;
    }).length;

    const setElText = (id, val) => { const el = _$(id); if (el) el.textContent = String(val); };
    setElText('stat-total-products', totalProducts);
    setElText('stat-total-stock', totalStock.toLocaleString('en-IN'));
    setElText('stat-low-stock', lowStockCount);

    const pill = _$('prod-count-pill');
    if (pill) pill.textContent = `${totalProducts} product${totalProducts !== 1 ? 's' : ''}`;

    if (products.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="15" style="text-align:center;padding:40px 16px;color:#64748b;">
            <div style="font-size:1.1rem;font-weight:600;margin-bottom:6px;">
              ${_searchQuery ? `No products match "${_esc(_searchQuery)}"` : 'No products in catalogue'}
            </div>
            <div style="font-size:0.85rem;color:#94a3b8;">
              ${_searchQuery ? 'Try searching by Product Name, Code, Model, Brand, Category, or HSN.' : 'Press F3 or click "+ Add Product" to add your first product.'}
            </div>
          </td>
        </tr>`;
      _syncSelectionUI(products);
      return;
    }

    tbody.innerHTML = products.map(p => {
      const hasSell = p.rate !== null && p.rate !== undefined && p.rate !== '' && !isNaN(Number(p.rate));
      const hasBuy  = p.purchasePrice !== null && p.purchasePrice !== undefined && p.purchasePrice !== '' && !isNaN(Number(p.purchasePrice));
      const hasGst  = p.gst !== null && p.gst !== undefined && p.gst !== '' && !isNaN(Number(p.gst));
      const isChecked = _selectedIds.has(String(p.id));
      const sellHtml = hasSell
        ? `₹ ${Number(p.rate).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : `<span style="color:#b45309;font-size:0.75rem;font-weight:700">Not set</span>`;
      const buyHtml = hasBuy
        ? `₹ ${Number(p.purchasePrice).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : `<span style="color:#94a3b8;font-size:0.75rem">—</span>`;
      const gstHtml = hasGst ? `${p.gst}%` : `<span style="color:#94a3b8">—</span>`;

      return `
        <tr class="prod-row ${p.id === _selectedId ? 'prod-row-selected' : ''} ${isChecked ? 'prod-row-checked' : ''}" data-prod-id="${_esc(p.id)}">
          <td class="prod-chk-cell" style="text-align:center;">
            <input type="checkbox" class="prod-row-checkbox" data-id="${_esc(p.id)}" ${isChecked ? 'checked' : ''} aria-label="Select ${_esc(p.name)}" />
          </td>
          <td><span style="background:#e2e8f0;padding:2px 8px;border-radius:4px;font-family:monospace;font-weight:600;font-size:0.82rem;">${_esc(p.id)}</span></td>
          <td style="font-weight:600;color:#0f172a;">${_esc(p.name)}</td>
          <td>${_esc(p.model || '—')}</td>
          <td>${_esc(p.brand || '—')}</td>
          <td><span style="background:#f1f5f9;border:1px solid #cbd5e1;padding:2px 8px;border-radius:6px;font-size:0.8rem;">${_esc(p.category || '—')}</span></td>
          <td>${_esc(p.hsn || '—')}</td>
          <td>${_esc(p.unit || '—')}</td>
          <td style="text-align:right;">${buyHtml}</td>
          <td style="text-align:right;font-weight:600;color:#0f172a;">${sellHtml}</td>
          <td style="text-align:center;">${gstHtml}</td>
          <td style="text-align:right;font-weight:600;">${p.stock ?? 0}</td>
          <td style="text-align:right;color:#64748b;">${p.minStock ?? 10}</td>
          <td style="text-align:center;">${_stockBadge(p)}</td>
          <td style="text-align:center;">
            <div style="display:inline-flex;gap:6px;">
              <button class="action-btn action-edit" data-id="${_esc(p.id)}" title="Edit product (F4)"
                style="background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;padding:4px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;font-weight:600;">
                ✏️ Edit
              </button>
              <button class="action-btn action-delete" data-id="${_esc(p.id)}" title="Delete product (Del)"
                style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;padding:4px 10px;border-radius:6px;cursor:pointer;font-size:0.8rem;font-weight:600;">
                🗑️ Delete
              </button>
            </div>
          </td>
        </tr>`;
    }).join('');

    _syncSelectionUI(products);

    /* Table rows and action buttons are handled via event delegation in render() */
  }

  /* ══════════════════════════════════════════════════════════════
     DELETE / ARCHIVE PRODUCT CONFIRMATION MODALS (SINGLE & BULK)
     ══════════════════════════════════════════════════════════════ */
  function _confirmDelete(id) {
    const p = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.find(id) : null;
    const name = p?.name || 'this product';
    const isRef = (typeof DB !== 'undefined' && DB.Products?.isReferencedByBills) ? DB.Products.isReferencedByBills(id) : false;

    const stale = _$('prod-confirm-modal');
    if (stale) stale.remove();

    const overlay = document.createElement('div');
    overlay.id = 'prod-confirm-modal';
    overlay.className = 'prod-modal-overlay';
    overlay.innerHTML = `
      <div class="prod-modal" style="max-width:420px;padding:24px;border-radius:12px;background:#fff;box-shadow:0 10px 25px rgba(0,0,0,0.2);">
        <h3 style="margin-top:0;margin-bottom:12px;font-size:1.15rem;color:#0f172a;">⚠️ ${isRef ? 'Archive Product?' : 'Delete Product?'}</h3>
        <p style="margin-bottom:12px;color:#475569;font-size:0.9rem;line-height:1.4;">
          Are you sure you want to delete <strong>"${_esc(name)}"</strong> (${_esc(id)})?
        </p>
        ${isRef ? `<p style="margin-bottom:18px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;color:#92400e;font-size:0.82rem;line-height:1.4;">
          <strong>Historical Bill Protection:</strong> This product appears on saved invoices, so it will be archived (hidden from catalogue &amp; billing search) while keeping all historical invoice and audit records intact.
        </p>` : ''}
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">
          <button id="btn-cancel-delete" style="padding:8px 16px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-weight:600;">Cancel</button>
          <button id="btn-confirm-delete" style="padding:8px 16px;border-radius:6px;border:none;background:#ef4444;color:#fff;cursor:pointer;font-weight:600;">${isRef ? 'Archive Product' : 'Delete'}</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeConfirm = () => overlay.remove();

    _$('btn-cancel-delete')?.addEventListener('click', closeConfirm);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeConfirm(); });

    _$('btn-confirm-delete')?.addEventListener('click', () => {
      let res = { success: true, archivedCount: 0, deletedCount: 1 };
      if (typeof DB !== 'undefined' && DB.Products) {
        res = DB.Products.removeBulk ? DB.Products.removeBulk([id]) : (DB.Products.remove(id) || res);
      }
      if (!res || res.success === false) {
        _showToast(res?.error || 'Could not delete product', 'error', 2800);
        return;
      }
      _selectedIds.delete(String(id));
      if (_selectedId === id) _selectedId = null;
      closeConfirm();
      _syncSearchResults();
      _showToast(res.archivedCount > 0 ? 'Product archived (historical bills preserved)' : 'Product deleted successfully', 'success', 2200);
      _renderTable();
      _$('prod-search-input')?.focus();
    });
  }

  function _confirmBulkDelete(ids) {
    const cleanIds = Array.from(new Set((ids || []).map(x => String(x)).filter(Boolean)));
    if (cleanIds.length === 0) return;

    const allProds = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.all() : [];
    const prodMap = new Map(allProds.map(p => [String(p.id), p]));
    const selectedItems = cleanIds.map(id => prodMap.get(id)).filter(Boolean);
    if (selectedItems.length === 0) return;

    let refCount = 0;
    selectedItems.forEach(p => {
      if (typeof DB !== 'undefined' && DB.Products?.isReferencedByBills && DB.Products.isReferencedByBills(p.id)) {
        refCount++;
      }
    });
    const unrefCount = selectedItems.length - refCount;

    const stale = _$('prod-confirm-modal');
    if (stale) stale.remove();

    const previewNames = selectedItems.slice(0, 4).map(p => `<li>${_esc(p.name)} <span style="color:#64748b;font-family:monospace">(${_esc(p.id)})</span></li>`).join('');
    const moreText = selectedItems.length > 4 ? `<li>…and ${selectedItems.length - 4} more product(s)</li>` : '';

    const overlay = document.createElement('div');
    overlay.id = 'prod-confirm-modal';
    overlay.className = 'prod-modal-overlay';
    overlay.innerHTML = `
      <div class="prod-modal" style="max-width:460px;padding:24px;border-radius:12px;background:#fff;box-shadow:0 10px 25px rgba(0,0,0,0.2);">
        <h3 style="margin-top:0;margin-bottom:10px;font-size:1.15rem;color:#0f172a;">⚠️ Delete ${selectedItems.length} Selected Product${selectedItems.length !== 1 ? 's' : ''}?</h3>
        <p style="margin-bottom:10px;color:#475569;font-size:0.9rem;line-height:1.4;">
          You have selected <strong>${selectedItems.length} product${selectedItems.length !== 1 ? 's' : ''}</strong> for removal:
        </p>
        <ul style="margin:0 0 12px 18px;padding:0;color:#334155;font-size:0.84rem;line-height:1.5;">
          ${previewNames}
          ${moreText}
        </ul>
        ${refCount > 0 ? `<div style="margin-bottom:16px;padding:10px 12px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;color:#92400e;font-size:0.82rem;line-height:1.4;">
          <strong>Historical Data Protection:</strong> ${refCount} selected product${refCount !== 1 ? 's are' : ' is'} referenced by saved bills and will be <strong>archived</strong> safely (invoice &amp; stock history preserved)${unrefCount > 0 ? `; ${unrefCount} unreferenced product${unrefCount !== 1 ? 's' : ''} will be deleted` : ''}.
        </div>` : ''}
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;">
          <button id="btn-cancel-delete" style="padding:8px 16px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-weight:600;">Cancel</button>
          <button id="btn-confirm-delete" style="padding:8px 16px;border-radius:6px;border:none;background:#ef4444;color:#fff;cursor:pointer;font-weight:600;">Confirm Delete (${selectedItems.length})</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeConfirm = () => overlay.remove();
    _$('btn-cancel-delete')?.addEventListener('click', closeConfirm);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeConfirm(); });

    _$('btn-confirm-delete')?.addEventListener('click', () => {
      if (typeof DB === 'undefined' || !DB.Products?.removeBulk) {
        closeConfirm();
        _showToast('Bulk deletion API unavailable', 'error', 2600);
        return;
      }
      const res = DB.Products.removeBulk(cleanIds);
      if (!res || !res.success) {
        closeConfirm();
        _showToast(res?.error || 'Bulk delete failed — changes rolled back', 'error', 3000);
        return;
      }

      cleanIds.forEach(cid => {
        _selectedIds.delete(cid);
        if (String(_selectedId) === cid) _selectedId = null;
      });
      closeConfirm();
      _syncSearchResults();
      _renderTable();

      const parts = [];
      if (res.deletedCount > 0) parts.push(`${res.deletedCount} deleted`);
      if (res.archivedCount > 0) parts.push(`${res.archivedCount} archived (historical bills preserved)`);
      _showToast(parts.length ? `✅ ${parts.join(', ')}` : 'Products updated', 'success', 3000);
      _$('prod-search-input')?.focus();
    });
  }

  function _confirmFixPipeUnits() {
    if (typeof DB === 'undefined' || !DB.Products?.fixPipeUnitsToMetre) {
      _showToast('Pipe unit correction helper unavailable', 'error', 2400);
      return;
    }
    const preview = DB.Products.fixPipeUnitsToMetre({ dryRun: true, includeArchived: false });
    if (!preview.success || preview.count === 0) {
      _showToast('All pipe products already use the "Metre" unit.', 'info', 2500);
      return;
    }

    const stale = _$('prod-confirm-modal');
    if (stale) stale.remove();

    const listHtml = preview.matches.slice(0, 6).map(m =>
      `<li>${_esc(m.name)} <span style="color:#64748b">(${_esc(m.oldUnit)} → <strong>Metre</strong>)</span></li>`
    ).join('');
    const extraHtml = preview.count > 6 ? `<li>…and ${preview.count - 6} more pipe product(s)</li>` : '';

    const overlay = document.createElement('div');
    overlay.id = 'prod-confirm-modal';
    overlay.className = 'prod-modal-overlay';
    overlay.innerHTML = `
      <div class="prod-modal" style="max-width:460px;padding:24px;border-radius:12px;background:#fff;box-shadow:0 10px 25px rgba(0,0,0,0.2);">
        <h3 style="margin-top:0;margin-bottom:10px;font-size:1.12rem;color:#0f172a;">📏 Update ${preview.count} Pipe Unit${preview.count !== 1 ? 's' : ''} to Metre?</h3>
        <p style="margin-bottom:10px;color:#475569;font-size:0.88rem;line-height:1.4;">
          The following pipe products currently use an incorrect unit and will be updated to <strong>Metre</strong>:
        </p>
        <ul style="margin:0 0 12px 18px;padding:0;color:#334155;font-size:0.82rem;line-height:1.5;">
          ${listHtml}
          ${extraHtml}
        </ul>
        <p style="margin-bottom:16px;padding:9px 11px;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;color:#166534;font-size:0.8rem;">
          Selling prices, purchase prices, stock quantities, HSN, GST, fittings, and historical bills remain completely unchanged.
        </p>
        <div style="display:flex;justify-content:flex-end;gap:10px;">
          <button id="btn-cancel-delete" style="padding:8px 16px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;cursor:pointer;font-weight:600;">Cancel</button>
          <button id="btn-confirm-pipe-fix" style="padding:8px 16px;border-radius:6px;border:none;background:#0f172a;color:#f59e0b;cursor:pointer;font-weight:700;">Update to Metre (${preview.count})</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);
    const closeFn = () => overlay.remove();
    _$('btn-cancel-delete')?.addEventListener('click', closeFn);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeFn(); });
    _$('btn-confirm-pipe-fix')?.addEventListener('click', () => {
      const res = DB.Products.fixPipeUnitsToMetre({ includeArchived: false });
      closeFn();
      if (res && res.success) {
        _syncSearchResults();
        _renderTable();
        _showToast(`✅ Updated ${res.correctedCount} pipe product(s) to Metre`, 'success', 2800);
      } else {
        _showToast(res?.error || 'Failed to update pipe units', 'error', 2800);
      }
    });
  }

  /* ══════════════════════════════════════════════════════════════
     ADD / EDIT PRODUCT MODAL
     ══════════════════════════════════════════════════════════════ */
  function _openModal(editId = null) {
    const p = (editId && typeof DB !== 'undefined' && DB.Products) ? DB.Products.find(editId) : null;

    const catOpts = CATEGORIES.map(c =>
      `<option value="${_esc(c)}" ${p?.category === c ? 'selected' : ''}>${_esc(c)}</option>`).join('');
    const unitList = (p?.unit && !UNITS.includes(p.unit)) ? [p.unit, ...UNITS] : UNITS;
    const unitOpts = unitList.map(u =>
      `<option value="${_esc(u)}" ${p?.unit === u ? 'selected' : ''}>${_esc(u)}</option>`).join('');
    const hasExistingGst = p?.gst !== null && p?.gst !== undefined && p?.gst !== '' && !isNaN(Number(p?.gst));
    const gstList = (hasExistingGst && !GST_RATES.includes(Number(p.gst))) ? [...GST_RATES, Number(p.gst)] : GST_RATES;
    const gstOpts = gstList.map(r =>
      `<option value="${r}" ${hasExistingGst && Number(p.gst) === r ? 'selected' : ''}>${r}%</option>`).join('');

    const overlay = document.createElement('div');
    overlay.id = 'prod-modal-overlay';
    overlay.className = 'prod-modal-overlay';

    overlay.innerHTML = `
      <div class="prod-modal" role="dialog" aria-modal="true">
        <div class="prod-modal-header">
          <h2>${editId ? '✏️ Edit Product' : '📦 Add New Product'}</h2>
          <button class="modal-close-btn" id="modal-close-btn" aria-label="Close">✕</button>
        </div>

        <div class="prod-modal-body">
          <form id="prod-form" novalidate autocomplete="off">
            <div class="modal-section-title">📋 Product Details</div>

            <div class="form-row form-row-full">
              <div class="form-field">
                <label for="pf-name">Product Name <span class="req" style="color:#ef4444;">*</span></label>
                <input id="pf-name" type="text" placeholder="e.g. Portland Cement 50 kg / Vitrified Floor Tile 2x2" value="${_esc(p?.name || '')}" />
              </div>
            </div>

            <div class="form-row">
              <div class="form-field">
                <label for="pf-model">Model Name</label>
                <input id="pf-model" type="text" placeholder="e.g. OPC 53 Grade" value="${_esc(p?.model || '')}" />
              </div>
              <div class="form-field">
                <label for="pf-brand">Brand</label>
                <input id="pf-brand" type="text" placeholder="e.g. Ultratech, Kajaria" value="${_esc(p?.brand || '')}" />
              </div>
            </div>

            <div class="form-row">
              <div class="form-field">
                <label for="pf-category">Category</label>
                <select id="pf-category">
                  <option value="">Select category…</option>
                  ${catOpts}
                </select>
              </div>
              <div class="form-field">
                <label for="pf-hsn">HSN Code <span class="req" style="color:#ef4444;">*</span></label>
                <input id="pf-hsn" type="text" placeholder="e.g. 2523 / 6907" value="${_esc(p?.hsn || '')}" />
              </div>
            </div>

            <div class="modal-section-title">💰 Pricing &amp; GST</div>

            <div class="form-row form-row-3">
              <div class="form-field">
                <label for="pf-unit">Unit <span class="req" style="color:#ef4444;">*</span></label>
                <select id="pf-unit">
                  <option value="">Select unit…</option>
                  ${unitOpts}
                </select>
              </div>
              <div class="form-field">
                <label for="pf-gst">GST Percentage</label>
                <select id="pf-gst">
                  <option value="" ${!hasExistingGst ? 'selected' : ''}>Not set…</option>
                  ${gstOpts}
                </select>
              </div>
              <div class="form-field">
                <label for="pf-purchase">Purchase Price (₹)</label>
                <input id="pf-purchase" type="number" min="0" step="0.01" placeholder="Not set" value="${p?.purchasePrice ?? ''}" />
              </div>
            </div>

            <div class="form-row">
              <div class="form-field">
                <label for="pf-price">Selling Price (₹) <span class="req" style="color:#ef4444;">*</span></label>
                <input id="pf-price" type="number" min="0.01" step="0.01" placeholder="Not set" value="${p?.rate ?? ''}" />
              </div>
            </div>

            <div class="modal-section-title">📦 Inventory &amp; Stock Levels</div>

            <div class="form-row">
              <div class="form-field">
                <label for="pf-stock">${editId ? 'Current Stock' : 'Opening Stock'}</label>
                <input id="pf-stock" type="number" min="0" step="1" placeholder="0" value="${p?.stock ?? 0}" />
              </div>
              <div class="form-field">
                <label for="pf-minstock">Minimum Stock (Low Stock Alert)</label>
                <input id="pf-minstock" type="number" min="0" step="1" placeholder="10" value="${p?.minStock ?? 10}" />
              </div>
            </div>
          </form>
        </div>

        <div class="prod-modal-footer">
          <button class="modal-btn modal-btn-cancel" id="modal-cancel-btn">Cancel</button>
          <button class="modal-btn modal-btn-save" id="saveProductBtn">
            ${editId ? '✔ Update Product' : '＋ Save Product'}
          </button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    /* Real-time input validation to clear red borders on typing */
    const nameInp = _$('pf-name');
    nameInp?.addEventListener('input', () => {
      if ((nameInp.value || '').trim().length >= 2) {
        nameInp.classList.remove('pf-invalid');
        const err = nameInp.closest('.form-field')?.querySelector('.pf-error');
        if (err) err.remove();
      }
    });

    ['pf-hsn', 'pf-unit', 'pf-price', 'pf-stock'].forEach(id => {
      const inp = _$(id);
      inp?.addEventListener('input', () => {
        inp.classList.remove('pf-invalid');
        const err = inp.closest('.form-field')?.querySelector('.pf-error');
        if (err) err.remove();
      });
    });

    function saveProduct(e) {
      if (e && e.preventDefault) e.preventDefault();
      _saveProduct(editId);
    }

    function initializeProductModalEvents() {
      _$('saveProductBtn')?.addEventListener('click', saveProduct);
      _$('modal-close-btn')?.addEventListener('click', _closeModal);
      _$('modal-cancel-btn')?.addEventListener('click', _closeModal);
    }

    initializeProductModalEvents();

    overlay.addEventListener('click', (e) => { if (e.target === overlay) _closeModal(); });
    overlay._kh = (e) => { if (e.key === 'Escape') _closeModal(); };
    document.addEventListener('keydown', overlay._kh);

    _$('prod-form')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
        e.preventDefault();
        saveProduct(e);
      }
    });

    setTimeout(() => _$('pf-name')?.focus(), 80);
  }

  function _closeModal() {
    const ov = _$('prod-modal-overlay');
    if (!ov) return;
    if (ov._kh) document.removeEventListener('keydown', ov._kh);
    ov.style.opacity    = '0';
    ov.style.transition = 'opacity 0.15s';
    setTimeout(() => ov.remove(), 160);
  }

  /* ── Save / Update Product ───────────────────────────────────── */
  function _saveProduct(editId = null) {
    if (typeof DB === 'undefined' || !DB.Products) {
      _showToast('⚠️ Database not ready', 'error');
      return;
    }

    const nameVal      = (_$('pf-name')?.value     || '').trim();
    const model        = (_$('pf-model')?.value    || '').trim();
    const brand        = (_$('pf-brand')?.value    || '').trim();
    const category     = _$('pf-category')?.value  || '';
    const hsnVal       = (_$('pf-hsn')?.value      || '').trim();
    const unitVal      = _$('pf-unit')?.value      || '';
    const gstRaw       = _$('pf-gst')?.value;
    const gst          = (gstRaw === '' || gstRaw === null || gstRaw === undefined) ? null : parseFloat(gstRaw);
    const purchaseRaw  = _$('pf-purchase')?.value;
    const purchasePrice= (purchaseRaw === '' || purchaseRaw === null || purchaseRaw === undefined) ? null : parseFloat(purchaseRaw);
    const priceRaw     = _$('pf-price')?.value;
    const stockRaw     = _$('pf-stock')?.value;
    const rate         = (priceRaw === '' || priceRaw === null || priceRaw === undefined) ? null : parseFloat(priceRaw);
    const stock        = parseFloat(stockRaw);
    const minStock     = parseFloat(_$('pf-minstock')?.value) || 10;

    /* Validation */
    const errs = [];
    if (!nameVal || nameVal.length < 2) {
      errs.push({ id: 'pf-name', msg: 'Product name minimum 2 characters required' });
    }
    if (!editId) {
      if (!hsnVal) {
        errs.push({ id: 'pf-hsn', msg: 'HSN code is required' });
      }
      if (!priceRaw || isNaN(rate) || rate <= 0) {
        errs.push({ id: 'pf-price', msg: 'Selling price is required' });
      }
      if (!unitVal) {
        errs.push({ id: 'pf-unit', msg: 'Unit is required' });
      }
    } else {
      if (priceRaw !== '' && priceRaw !== null && (isNaN(rate) || rate < 0)) {
        errs.push({ id: 'pf-price', msg: 'Selling price must be 0 or greater' });
      }
      if (purchaseRaw !== '' && purchaseRaw !== null && (isNaN(purchasePrice) || purchasePrice < 0)) {
        errs.push({ id: 'pf-purchase', msg: 'Purchase price must be 0 or greater' });
      }
    }
    if (stockRaw === '' || stockRaw === null || stockRaw === undefined || isNaN(stock)) {
      errs.push({ id: 'pf-stock', msg: 'Opening stock is required' });
    }

    document.querySelectorAll('.pf-error').forEach(el => el.remove());
    document.querySelectorAll('.pf-invalid').forEach(el => el.classList.remove('pf-invalid'));

    if (errs.length > 0) {
      errs.forEach(e => {
        const inp = _$(e.id);
        if (!inp) return;
        inp.classList.add('pf-invalid');
        const el = document.createElement('div');
        el.className   = 'pf-error';
        el.textContent = e.msg;
        inp.closest('.form-field')?.appendChild(el);
      });
      _showToast("❌ Please fill all required fields", 'error', 2000);
      _$(errs[0].id)?.focus();
      return;
    }

    const data = {
      name:          nameVal,
      model:         model,
      brand:         brand,
      category:      category,
      hsn:           hsnVal,
      unit:          unitVal,
      gst:           gst,
      purchasePrice: purchasePrice,
      rate:          rate,
      stock:         stock,
      minStock:      minStock
    };

    if (editId) {
      DB.Products.update(editId, data);
      _showToast("Product updated successfully", "success", 2000);
    } else {
      DB.Products.insert(data);
      _showToast("Product saved successfully", "success", 2000);
    }

    _closeModal();
    _syncSearchResults();
    _renderTable();
    setTimeout(() => _$('prod-search-input')?.focus(), 180);
  }

  /* ══════════════════════════════════════════════════════════════
     HTML BUILDER
     ══════════════════════════════════════════════════════════════ */
  function _buildHTML() {
    return `
      <!-- HEADER BAR -->
      <div class="prod-header-bar">
        <div class="prod-header-left">
          <div class="prod-header-title">
            <h1>📦 Products Catalogue</h1>
            <p>Sree Vel Murugan Hardware &amp; Tiles</p>
          </div>
        </div>
        <div class="prod-header-right">
          <span class="prod-count-pill" id="prod-count-pill">— products</span>
          <button class="qa-btn qa-btn-secondary" id="btn-fix-pipe-units" title="Correct any existing pipe products to Metre unit" style="padding:8px 12px;border-radius:8px;border:1.5px solid #cbd5e1;background:#ffffff;color:#0f172a;font-weight:700;cursor:pointer">
            📏 Fix Pipe Units
          </button>
          <button class="qa-btn qa-btn-secondary" id="btn-import-products" style="padding:8px 14px;border-radius:8px;border:1.5px solid #cbd5e1;background:#ffffff;color:#0f172a;font-weight:700;cursor:pointer">
            📥 Import Products
          </button>
          <button class="btn-add-product" id="btn-add-product">
            ＋ Add Product
            <span class="btn-shortcut-tag">[F3]</span>
          </button>
        </div>
      </div>

      <!-- DASHBOARD STATS BAR -->
      <div class="prod-stats-bar">
        <div class="prod-stat-item">
          <span class="stat-num" id="stat-total-products">0</span> Total Products
        </div>
        <div class="prod-stat-item stat-ok">
          <span class="stat-num" id="stat-total-stock">0</span> Total Stock Quantity
        </div>
        <div class="prod-stat-item stat-low">
          <span class="stat-num" id="stat-low-stock">0</span> Low-Stock Count
        </div>
      </div>

      <!-- SEARCH TOOLBAR -->
      <div class="prod-toolbar">
        <div class="prod-search-wrap">
          <svg class="prod-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input
            id="prod-search-input"
            class="prod-search-input"
            type="text"
            placeholder="Search by Product Name, Code, Model, Brand, Category, or HSN..."
            autocomplete="off"
            aria-label="Search products"
          />
          <button class="clear-search-btn" id="btn-clear-search" style="display:none" aria-label="Clear search">✕</button>
        </div>
        <div class="prod-toolbar-right">
          <div class="prod-bulk-actions" id="prod-bulk-actions">
            <span class="prod-selected-count" id="prod-selected-count">0 selected</span>
            <button type="button" class="btn-delete-selected" id="btn-delete-selected" disabled title="Delete selected products">
              🗑️ Delete Selected
            </button>
          </div>
          <div class="prod-shortcut-hints">
            <span class="prod-shortcut-hint"><kbd>F3</kbd> Add</span>
            <span class="prod-shortcut-hint"><kbd>F4</kbd> Edit Selected</span>
            <span class="prod-shortcut-hint"><kbd>Del</kbd> Delete Selected</span>
          </div>
        </div>
      </div>

      <!-- PRODUCT TABLE CARD -->
      <div class="prod-table-card">
        <div class="prod-table-wrap">
          <table class="prod-table">
            <thead>
              <tr>
                <th style="width:38px;text-align:center;">
                  <input type="checkbox" id="prod-select-all" aria-label="Select all visible products" title="Select all visible products" />
                </th>
                <th>Code</th>
                <th>Product Name</th>
                <th>Model</th>
                <th>Brand</th>
                <th>Category</th>
                <th>HSN</th>
                <th>Unit</th>
                <th style="text-align:right;">Purchase Price</th>
                <th style="text-align:right;">Selling Price</th>
                <th style="text-align:center;">GST %</th>
                <th style="text-align:right;">Opening Stock</th>
                <th style="text-align:right;">Min Stock</th>
                <th style="text-align:center;">Stock Status</th>
                <th style="text-align:center;">Actions</th>
              </tr>
            </thead>
            <tbody id="prod-table-body">
              <!-- Populated by _renderTable() -->
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ══════════════════════════════════════════════════════════════
     RENDER MAIN PAGE
     ══════════════════════════════════════════════════════════════ */
  function render(container) {
    if (!document.getElementById('products-css')) {
      const lnk = document.createElement('link');
      lnk.id = 'products-css';
      lnk.rel = 'stylesheet';
      lnk.href = 'src/pages/Products/Products.css';
      document.head.appendChild(lnk);
    }

    if (typeof DB !== 'undefined' && DB.init) DB.init();

    _searchQuery = '';
    _selectedId  = null;
    _selectedIds.clear();

    container.innerHTML = '';
    container.style.padding  = '0';
    container.style.overflow = 'hidden';

    const page = document.createElement('div');
    page.className = 'products-page';
    page.innerHTML = _buildHTML();
    container.appendChild(page);

    _$('btn-add-product')?.addEventListener('click', () => _openModal(null));
    _$('btn-fix-pipe-units')?.addEventListener('click', () => _confirmFixPipeUnits());
    _$('btn-import-products')?.addEventListener('click', () => _openImportModal());
    _$('btn-delete-selected')?.addEventListener('click', () => {
      if (_selectedIds.size > 0) _confirmBulkDelete(Array.from(_selectedIds));
    });

    _$('prod-select-all')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target.checked);
      const visible = _getProducts();
      visible.forEach(p => {
        if (checked) _selectedIds.add(String(p.id));
        else _selectedIds.delete(String(p.id));
      });
      _syncSelectionUI(visible);
    });

    const tbody = _$('prod-table-body');
    if (tbody) {
      tbody.addEventListener('change', (e) => {
        const chk = e.target.closest('.prod-row-checkbox');
        if (!chk) return;
        const pid = String(chk.dataset.id || chk.closest('.prod-row')?.dataset.prodId || '');
        if (!pid) return;
        if (chk.checked) _selectedIds.add(pid);
        else _selectedIds.delete(pid);
        _syncSelectionUI();
      });

      tbody.addEventListener('click', (e) => {
        const chk = e.target.closest('.prod-row-checkbox');
        if (chk) {
          e.stopPropagation();
          const pid = String(chk.dataset.id || chk.closest('.prod-row')?.dataset.prodId || '');
          if (pid && !e.target._handledChange) {
            if (chk.checked) _selectedIds.add(pid);
            else _selectedIds.delete(pid);
            _syncSelectionUI();
          }
          return;
        }
        const editBtn = e.target.closest('.action-edit');
        if (editBtn) {
          e.stopPropagation();
          _openModal(editBtn.dataset.id);
          return;
        }
        const delBtn = e.target.closest('.action-delete');
        if (delBtn) {
          e.stopPropagation();
          _confirmDelete(delBtn.dataset.id);
          return;
        }
        const tr = e.target.closest('.prod-row');
        if (tr) {
          const id = tr.dataset.prodId;
          _selectRow(_selectedId === id ? null : id);
        }
      });
    }

    const sinp = _$('prod-search-input');
    const sclr = _$('btn-clear-search');

    sinp?.addEventListener('input', (e) => {
      _searchQuery       = e.target.value;
      sclr.style.display = _searchQuery ? '' : 'none';
      _renderTable();
    });

    sclr?.addEventListener('click', () => {
      if (sinp) { sinp.value = ''; sinp.focus(); }
      _searchQuery = '';
      sclr.style.display = 'none';
      _renderTable();
    });

    /* Register Keyboard Shortcuts */
    if (typeof KeyboardShortcuts !== 'undefined') {
      KeyboardShortcuts.clear();

      KeyboardShortcuts.register('f3', (e) => {
        e.preventDefault();
        _openModal(null);
      });

      KeyboardShortcuts.register('f4', (e) => {
        e.preventDefault();
        if (_selectedId) {
          _openModal(_selectedId);
        } else {
          _showToast('Click a product row to select it first', 'info', 2000);
        }
      });

      KeyboardShortcuts.register('delete', (e) => {
        if (_$('prod-modal-overlay') || _$('prod-confirm-modal')) return;
        const a = document.activeElement;
        if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
        if (_selectedIds.size > 0) {
          _confirmBulkDelete(Array.from(_selectedIds));
        } else if (_selectedId) {
          _confirmDelete(_selectedId);
        } else {
          _showToast('Click a product row or check items to delete first', 'info', 2000);
        }
      });

      KeyboardShortcuts.register('escape', () => {
        _selectRow(null);
      });
    }

    _renderTable();
    setTimeout(() => sinp?.focus(), 80);
  }

  function _openImportModal() {
    const stale = document.getElementById('import-products-modal-overlay');
    if (stale) stale.remove();

    let _reviewRows = [];

    const overlay = document.createElement('div');
    overlay.id = 'import-products-modal-overlay';
    overlay.className = 'prod-modal-overlay';
    overlay.innerHTML = /* html */`
      <div class="prod-modal" role="dialog" aria-modal="true" style="max-width:1140px;width:96vw;max-height:90vh;display:flex;flex-direction:column">
        <div class="prod-modal-header" style="background:#0f172a">
          <h2>📥 Import Product Catalogue (Excel / CSV / Text PDF)</h2>
          <button class="modal-close-btn" id="imp-modal-close">✕</button>
        </div>
        <div class="prod-modal-body" style="padding:18px 22px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px">
            <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
              <label class="qa-btn qa-btn-primary" style="cursor:pointer;padding:7px 14px;border-radius:6px;background:#0f172a;color:#f59e0b;font-weight:700;font-size:0.82rem">
                📄 Select File (.xlsx, .csv, .pdf)
                <input type="file" id="imp-file-input" accept=".xlsx,.csv,.pdf" style="display:none" />
              </label>
              <span id="imp-file-name" style="font-size:0.8rem;color:#475569;font-weight:600">No file selected</span>
            </div>
            <div style="font-size:0.74rem;color:#64748b">
              Supports Excel (.xlsx), CSV (.csv), and text-based PDF. Purchase Price, Selling Price, HSN Code &amp; GST Rate are optional during import (missing fields show warnings and stay blank until filled).
            </div>
          </div>

          <div id="imp-status-banner" style="display:none;padding:10px 14px;border-radius:8px;font-size:0.82rem"></div>

          <div id="imp-review-wrap" style="display:none;flex-direction:column;gap:10px">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <div id="imp-counts-bar" style="display:flex;gap:8px;flex-wrap:wrap;font-size:0.78rem"></div>
              <div style="display:flex;gap:8px">
                <button type="button" id="imp-btn-skip-dups" style="padding:4px 10px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:0.75rem;font-weight:600;cursor:pointer">Skip All Duplicates</button>
                <button type="button" id="imp-btn-upd-dups" style="padding:4px 10px;border-radius:6px;border:1px solid #cbd5e1;background:#fff;font-size:0.75rem;font-weight:600;cursor:pointer">Update Existing Matches</button>
              </div>
            </div>
            <div style="overflow-x:auto;border:1px solid #cbd5e1;border-radius:8px;max-height:46vh">
              <table class="prod-table" style="font-size:0.76rem;min-width:1040px">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Code</th>
                    <th>Product Name *</th>
                    <th>HSN</th>
                    <th>Brand</th>
                    <th>Model</th>
                    <th>Category</th>
                    <th>Unit</th>
                    <th>Purchase ₹</th>
                    <th>Selling ₹</th>
                    <th>GST %</th>
                    <th>Stock</th>
                    <th>Update Stock?</th>
                    <th>Notes / Flags</th>
                  </tr>
                </thead>
                <tbody id="imp-review-tbody"></tbody>
              </table>
            </div>
          </div>
        </div>
        <div class="prod-modal-footer" style="justify-content:space-between;align-items:center">
          <span style="font-size:0.75rem;color:#64748b">Review and edit extracted values before confirming import. Existing stock stays preserved on updates unless checked.</span>
          <div style="display:flex;gap:10px">
            <button class="modal-btn modal-btn-cancel" id="imp-modal-cancel">Cancel</button>
            <button class="modal-btn" id="imp-confirm-btn" disabled style="background:#0f172a;color:#f59e0b;opacity:0.5">Confirm Import</button>
          </div>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeFn = () => {
      if (overlay._kh) document.removeEventListener('keydown', overlay._kh);
      overlay.remove();
    };
    _$('imp-modal-close')?.addEventListener('click', closeFn);
    _$('imp-modal-cancel')?.addEventListener('click', closeFn);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeFn(); });
    overlay._kh = (e) => { if (e.key === 'Escape') closeFn(); };
    document.addEventListener('keydown', overlay._kh);

    const _recomputeStats = () => {
      let newCount = 0, updCount = 0, skipCount = 0, invCount = 0;
      const isBlank = (v) => v === '' || v === null || v === undefined;

      _reviewRows.forEach((r, idx) => {
        const errs = [];
        const warns = [];

        if (!r.name || String(r.name).trim().length < 2) errs.push('Missing Name');

        if (isBlank(r.rate)) {
          warns.push('Missing Selling Price');
        } else {
          const rateNum = Number(r.rate);
          if (!Number.isFinite(rateNum) || rateNum < 0) errs.push('Invalid Selling Price');
        }

        if (isBlank(r.purchasePrice)) {
          warns.push('Missing Purchase Price');
        } else {
          const pNum = Number(r.purchasePrice);
          if (!Number.isFinite(pNum) || pNum < 0) errs.push('Invalid Purchase Price');
        }

        if (!isBlank(r.purchasePrice) && !isBlank(r.rate) &&
            Number.isFinite(Number(r.purchasePrice)) && Number.isFinite(Number(r.rate)) &&
            Number(r.purchasePrice) > Number(r.rate)) {
          warns.push('Cost > Selling Price');
        }

        if (!String(r.hsn || '').trim()) warns.push('Missing HSN');

        if (isBlank(r.gst)) {
          warns.push('Missing GST');
        } else {
          const gNum = Number(r.gst);
          if (!Number.isFinite(gNum) || gNum < 0 || gNum > 50) errs.push('Invalid GST %');
        }

        if (!isBlank(r.stock)) {
          const sNum = Number(r.stock);
          if (!Number.isFinite(sNum) || sNum < 0) errs.push('Invalid Stock');
        }

        r.errors = errs;
        r.warnings = warns;

        if (r.action === 'skip') skipCount++;
        else {
          if (errs.length > 0) invCount++;
          else if (r.action === 'update') updCount++;
          else newCount++;
        }

        const noteCell = overlay.querySelector(`tr[data-imp-idx="${idx}"] .imp-notes-cell`);
        if (noteCell) {
          const notes = [
            ...(r.matchReason ? [`🔁 ${r.matchReason} (${r.targetId || ''})`] : []),
            ...errs.map(e => `❌ ${e}`),
            ...warns.map(w => `⚠️ ${w}`),
          ].join(' · ');
          noteCell.textContent = notes || '✓ Ready';
        }
      });

      const bar = _$('imp-counts-bar');
      if (bar) {
        bar.innerHTML = `
          <span style="background:#dcfce7;color:#166534;padding:3px 10px;border-radius:99px;font-weight:700">New: <strong id="imp-count-new">${newCount}</strong></span>
          <span style="background:#dbeafe;color:#1e40af;padding:3px 10px;border-radius:99px;font-weight:700">Updated: <strong id="imp-count-updated">${updCount}</strong></span>
          <span style="background:#f1f5f9;color:#475569;padding:3px 10px;border-radius:99px;font-weight:700">Skipped: <strong id="imp-count-skipped">${skipCount}</strong></span>
          <span style="background:${invCount > 0 ? '#fee2e2' : '#f1f5f9'};color:${invCount > 0 ? '#991b1b' : '#475569'};padding:3px 10px;border-radius:99px;font-weight:700">Invalid: <strong id="imp-count-invalid">${invCount}</strong></span>`;
      }
      const confirmBtn = _$('imp-confirm-btn');
      if (confirmBtn) {
        const canConfirm = (newCount + updCount > 0) && invCount === 0;
        confirmBtn.disabled = !canConfirm;
        confirmBtn.style.opacity = canConfirm ? '1' : '0.5';
      }
    };

    const _renderReviewRows = () => {
      _recomputeStats();
      const tbody = _$('imp-review-tbody');
      if (!tbody) return;
      tbody.innerHTML = _reviewRows.map((r, i) => {
        const hasErr = r.action !== 'skip' && r.errors.length > 0;
        const hasWarn = r.warnings.length > 0 || r.duplicateMatch;
        const bg = hasErr ? '#fef2f2' : (r.duplicateMatch ? '#fffbeb' : '#ffffff');
        const notes = [
          ...(r.matchReason ? [`🔁 ${r.matchReason} (${r.targetId || ''})`] : []),
          ...r.errors.map(e => `❌ ${e}`),
          ...r.warnings.map(w => `⚠️ ${w}`),
        ].join(' · ');

        return `
          <tr data-imp-idx="${i}" style="background:${bg}">
            <td>
              <select class="imp-field" data-idx="${i}" data-field="action" style="padding:3px 5px;font-size:0.74rem">
                <option value="add" ${r.action==='add'?'selected':''}>Add New</option>
                ${r.targetId ? `<option value="update" ${r.action==='update'?'selected':''}>Update Existing</option>` : ''}
                <option value="skip" ${r.action==='skip'?'selected':''}>Skip</option>
              </select>
            </td>
            <td><input class="imp-field" data-idx="${i}" data-field="productCode" value="${_esc(r.productCode)}" style="width:76px;font-family:monospace;padding:3px 5px" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="name" value="${_esc(r.name)}" style="width:155px;padding:3px 5px" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="hsn" value="${_esc(r.hsn)}" placeholder="Missing" style="width:68px;padding:3px 5px;border-color:${!r.hsn ? '#f59e0b' : '#cbd5e1'}" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="brand" value="${_esc(r.brand)}" style="width:78px;padding:3px 5px" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="model" value="${_esc(r.model)}" style="width:78px;padding:3px 5px" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="category" value="${_esc(r.category)}" style="width:82px;padding:3px 5px" /></td>
            <td><input class="imp-field" data-idx="${i}" data-field="unit" value="${_esc(r.unit)}" style="width:60px;padding:3px 5px" /></td>
            <td><input class="imp-field" type="number" step="0.01" data-idx="${i}" data-field="purchasePrice" value="${r.purchasePrice === '' || r.purchasePrice === null || Number.isNaN(r.purchasePrice) ? '' : r.purchasePrice}" placeholder="Optional" style="width:72px;padding:3px 5px;border-color:${r.purchasePrice===''||r.purchasePrice===null ? '#f59e0b' : '#cbd5e1'}" /></td>
            <td><input class="imp-field" type="number" step="0.01" data-idx="${i}" data-field="rate" value="${r.rate === '' || r.rate === null || Number.isNaN(r.rate) ? '' : r.rate}" placeholder="Optional" style="width:72px;padding:3px 5px;border-color:${r.rate===''||r.rate===null ? '#f59e0b' : '#cbd5e1'}" /></td>
            <td><input class="imp-field" type="number" step="0.01" data-idx="${i}" data-field="gst" value="${r.gst === '' || r.gst === null || Number.isNaN(r.gst) ? '' : r.gst}" placeholder="Optional" style="width:58px;padding:3px 5px;border-color:${r.gst===''||r.gst===null ? '#f59e0b' : '#cbd5e1'}" /></td>
            <td><input class="imp-field" type="number" step="0.01" data-idx="${i}" data-field="stock" value="${r.stock === '' || r.stock === null || Number.isNaN(r.stock) ? '' : r.stock}" style="width:62px;padding:3px 5px" /></td>
            <td style="text-align:center">
              <input class="imp-field" type="checkbox" data-idx="${i}" data-field="updateStock" ${r.updateStock ? 'checked' : ''} ${r.action !== 'update' ? 'disabled' : ''} title="Check only if you explicitly want to overwrite existing stock" />
            </td>
            <td class="imp-notes-cell" style="font-size:0.7rem;color:${hasErr ? '#b91c1c' : (hasWarn ? '#92400e' : '#15803d')}">${_esc(notes || '✓ Ready')}</td>
          </tr>`;
      }).join('');
    };

    const reviewWrap = _$('imp-review-wrap');
    const banner = _$('imp-status-banner');
    const showBanner = (msg, type = 'error') => {
      if (!banner) return;
      banner.style.display = 'block';
      banner.style.background = type === 'error' ? '#fef2f2' : '#f0fdf4';
      banner.style.border = `1px solid ${type === 'error' ? '#fecaca' : '#bbf7d0'}`;
      banner.style.color = type === 'error' ? '#991b1b' : '#166534';
      banner.textContent = msg;
    };

    _$('imp-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const fnLabel = _$('imp-file-name');
      if (fnLabel) fnLabel.textContent = file.name;
      if (banner) banner.style.display = 'none';

      try {
        if (typeof ProductImporter === 'undefined') {
          showBanner('ProductImporter utility is not loaded.');
          return;
        }
        const existing = (typeof DB !== 'undefined' && DB.Products) ? DB.Products.all() : [];
        const res = await ProductImporter.parseFile(file, existing);
        if (!res.success) {
          _reviewRows = [];
          if (reviewWrap) reviewWrap.style.display = 'none';
          showBanner(res.error || 'Failed to parse product catalogue.', 'error');
          _recomputeStats();
          return;
        }
        _reviewRows = res.rows;
        if (reviewWrap) reviewWrap.style.display = 'flex';
        _renderReviewRows();
      } catch (err) {
        _reviewRows = [];
        if (reviewWrap) reviewWrap.style.display = 'none';
        showBanner(err?.message || 'Could not read uploaded file.', 'error');
        _recomputeStats();
      }
    });

    _$('imp-review-tbody')?.addEventListener('input', (e) => {
      const el = e.target.closest('.imp-field');
      if (!el) return;
      const idx = parseInt(el.dataset.idx, 10);
      const field = el.dataset.field;
      if (isNaN(idx) || !_reviewRows[idx]) return;
      if (el.type === 'checkbox') {
        _reviewRows[idx][field] = Boolean(el.checked);
      } else if (['purchasePrice', 'rate', 'gst', 'stock'].includes(field)) {
        _reviewRows[idx][field] = el.value === '' ? '' : parseFloat(el.value);
      } else {
        _reviewRows[idx][field] = el.value;
      }
      if (field === 'action') _renderReviewRows();
      else _recomputeStats();
    });

    _$('imp-review-tbody')?.addEventListener('change', (e) => {
      const el = e.target.closest('.imp-field');
      if (!el) return;
      const idx = parseInt(el.dataset.idx, 10);
      const field = el.dataset.field;
      if (isNaN(idx) || !_reviewRows[idx]) return;
      if (el.type === 'checkbox') _reviewRows[idx][field] = Boolean(el.checked);
      else if (field === 'action') {
        _reviewRows[idx][field] = el.value;
        _renderReviewRows();
        return;
      }
      _recomputeStats();
    });

    _$('imp-btn-skip-dups')?.addEventListener('click', () => {
      _reviewRows.forEach(r => { if (r.duplicateMatch) r.action = 'skip'; });
      _renderReviewRows();
    });
    _$('imp-btn-upd-dups')?.addEventListener('click', () => {
      _reviewRows.forEach(r => { if (r.duplicateMatch && r.targetId) r.action = 'update'; });
      _renderReviewRows();
    });

    _$('imp-confirm-btn')?.addEventListener('click', () => {
      if (typeof DB === 'undefined' || !DB.Products?.importBatch) {
        showBanner('Database batch import API unavailable.');
        return;
      }
      const res = DB.Products.importBatch(_reviewRows);
      if (res.success) {
        closeFn();
        _syncSearchResults();
        _renderTable();
        _showToast(`✅ Imported ${res.addedCount} new, updated ${res.updatedCount}, skipped ${res.skippedCount}`, 'success', 3600);
      } else {
        showBanner(`Import failed${res.rolledBack ? ' (rolled back cleanly)' : ''}: ${res.error}`, 'error');
      }
    });
  }

  return { render, openImportModal: _openImportModal };

})();
