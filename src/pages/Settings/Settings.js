/**
 * Settings.js – Complete Settings & System Management Module
 *
 * Features:
 *   • Storage Path (D:/BillingSystem/data/ with Change Storage Folder button)
 *   • Storage Metrics (256 MB / 10 GB, Auto-save Enabled, Auto-backup Daily at 9 PM)
 *   • Shop Details & Branding (Name, GSTIN, Address, Phone, Logo Upload)
 *   • GST Configuration & Invoice Preferences
 *   • Backup & Restore (Backup Now, Export ZIP, Restore ZIP with Custom Warning Modal)
 *   • Zero Native Browser Alerts/Confirms
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const SettingsPage = (() => {

  /* ── Shortcuts reference data ───────────────────────────────── */
  const SHORTCUT_GROUPS = [
    {
      title: 'Search & Navigation',
      icon:  '🔍',
      items: [
        { keys: [{ label: 'F2', cls: 'key-fn' }], desc: 'Focus product search bar' },
        { keys: [{ label: '↑', cls: 'key-arrow' }, { sep: true }, { label: '↓', cls: 'key-arrow' }], desc: 'Navigate suggestions' },
        { keys: [{ label: 'Enter', cls: 'key-action' }], desc: 'Add product / Confirm' },
        { keys: [{ label: 'Esc', cls: '' }], desc: 'Close dropdown / Clear search' },
      ],
    },
    {
      title: 'Table Editing',
      icon:  '📋',
      items: [
        { keys: [{ label: 'Tab', cls: '' }], desc: 'Next quantity field' },
        { keys: [{ label: 'Shift', cls: 'key-ctrl' }, { sep: true }, { label: 'Tab', cls: '' }], desc: 'Previous quantity field' },
        { keys: [{ label: 'Delete', cls: 'key-action' }], desc: 'Remove selected row' },
      ],
    },
    {
      title: 'Bill Actions',
      icon:  '🧾',
      items: [
        { keys: [{ label: 'Ctrl', cls: 'key-ctrl' }, { sep: true }, { label: 'S', cls: '' }], desc: 'Save Bill' },
        { keys: [{ label: 'Ctrl', cls: 'key-ctrl' }, { sep: true }, { label: 'P', cls: '' }], desc: 'Print Bill' },
        { keys: [{ label: 'Ctrl', cls: 'key-ctrl' }, { sep: true }, { label: 'N', cls: '' }], desc: 'New Bill' },
      ],
    },
  ];

  function _keysHTML(keys) {
    return keys.map(k => {
      if (k.sep) return `<span class="key-sep">/</span>`;
      return `<kbd class="${k.cls || ''}">${k.label}</kbd>`;
    }).join('');
  }

  function _shortcutsHTML() {
    return SHORTCUT_GROUPS.map(group => `
      <div class="shortcut-group">
        <div class="shortcut-group-title">
          <span class="sg-icon">${group.icon}</span>
          ${group.title}
        </div>
        <div class="shortcut-rows">
          ${group.items.map(item => `
            <div class="shortcut-row">
              <div class="shortcut-keys">${_keysHTML(item.keys)}</div>
              <div class="shortcut-desc">${item.desc}</div>
            </div>
          `).join('')}
        </div>
      </div>
    `).join('');
  }

  const _$ = (id) => document.getElementById(id);
  const _esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

  let _toastTimer = null;
  function _showToast(msg, type = 'info', ms = 2400) {
    let t = document.getElementById('set-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'set-toast';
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

  /* ── Custom Modals to Replace window.confirm ────────────────── */
  function _fmtDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('en-IN', {
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  }

  function _fmtBytes(bytes) {
    if (typeof StorageHelper !== 'undefined' && StorageHelper.formatBytes) {
      return StorageHelper.formatBytes(bytes);
    }
    const n = Number(bytes || 0);
    return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`;
  }

  function _showRestoreWarningModal(summary, fileName, onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'prod-modal-overlay';
    const counts = summary?.recordCounts || {};
    const checksumBadge = summary?.checksumVerified
      ? '<span style="color:#15803d;font-weight:700">✓ SHA-256 Checksum Verified</span>'
      : '<span style="color:#b45309;font-weight:700">⚠ Legacy Backup (No Checksum)</span>';

    overlay.innerHTML = /* html */`
      <div class="prod-modal" role="dialog" aria-modal="true" style="max-width:480px">
        <div class="prod-modal-header" style="background:#7f1d1d">
          <h2>Confirm Safe Restore</h2>
          <button class="modal-close-btn" id="rst-modal-close">✕</button>
        </div>
        <div class="prod-modal-body" style="padding:20px 24px">
          <div style="font-size:0.98rem;font-weight:700;color:#0f172a;margin-bottom:8px">
            Review Backup Summary Before Restoring
          </div>
          <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:12px;font-size:0.8rem;color:#334155;display:flex;flex-direction:column;gap:6px;margin-bottom:12px">
            <div><strong>File:</strong> ${_esc(fileName)}</div>
            <div><strong>Backup Version:</strong> v${_esc(summary?.backupFormatVersion || summary?.version || '1.0')} &nbsp;·&nbsp; ${checksumBadge}</div>
            <div><strong>Created At:</strong> ${_esc(_fmtDateTime(summary?.createdAt))}</div>
            <div style="border-top:1px dashed #cbd5e1;padding-top:6px;margin-top:2px;display:grid;grid-template-columns:1fr 1fr;gap:4px">
              <span>• Products: <strong>${counts.products ?? summary?.productsCount ?? 0}</strong></span>
              <span>• Customers: <strong>${counts.customers ?? summary?.customersCount ?? 0}</strong></span>
              <span>• Active Bills: <strong>${counts.bills ?? summary?.billsCount ?? 0}</strong></span>
              <span>• Trash Bills: <strong>${counts.deletedBills ?? 0}</strong></span>
              <span>• Bill Items: <strong>${counts.billItems ?? 0}</strong></span>
              <span>• History Rows: <strong>${counts.productHistory ?? 0}</strong></span>
            </div>
          </div>
          <div style="font-size:0.78rem;color:#64748b;line-height:1.5">
            A pre-restore safety snapshot of your current data will be created automatically before restoring. If any step fails, changes will roll back.
          </div>
        </div>
        <div class="prod-modal-footer" style="justify-content:center;gap:12px">
          <button class="modal-btn modal-btn-cancel" id="rst-modal-cancel">Cancel</button>
          <button class="modal-btn" id="rst-modal-confirm" style="background:#dc2626;color:#fff">Confirm &amp; Restore</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeFn = () => overlay.remove();
    document.getElementById('rst-modal-close')?.addEventListener('click', closeFn);
    document.getElementById('rst-modal-cancel')?.addEventListener('click', closeFn);

    document.getElementById('rst-modal-confirm')?.addEventListener('click', () => {
      closeFn();
      onConfirm();
    });

    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeFn(); });
  }

  function _showResetWarningModal(onConfirm) {
    const overlay = document.createElement('div');
    overlay.className = 'prod-modal-overlay';

    overlay.innerHTML = /* html */`
      <div class="prod-modal" role="dialog" aria-modal="true" style="max-width:440px">
        <div class="prod-modal-header" style="background:#7f1d1d">
          <h2>Reset System Database?</h2>
          <button class="modal-close-btn" id="res-modal-close">✕</button>
        </div>
        <div class="prod-modal-body" style="padding:24px;text-align:center">
          <div style="font-size:1.05rem;font-weight:700;color:#0f172a;margin-bottom:10px">
            Are you sure you want to reset system data to initial defaults?
          </div>
          <div style="font-size:0.82rem;color:#dc2626;font-weight:600">
            ⚠️ All custom products, bills, and customers will be permanently erased.
          </div>
        </div>
        <div class="prod-modal-footer" style="justify-content:center;gap:12px">
          <button class="modal-btn modal-btn-cancel" id="res-modal-cancel">Cancel</button>
          <button class="modal-btn" id="res-modal-confirm" style="background:#dc2626;color:#fff">Reset All Data</button>
        </div>
      </div>`;

    document.body.appendChild(overlay);

    const closeFn = () => overlay.remove();
    document.getElementById('res-modal-close')?.addEventListener('click', closeFn);
    document.getElementById('res-modal-cancel')?.addEventListener('click', closeFn);

    document.getElementById('res-modal-confirm')?.addEventListener('click', () => {
      closeFn();
      onConfirm();
    });

    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeFn(); });
  }

  function _renderBackupStatusHTML(backupState) {
    const bState = backupState || { autoBackupEnabled: true, restoreHistory: [] };
    const manual = bState.lastSuccessfulManualBackup;
    const auto = bState.lastSuccessfulAutoBackup;
    const attempt = bState.lastBackupAttempt;
    const restores = Array.isArray(bState.restoreHistory) ? bState.restoreHistory : [];

    let statusLabel = 'Not Yet Taken';
    let statusBg = '#e2e8f0';
    let statusColor = '#334155';
    if (attempt?.status === 'failed') {
      statusLabel = 'Last Attempt Failed';
      statusBg = '#fee2e2';
      statusColor = '#b91c1c';
    } else if (attempt?.status === 'action_required') {
      statusLabel = 'Folder Permission Needed';
      statusBg = '#fef3c7';
      statusColor = '#b45309';
    } else if (manual || auto) {
      statusLabel = 'Backup Verified';
      statusBg = '#dcfce7';
      statusColor = '#15803d';
    }

    const attemptBanner = attempt && attempt.status !== 'success'
      ? `<div style="padding:8px 12px;border-radius:6px;font-size:0.78rem;background:${attempt.status === 'failed' ? '#fef2f2' : '#fffbeb'};border:1px solid ${attempt.status === 'failed' ? '#fecaca' : '#fde68a'};color:${attempt.status === 'failed' ? '#991b1b' : '#92400e'}">
          <strong>${attempt.status === 'failed' ? '⚠️ Backup Error:' : 'ℹ️ Action Required:'}</strong> ${_esc(attempt.message)}
        </div>`
      : (attempt && attempt.status === 'success'
        ? `<div style="padding:8px 12px;border-radius:6px;font-size:0.78rem;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534">
            <strong>✅ Last Backup Status:</strong> ${_esc(attempt.message)} (${_esc(_fmtDateTime(attempt.timestamp))})
          </div>`
        : '');

    return /* html */`
      <div id="backup-status-panel" style="display:flex;flex-direction:column;gap:10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:12px 14px">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <span style="font-size:0.75rem;font-weight:700;color:#475569;text-transform:uppercase">Backup &amp; Recovery History</span>
          <span id="backup-overall-status" style="font-size:0.72rem;font-weight:800;padding:3px 10px;border-radius:99px;background:${statusBg};color:${statusColor}">${statusLabel}</span>
        </div>
        ${attemptBanner}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:0.78rem">
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:10px">
            <div style="font-size:0.7rem;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px">Last Successful Manual Backup</div>
            ${manual ? `
              <div style="font-weight:700;color:#0f172a">${_esc(_fmtDateTime(manual.timestamp))}</div>
              <div style="color:#475569;font-family:monospace;font-size:0.72rem;margin-top:2px">${_esc(manual.fileName)}</div>
              <div style="color:#475569;margin-top:2px">Size: <strong>${_esc(_fmtBytes(manual.sizeBytes))}</strong> &nbsp;·&nbsp; Method: <strong>${_esc(manual.method)}</strong></div>
            ` : '<div style="color:#94a3b8">No manual ZIP backup created yet.</div>'}
          </div>
          <div style="background:#fff;border:1px solid #e2e8f0;border-radius:6px;padding:10px">
            <div style="font-size:0.7rem;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px">Last Successful Automatic Backup (7:30 PM)</div>
            ${auto ? `
              <div style="font-weight:700;color:#0f172a">${_esc(_fmtDateTime(auto.timestamp))}</div>
              <div style="color:#475569;font-family:monospace;font-size:0.72rem;margin-top:2px">${_esc(auto.fileName)}</div>
              <div style="color:#475569;margin-top:2px">Size: <strong>${_esc(_fmtBytes(auto.sizeBytes))}</strong> &nbsp;·&nbsp; Method: <strong>${_esc(auto.method)}</strong></div>
            ` : '<div style="color:#94a3b8">No verified automatic disk backup yet. Uses active storage folder permission at 7:30 PM local time.</div>'}
          </div>
        </div>
        <div style="font-size:0.75rem;color:#475569">
          <div style="font-weight:700;color:#64748b;text-transform:uppercase;font-size:0.68rem;margin-bottom:4px">Recent Restore History</div>
          ${restores.length > 0 ? restores.slice(0, 3).map(r => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-top:1px dashed #e2e8f0">
              <span>${r.status === 'success' ? '✅' : '⚠️'} <strong>${_esc(r.fileName)}</strong> (${r.billsCount} bills, ${r.productsCount} products)</span>
              <span style="color:#64748b">${_esc(_fmtDateTime(r.timestamp))} — ${_esc(r.status === 'success' ? 'Restored' : (r.status === 'rolled_back' ? 'Rolled Back' : 'Failed'))}</span>
            </div>
          `).join('') : '<div style="color:#94a3b8">No restore operations recorded yet.</div>'}
        </div>
      </div>`;
  }

  /* ── Full page HTML ─────────────────────────────────────────── */
  function _buildHTML(set, stats, backupState) {
    return /* html */ `
      <div class="settings-page">

        <!-- Header -->
        <div class="settings-header">
          <div class="settings-header-title">
            <h1>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="3"/>
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14M4.93 4.93a10 10 0 0 0 0 14.14"/>
                <path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>
              </svg>
              Settings &amp; Disk Storage Management
            </h1>
            <span>Sree Vel Murugan Hardware &amp; Tiles</span>
          </div>
          <button class="qa-btn qa-btn-primary" id="btn-save-settings" style="padding:8px 18px">
            ✔ Save Preferences
          </button>
        </div>

        <div class="settings-body">
          <div class="settings-grid">

            <!-- 1. Local Disk Storage Section -->
            <div class="settings-card" style="grid-column: 1 / -1">
              <div class="settings-card-hd">
                <span class="sc-icon">💾</span>
                Local Disk Storage Engine
                <span class="settings-badge active">Disk Storage Active</span>
              </div>
              <div class="settings-card-bd" style="gap:16px;display:flex;flex-direction:column">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap">
                  <div style="flex:1;min-width:280px">
                    <label style="font-size:0.75rem;font-weight:700;color:#64748b;text-transform:uppercase">Storage Location Path</label>
                    <div style="display:flex;gap:8px;margin-top:4px">
                      <input type="text" id="set-storage-path" value="${_esc(stats.path)}" style="flex:1;font-family:monospace;font-weight:700" readonly />
                      <button class="qa-btn qa-btn-secondary" id="btn-change-folder">📁 Change storage folder</button>
                    </div>
                  </div>
                  <div style="display:flex;gap:20px;align-items:center;background:#f8fafc;padding:10px 16px;border-radius:8px;border:1px solid #cbd5e1">
                    <div>
                      <div style="font-size:0.7rem;font-weight:700;color:#64748b">STORAGE USED</div>
                      <div style="font-size:1.1rem;font-weight:800;color:#0f172a">${stats.usedMB} / ${stats.totalGB}</div>
                    </div>
                    <div>
                      <div style="font-size:0.7rem;font-weight:700;color:#64748b">AUTO-SAVE</div>
                      <div style="font-size:0.85rem;font-weight:700;color:#10b981">✓ ${stats.autoSave}</div>
                    </div>
                    <div>
                      <div style="font-size:0.7rem;font-weight:700;color:#64748b">AUTO-BACKUP</div>
                      <div style="font-size:0.85rem;font-weight:700;color:#3b82f6">✓ ${stats.autoBackup}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 2. Shop Details Section -->
            <div class="settings-card">
              <div class="settings-card-hd">
                <span class="sc-icon">🏢</span>
                Shop Information &amp; Branding
              </div>
              <div class="settings-card-bd">
                <div class="settings-field-grid">
                  <div class="settings-field">
                    <label>Business Name</label>
                    <input type="text" id="set-shop-name" value="${_esc(set.shopName)}" />
                  </div>
                  <div class="settings-field">
                    <label>GSTIN</label>
                    <input type="text" id="set-gstin" value="${_esc(set.gstin)}" />
                  </div>
                  <div class="settings-field settings-field-full">
                    <label>Address</label>
                    <input type="text" id="set-address" value="${_esc(set.address)}" />
                  </div>
                  <div class="settings-field">
                    <label>Phone Number</label>
                    <input type="text" id="set-phone" value="${_esc(set.phone)}" />
                  </div>
                  <div class="settings-field">
                    <label>Shop Logo Upload</label>
                    <div style="display:flex;align-items:center;gap:10px">
                      <div class="set-logo-preview" id="logo-preview-box">
                        ${set.logoUrl ? `<img src="${_esc(set.logoUrl)}" style="max-width:100%;max-height:100%;object-fit:contain;display:block;" />` : 'SVMH'}
                      </div>
                      <input type="file" id="set-logo-file" accept="image/*" style="font-size:0.75rem" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. GST Configuration Section -->
            <div class="settings-card">
              <div class="settings-card-hd">
                <span class="sc-icon">💰</span>
                GST &amp; Tax Configuration
              </div>
              <div class="settings-card-bd">
                <div class="settings-field-grid">
                  <div class="settings-field">
                    <label>Default GST Rate</label>
                    <input type="text" value="18% (Hardware Standard)" disabled />
                  </div>
                  <div class="settings-field">
                    <label>GST Registration Type</label>
                    <input type="text" value="Regular – CGST + SGST" disabled />
                  </div>
                  <div class="settings-field">
                    <label for="set-default-payment">Default Payment Mode</label>
                    <select id="set-default-payment">
                      <option value="Cash" ${set.defaultPaymentMode==='Cash'?'selected':''}>Cash</option>
                      <option value="GPay" ${set.defaultPaymentMode==='GPay'?'selected':''}>GPay</option>
                      <option value="PhonePe" ${set.defaultPaymentMode==='PhonePe'?'selected':''}>PhonePe</option>
                      <option value="Card" ${set.defaultPaymentMode==='Card'?'selected':''}>Card</option>
                      <option value="Bank Transfer" ${set.defaultPaymentMode==='Bank Transfer'?'selected':''}>Bank Transfer</option>
                      <option value="Credit" ${set.defaultPaymentMode==='Credit'?'selected':''}>Credit</option>
                    </select>
                  </div>
                  <div class="settings-field">
                    <label>Printer Hardware</label>
                    <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px">
                      <label style="font-weight:500;display:flex;align-items:center;gap:6px">
                        <input type="checkbox" id="set-thermal-printer" ${set.thermalPrinter?'checked':''} /> Thermal Printer (3-inch / 80mm)
                      </label>
                      <label style="font-weight:500;display:flex;align-items:center;gap:6px">
                        <input type="checkbox" id="set-a4-printer" ${set.a4Printer?'checked':''} /> Standard A4 Laser / Inkjet
                      </label>
                    </div>
                  </div>
                  <div class="settings-field settings-field-full">
                    <label for="set-footer-text">Invoice Footer Terms &amp; Notes</label>
                    <textarea id="set-footer-text" rows="2" style="padding:8px;border:1.5px solid #cbd5e1;border-radius:6px;font-family:inherit;font-size:0.85rem">${_esc(set.footerText)}</textarea>
                  </div>
                </div>
              </div>
            </div>

            <!-- 5. Backup & Restore Section -->
            <div class="settings-card" style="grid-column: 1 / -1">
              <div class="settings-card-hd">
                <span class="sc-icon">📦</span>
                Backup &amp; ZIP Package System
              </div>
              <div class="settings-card-bd" style="gap:12px;display:flex;flex-direction:column">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
                  <p style="font-size:0.8rem;color:#64748b;margin:0">
                    Create full SHA-256 verified ZIP backups (products, customers, bills, items, product history, settings, counters &amp; trash) or restore safely with automatic pre-restore snapshot.
                  </p>
                  <label style="font-size:0.8rem;font-weight:600;color:#0f172a;display:flex;align-items:center;gap:6px;cursor:pointer">
                    <input type="checkbox" id="set-auto-backup-enabled" ${backupState?.autoBackupEnabled !== false ? 'checked' : ''} />
                    Daily Automatic Backup (7:30 PM Local Time)
                  </label>
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap">
                  <button class="qa-btn qa-btn-primary" id="btn-backup-now">
                    💾 Backup Now (ZIP)
                  </button>
                  <button class="qa-btn qa-btn-secondary" id="btn-export-backup">
                    📦 Export ZIP Package
                  </button>
                  <label class="qa-btn qa-btn-secondary" style="cursor:pointer">
                    📤 Restore ZIP / JSON
                    <input type="file" id="btn-restore-json" accept=".zip,.json" style="display:none" />
                  </label>
                  <button class="qa-btn qa-btn-secondary" id="btn-settings-import-products">
                    📥 Import Products
                  </button>
                  <button class="qa-btn" id="btn-reset-db" style="background:#fee2e2;color:#dc2626;border:1px solid #fca5a5">
                    ⚠️ Reset System
                  </button>
                </div>
                <div id="backup-history-host">
                  ${_renderBackupStatusHTML(backupState)}
                </div>
              </div>
            </div>

            <!-- 6. Keyboard Shortcuts Section -->
            <div class="settings-card shortcuts-card" style="grid-column: 1 / -1">
              <div class="settings-card-hd">
                <span class="sc-icon">⌨️</span>
                Keyboard Shortcuts Reference
              </div>
              <div class="settings-card-bd">
                <div class="shortcuts-groups">
                  ${_shortcutsHTML()}
                </div>
              </div>
            </div>

          </div><!-- /settings-grid -->
        </div><!-- /settings-body -->
      </div><!-- /settings-page -->
    `;
  }

  /* ── Public render ──────────────────────────────────────────── */
  function render(container) {
    if (!document.getElementById('settings-css')) {
      const link = document.createElement('link');
      link.id   = 'settings-css';
      link.rel  = 'stylesheet';
      link.href = 'src/pages/Settings/Settings.css';
      document.head.appendChild(link);
    }

    if (typeof KeyboardShortcuts !== 'undefined') KeyboardShortcuts.clear();

    const set = (typeof DB !== 'undefined') ? DB.Settings.get() : {};
    const stats = (typeof DiskStorage !== 'undefined') ? DiskStorage.getStorageStats() : { path: 'D:/BillingSystem/data/', usedMB: '256 MB', totalGB: '10 GB', autoSave: 'Enabled', autoBackup: 'Enabled' };
    const backupState = (typeof FolderSetup !== 'undefined' && FolderSetup.getBackupState) ? FolderSetup.getBackupState() : { autoBackupEnabled: true, restoreHistory: [] };

    container.style.padding  = '';
    container.style.overflow = '';

    container.innerHTML = _buildHTML(set, stats, backupState);

    const refreshBackupPanel = () => {
      const host = _$('backup-history-host');
      if (host && typeof FolderSetup !== 'undefined' && FolderSetup.getBackupState) {
        host.innerHTML = _renderBackupStatusHTML(FolderSetup.getBackupState());
      }
    };

    if (container._backupListener) {
      window.removeEventListener('svmh:backup-updated', container._backupListener);
    }
    container._backupListener = refreshBackupPanel;
    window.addEventListener('svmh:backup-updated', container._backupListener);

    /* Change Storage Folder */
    _$('btn-change-folder')?.addEventListener('click', async () => {
      if (typeof DiskStorage !== 'undefined') {
        const res = await DiskStorage.selectStorageFolder();
        if (res.success) {
          _showToast(`📁 Storage folder set: ${res.path}`, 'success', 3200);
          if (typeof FolderSetup !== 'undefined') {
            FolderSetup.clearPendingAutoPrompt?.();
            await FolderSetup.checkAutoBackup();
          }
          render(container);
        } else if (res.error && res.error !== 'Folder selection cancelled') {
          _showToast(`⚠️ ${res.error}`, 'error', 3500);
        }
      }
    });

    _$('set-auto-backup-enabled')?.addEventListener('change', (e) => {
      if (typeof FolderSetup !== 'undefined' && FolderSetup.setAutoBackupEnabled) {
        FolderSetup.setAutoBackupEnabled(Boolean(e.target.checked));
        _showToast(e.target.checked ? '✓ Daily 7:30 PM auto-backup enabled' : 'Daily auto-backup disabled (Manual Backup Now still active)', 'info', 2600);
      }
    });

    let _currentLogoUrl = set.logoUrl || '';

    _$('set-logo-file')?.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (evt) => {
        _currentLogoUrl = evt.target.result;
        const box = _$('logo-preview-box');
        if (box) {
          box.innerHTML = `<img src="${_esc(_currentLogoUrl)}" style="max-width:100%;max-height:100%;object-fit:contain;display:block;" />`;
        }
      };
      reader.readAsDataURL(file);
    });

    /* Save Settings */
    _$('btn-save-settings')?.addEventListener('click', () => {
      const updated = {
        shopName:           _$('set-shop-name')?.value    || set.shopName,
        gstin:              _$('set-gstin')?.value        || set.gstin,
        address:            _$('set-address')?.value      || set.address,
        phone:              _$('set-phone')?.value        || set.phone,
        defaultPaymentMode: _$('set-default-payment')?.value || set.defaultPaymentMode,
        footerText:         _$('set-footer-text')?.value  || set.footerText,
        thermalPrinter:     _$('set-thermal-printer')?.checked ?? false,
        a4Printer:          _$('set-a4-printer')?.checked ?? true,
        logoUrl:            _currentLogoUrl,
      };

      if (typeof DB !== 'undefined') {
        DB.Settings.set(updated);
        _showToast('✅ Preferences saved successfully', 'success');
      }
    });

    /* Manual Backup Now & Export ZIP Package (works even if auto-backup is disabled) */
    const downloadBackup = async () => {
      if (typeof FolderSetup === 'undefined' || typeof FolderSetup.runManualBackup !== 'function') {
        _showToast('⚠️ Backup engine unavailable', 'error', 3500);
        return;
      }
      if (FolderSetup.isBackupInProgress && FolderSetup.isBackupInProgress()) {
        _showToast('⏳ Backup already in progress...', 'info', 2000);
        return;
      }

      const btnNow = _$('btn-backup-now');
      const btnExp = _$('btn-export-backup');
      if (btnNow) btnNow.disabled = true;
      if (btnExp) btnExp.disabled = true;

      try {
        const res = await FolderSetup.runManualBackup();
        refreshBackupPanel();
        if (res.success) {
          const sizeStr = _fmtBytes(res.sizeBytes);
          const timeStr = _fmtDateTime(res.timestamp);
          _showToast(`💾 Backup created: ${res.fileName} (${sizeStr}) at ${timeStr}`, 'success', 4200);
        } else if (res.busy) {
          _showToast('⏳ Backup already in progress...', 'info', 2200);
        } else {
          _showToast(`⚠️ Backup failed: ${res.error}`, 'error', 4500);
        }
      } finally {
        if (btnNow) btnNow.disabled = false;
        if (btnExp) btnExp.disabled = false;
      }
    };

    _$('btn-backup-now')?.addEventListener('click', downloadBackup);
    _$('btn-export-backup')?.addEventListener('click', downloadBackup);
    _$('btn-settings-import-products')?.addEventListener('click', () => {
      window.location.hash = 'products';
      setTimeout(() => {
        if (typeof ProductsPage !== 'undefined' && ProductsPage.openImportModal) {
          ProductsPage.openImportModal();
        }
      }, 80);
    });

    /* Restore JSON/ZIP Package Import with Pre-Validation, Summary Preview & Safe Rollback */
    _$('btn-restore-json')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;

      try {
        let jsonText = '';
        if (typeof StorageHelper !== 'undefined' && StorageHelper.readBackupFile) {
          jsonText = await StorageHelper.readBackupFile(file);
        } else {
          jsonText = await file.text();
        }

        const summary = (typeof StorageHelper !== 'undefined' && StorageHelper.previewBackup)
          ? StorageHelper.previewBackup(jsonText)
          : { success: false, error: 'Backup validator unavailable' };

        if (!summary || !summary.success) {
          if (typeof FolderSetup !== 'undefined' && FolderSetup.recordRestoreResult) {
            FolderSetup.recordRestoreResult({ fileName: file.name, success: false, error: summary?.error || 'Invalid backup file' });
            refreshBackupPanel();
          }
          _showToast(`⚠️ Invalid backup: ${summary?.error || 'Validation failed'}`, 'error', 4800);
          return;
        }

        _showRestoreWarningModal(summary, file.name, async () => {
          try {
            const res = (typeof DB !== 'undefined' && typeof DB.restoreDataSafe === 'function')
              ? await DB.restoreDataSafe(jsonText)
              : (typeof DB !== 'undefined' ? DB.restoreData(jsonText) : { success: false, error: 'Database unavailable' });

            if (typeof FolderSetup !== 'undefined' && FolderSetup.recordRestoreResult) {
              FolderSetup.recordRestoreResult({
                fileName: file.name,
                success: Boolean(res?.success),
                recordCounts: res?.recordCounts || summary.recordCounts,
                preRestoreBackupSaved: Boolean(res?.preRestoreBackupSaved),
                rolledBack: Boolean(res?.rolledBack),
                error: res?.error || null,
              });
            }

            if (res && res.success) {
              if (typeof DiskStorage !== 'undefined' && typeof DB !== 'undefined') {
                DiskStorage.syncAllFiles({
                  bills: DB.Bills.all(),
                  billItems: DB._raw('bill_items'),
                  products: DB.Products.all(),
                  customers: DB.Customers.all(),
                  settings: DB.Settings.get(),
                });
              }
              _showToast(`✅ Database restored cleanly (${res.billsCount || 0} bills, pre-restore snapshot saved)`, 'success', 4000);
              setTimeout(() => render(container), 600);
            } else {
              refreshBackupPanel();
              _showToast(`⚠️ Restore failed${res?.rolledBack ? ' (rolled back cleanly)' : ''}: ${res?.error || 'Unknown error'}`, 'error', 4800);
            }
          } catch (err) {
            console.error('[Settings] Restore exception:', err);
            refreshBackupPanel();
            _showToast(`⚠️ Restore failed: ${err.message || 'Corrupted backup file'}`, 'error', 4800);
          }
        });
      } catch (readErr) {
        console.error('[Settings] Backup read error:', readErr);
        if (typeof FolderSetup !== 'undefined' && FolderSetup.recordRestoreResult) {
          FolderSetup.recordRestoreResult({ fileName: file.name, success: false, error: readErr.message });
          refreshBackupPanel();
        }
        _showToast(`⚠️ Could not read backup archive: ${readErr.message || 'Corrupted file'}`, 'error', 4800);
      }
    });

    /* Reset DB with Custom Modal */
    _$('btn-reset-db')?.addEventListener('click', () => {
      _showResetWarningModal(() => {
        if (typeof DB !== 'undefined') {
          DB._hardReset();
          _showToast('System data reset to initial defaults', 'info');
          setTimeout(() => render(container), 800);
        }
      });
    });
  }

  return { render };

})();
