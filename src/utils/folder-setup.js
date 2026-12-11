/**
 * folder-setup.js – Automatic Directory Initialization, Manual Backup & Daily 7:30 PM Scheduler
 *
 * Manages:
 *   • Local backup state & history metadata (last manual, last auto, restore history)
 *   • Manual "Backup Now" ZIP archive creation & download (works even when auto-backup is disabled)
 *   • Daily 7:30 PM (19:30 local time) automatic ZIP backup once per calendar day
 *   • Safe missed-backup catch-up on startup when app was closed across 7:30 PM
 *   • Honest status reporting (never records a successful backup unless written to disk or downloaded)
 *
 * Independent from the 30-second draft auto-save feature.
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const FolderSetup = (() => {

  const FOLDERS = ['backup/', 'reports/', 'invoices/', 'exports/', 'settings/'];
  const BACKUP_STATE_KEY = 'svmh_backup_state';

  let _initialized = false;
  let _intervalId = null;
  let _backupLock = false;

  function _localDateISO(d = new Date()) {
    const dt = (d instanceof Date && !isNaN(d.getTime())) ? d : new Date(d);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function _defaultState() {
    return {
      autoBackupEnabled: true,
      lastScheduledSlotDate: null,
      lastPromptedSlotDate: null,
      lastSuccessfulAutoBackup: null,
      lastSuccessfulManualBackup: null,
      lastBackupAttempt: null,
      restoreHistory: [],
    };
  }

  function getBackupState() {
    try {
      if (typeof localStorage === 'undefined') return _defaultState();
      const raw = localStorage.getItem(BACKUP_STATE_KEY);
      if (!raw) return _defaultState();
      const parsed = JSON.parse(raw);
      return {
        ..._defaultState(),
        ...(parsed && typeof parsed === 'object' ? parsed : {}),
        restoreHistory: Array.isArray(parsed?.restoreHistory) ? parsed.restoreHistory : [],
      };
    } catch {
      return _defaultState();
    }
  }

  function _saveBackupState(nextState) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BACKUP_STATE_KEY, JSON.stringify(nextState));
      }
      if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try { window.dispatchEvent(new CustomEvent('svmh:backup-updated', { detail: nextState })); } catch {}
      }
    } catch (e) {
      console.warn('[FolderSetup] Could not persist backup state:', e);
    }
  }

  function setAutoBackupEnabled(enabled) {
    const state = getBackupState();
    state.autoBackupEnabled = Boolean(enabled);
    _saveBackupState(state);
    return state;
  }

  function clearPendingAutoPrompt() {
    const state = getBackupState();
    state.lastPromptedSlotDate = null;
    _saveBackupState(state);
  }

  function recordRestoreResult({ fileName, success, recordCounts, preRestoreBackupSaved, rolledBack, error }) {
    const state = getBackupState();
    const entry = {
      timestamp: new Date().toISOString(),
      fileName: fileName || 'backup',
      status: success ? 'success' : (rolledBack ? 'rolled_back' : 'failed'),
      billsCount: recordCounts?.bills || 0,
      productsCount: recordCounts?.products || 0,
      customersCount: recordCounts?.customers || 0,
      preRestoreBackupSaved: Boolean(preRestoreBackupSaved),
      error: error || null,
    };
    state.restoreHistory = [entry, ...(state.restoreHistory || [])].slice(0, 15);
    _saveBackupState(state);
    return entry;
  }

  async function init() {
    try {
      if (typeof localStorage !== 'undefined') {
        const folderRegistry = JSON.parse(localStorage.getItem('svmh_folders') || '{}');
        FOLDERS.forEach(f => { folderRegistry[f] = { created: true, path: `D:/BillingSystem/${f}` }; });
        localStorage.setItem('svmh_folders', JSON.stringify(folderRegistry));
      }

      // Wait for initial DB / IndexedDB recovery before evaluating missed backups
      if (typeof DB !== 'undefined' && typeof DB.ready === 'function') {
        try { await DB.ready(); } catch {}
      }

      await checkAutoBackup();

      if (!_initialized) {
        _initialized = true;
        if (!_intervalId && typeof setInterval === 'function') {
          _intervalId = setInterval(() => { checkAutoBackup(); }, 60000);
        }
      }
    } catch (e) {
      console.warn('[FolderSetup] Initialization fallback:', e);
    }
  }

  /**
   * Manual "Backup Now" — always allowed even when automatic backup is disabled.
   * Waits for pending DB/IndexedDB writes, builds complete ZIP archive with checksum,
   * triggers browser ZIP download (and writes to DiskStorage folder if active).
   */
  async function runManualBackup(options = {}) {
    if (_backupLock) {
      return { success: false, busy: true, error: 'Another backup operation is already in progress.' };
    }
    if (typeof DB === 'undefined' || typeof StorageHelper === 'undefined') {
      return { success: false, error: 'Backup modules are unavailable.' };
    }

    _backupLock = true;
    const now = (options.date instanceof Date && !isNaN(options.date.getTime())) ? options.date : new Date();
    const state = getBackupState();

    try {
      const archive = await StorageHelper.buildFullBackupZip({ date: now });
      if (!archive || !archive.bytes || archive.bytes.length === 0) {
        throw new Error('Generated backup archive is empty.');
      }

      // Trigger downloadable ZIP archive
      let downloadTriggered = false;
      if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && archive.blob) {
        const link = document.createElement('a');
        const blobUrl = URL.createObjectURL(archive.blob);
        link.href = blobUrl;
        link.download = archive.fileName;
        link.click();
        if (typeof URL.revokeObjectURL === 'function') {
          setTimeout(() => { try { URL.revokeObjectURL(blobUrl); } catch {} }, 1500);
        }
        downloadTriggered = true;
      }

      // Also write ZIP to active File System Access directory if granted
      let fsRes = { success: false };
      if (typeof DiskStorage !== 'undefined' && typeof DiskStorage.hasActiveFolderHandle === 'function' && DiskStorage.hasActiveFolderHandle()) {
        fsRes = await DiskStorage.writeBackupToFolder(archive.fileName, archive.bytes);
      }

      if (!downloadTriggered && !fsRes.success) {
        throw new Error('Browser download and folder write were both unavailable.');
      }

      const method = (downloadTriggered && fsRes.success)
        ? 'Manual ZIP Download + Disk Folder'
        : (downloadTriggered ? 'Manual ZIP Download' : 'Manual Disk Folder ZIP');

      const record = {
        timestamp: now.toISOString(),
        dateStr: _localDateISO(now),
        fileName: archive.fileName,
        sizeBytes: archive.sizeBytes,
        method,
        wroteToFolder: Boolean(fsRes.success),
        downloaded: downloadTriggered,
        recordCounts: archive.recordCounts,
        checksum: archive.checksum,
      };

      state.lastSuccessfulManualBackup = record;
      state.lastBackupAttempt = {
        timestamp: record.timestamp,
        type: 'manual',
        status: 'success',
        fileName: record.fileName,
        sizeBytes: record.sizeBytes,
        method,
        message: `Manual ZIP backup completed (${StorageHelper.formatBytes(record.sizeBytes)})`,
      };
      _saveBackupState(state);

      return { success: true, ...record };
    } catch (err) {
      const message = err?.message || 'Manual backup failed.';
      state.lastBackupAttempt = {
        timestamp: now.toISOString(),
        type: 'manual',
        status: 'failed',
        fileName: null,
        method: 'Manual ZIP Download',
        message,
      };
      _saveBackupState(state);
      return { success: false, error: message };
    } finally {
      _backupLock = false;
    }
  }

  /**
   * Daily 7:30 PM (19:30 local time) Automatic Backup check.
   * - Runs at most once per scheduled calendar slot.
   * - If the app was closed across 7:30 PM, catches up missed yesterday slot safely on next startup.
   * - Only marks lastSuccessfulAutoBackup when a real ZIP file is written via DiskStorage.
   */
  async function checkAutoBackup(nowOverride) {
    if (_backupLock) {
      return { ran: false, busy: true, reason: 'busy' };
    }
    if (typeof DB === 'undefined' || typeof StorageHelper === 'undefined') {
      return { ran: false, reason: 'missing_modules' };
    }

    const state = getBackupState();
    if (!state.autoBackupEnabled) {
      return { ran: false, reason: 'disabled' };
    }

    const now = (nowOverride instanceof Date && !isNaN(nowOverride.getTime())) ? nowOverride : new Date();
    const todayStr = _localDateISO(now);
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayStr = _localDateISO(yesterday);
    const hours = now.getHours();
    const minutes = now.getMinutes();
    const isPast730PM = (hours > 19) || (hours === 19 && minutes >= 30);

    let slotDate = null;
    let trigger = null;

    if (isPast730PM) {
      if (state.lastScheduledSlotDate === todayStr || state.lastPromptedSlotDate === todayStr) {
        return { ran: false, reason: 'already_ran_today', slotDate: todayStr };
      }
      slotDate = todayStr;
      trigger = 'scheduled_daily';
    } else {
      // Check if previous day's 7:30 PM backup was missed while app was closed
      const meta = (typeof DB.getMeta === 'function') ? DB.getMeta() : {};
      const metaCreatedLocal = meta?.createdAt ? _localDateISO(new Date(meta.createdAt)) : todayStr;
      const allBills = (typeof DB.Bills?.all === 'function') ? DB.Bills.all() : [];
      const hasHistoricalData = Boolean(state.lastScheduledSlotDate) ||
        metaCreatedLocal < todayStr ||
        allBills.some(b => {
          const d = b.date || (b.createdAt ? _localDateISO(new Date(b.createdAt)) : todayStr);
          return d <= yesterdayStr;
        });

      if (hasHistoricalData &&
          state.lastScheduledSlotDate !== yesterdayStr &&
          state.lastPromptedSlotDate !== yesterdayStr &&
          state.lastScheduledSlotDate !== todayStr) {
        slotDate = yesterdayStr;
        trigger = 'missed_catchup';
      } else {
        return { ran: false, reason: 'before_schedule' };
      }
    }

    _backupLock = true;
    try {
      const archive = await StorageHelper.buildFullBackupZip({ date: now });

      const hasFolderHandle = (typeof DiskStorage !== 'undefined' &&
        typeof DiskStorage.hasActiveFolderHandle === 'function' &&
        DiskStorage.hasActiveFolderHandle());

      if (hasFolderHandle) {
        const fsRes = await DiskStorage.writeBackupToFolder(archive.fileName, archive.bytes);
        if (fsRes && fsRes.success) {
          const record = {
            timestamp: now.toISOString(),
            slotDate,
            fileName: archive.fileName,
            sizeBytes: archive.sizeBytes,
            method: 'Auto (Folder ZIP)',
            trigger,
            path: fsRes.path || archive.fileName,
            recordCounts: archive.recordCounts,
            checksum: archive.checksum,
          };
          state.lastScheduledSlotDate = slotDate;
          state.lastPromptedSlotDate = null;
          state.lastSuccessfulAutoBackup = record;
          state.lastBackupAttempt = {
            timestamp: record.timestamp,
            type: 'auto',
            trigger,
            status: 'success',
            fileName: record.fileName,
            sizeBytes: record.sizeBytes,
            method: record.method,
            message: `Daily auto-backup ZIP saved (${trigger === 'missed_catchup' ? 'missed catch-up for ' + slotDate : slotDate}).`,
          };
          _saveBackupState(state);
          console.log(`[AutoBackup] Daily 7:30 PM ZIP backup written: ${archive.fileName}`);
          return { ran: true, success: true, ...record };
        }

        // Folder write attempted and failed — NEVER overwrite lastSuccessfulAutoBackup
        state.lastPromptedSlotDate = slotDate;
        state.lastBackupAttempt = {
          timestamp: now.toISOString(),
          type: 'auto',
          trigger,
          status: 'failed',
          fileName: archive.fileName,
          method: 'Auto (Folder ZIP)',
          message: fsRes?.error || 'Failed to write scheduled ZIP backup to selected folder.',
        };
        _saveBackupState(state);
        return { ran: true, success: false, error: state.lastBackupAttempt.message, slotDate, trigger };
      }

      // No active File System Access folder handle in this session — do NOT claim backup succeeded
      state.lastPromptedSlotDate = slotDate;
      state.lastBackupAttempt = {
        timestamp: now.toISOString(),
        type: 'auto',
        trigger,
        status: 'action_required',
        fileName: archive.fileName,
        sizeBytes: archive.sizeBytes,
        method: 'Auto (Folder Permission Required)',
        message: `Scheduled backup for ${slotDate} could not write automatically because no active backup folder permission is granted in this session. Use "Backup Now" to download a ZIP or "Change storage folder" to enable disk writes.`,
      };
      _saveBackupState(state);
      return {
        ran: true,
        success: false,
        actionRequired: true,
        slotDate,
        trigger,
        error: state.lastBackupAttempt.message,
      };
    } catch (e) {
      console.warn('[AutoBackup] Auto backup failed:', e);
      state.lastBackupAttempt = {
        timestamp: now.toISOString(),
        type: 'auto',
        trigger,
        status: 'failed',
        fileName: null,
        method: 'Auto (Folder ZIP)',
        message: e?.message || 'Automatic backup failed.',
      };
      _saveBackupState(state);
      return { ran: true, success: false, error: state.lastBackupAttempt.message, slotDate, trigger };
    } finally {
      _backupLock = false;
    }
  }

  return {
    init,
    checkAutoBackup,
    runManualBackup,
    getBackupState,
    setAutoBackupEnabled,
    clearPendingAutoPrompt,
    recordRestoreResult,
    isBackupInProgress: () => _backupLock,
  };

})();

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => FolderSetup.init());
}
