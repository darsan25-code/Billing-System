# PHASE 3.2A.3 — BACKUP & RECOVERY HARDENING
**Project:** Sree Vel Murugan Hardware and Tiles – Billing System

---

## 1. Files Inspected and Modified

### Inspected (Read-Only Reference)
- `index.html` — verified global IIFE script load order (`diskStorage.js`, `db.js`, `Settings.js`, `storage-helper.js`, `folder-setup.js`, `app.js`).
- `src/app.js` — verified `DB.initAsync()` startup lifecycle.
- `src/utils/safety-checks.js` — verified bill pre-save validation (unchanged).
- `src/pages/Billing/Billing.js` — verified `_saveDraft()` draft persistence (`svmh_billing_draft`), confirming independence from daily backup scheduling.
- `src/pages/Settings/Settings.css` — verified grid and card styling.

### Modified Files
1. **`src/database/diskStorage.js`**
   - Added `hasActiveFolderHandle()` and `setDirectoryHandle()` on `DiskStorage`.
   - Updated `writeBackupToFolder(fileName, content)` to write binary `.zip` bytes cleanly into `backups/` when an active File System Access directory handle is granted.
   - Fixed `getStorageStats()` to guard against non-string entries during `localStorage` size estimation.
   - Updated `exportBackupPackage()` to include `productHistory` and `archivedInvoices`.
2. **`src/database/db.js`**
   - Added pure-JS deterministic SHA-256 (`_sha256Hex`) and secret-key sanitization (`_sanitizeObjectSecrets`, excluding keys matching secrets, API keys, service-role keys, tokens, passwords, and `env`).
   - Upgraded `DB.backupData()` (preserving `version: '1.0.0'` for backward compatibility while adding `backupFormatVersion: '2.0'`, `appVersion: '2.0-local'`, `createdAt`, `recordCounts`, `checksumAlgorithm: 'sha256'`, `checksum`, and including `archivedInvoices`, `productHistory`, `deletedBills`, `billItems`, `meta`, sanitized `settings`, `products`, `customers`, `bills`).
   - Added `DB.validateBackup()`, hardened `DB.restoreData()` with strict version/collection/checksum checks, pre-restore snapshot creation (`svmh_backup_before_restore`), and full table + settings + archival rollback on failure.
   - Added `async DB.restoreDataSafe()` to await pending IndexedDB syncs, apply restore, sync IndexedDB, and roll back both `localStorage` and IndexedDB if `IndexedDB` sync fails.
   - Exposed `waitForPendingSync`, `ready`, `computeChecksum`, and `getMeta` on `DB`.
3. **`src/utils/storage-helper.js`**
   - Implemented standard PKZIP archive writer (`createZipArchive`) with IEEE 802.3 CRC-32 (`crc32`), timestamped filename builder (`formatBackupFilename` → `SVMH_Backup_YYYY-MM-DD_HHMMSS.zip`), and `buildFullBackupZip()`.
   - Replaced permissive ZIP fallback scanning with strict PKZIP Central Directory + Local Header + CRC-32 validation (`extractJsonFromZip`, supporting Stored method `0` and Deflate-raw method `8`), rejecting non-PK `.zip` files cleanly in `readBackupFile()`.
   - Updated `previewBackup()` and added `restoreDataSafe()`.
4. **`src/utils/folder-setup.js`**
   - Added `runManualBackup()` ("Backup Now") with concurrency lock (`_backupLock`), awaiting pending DB/IDB sync, generating downloadable `.zip` (`SVMH_Backup_YYYY-MM-DD_HHMMSS.zip`), optionally writing to active `DiskStorage` folder, and working even when auto-backup is disabled.
   - Upgraded `checkAutoBackup(nowOverride)` for daily 7:30 PM local time (`19:30`), once-per-calendar-day execution (`lastScheduledSlotDate` / `lastPromptedSlotDate`), missed-backup catch-up on next startup when the app was closed across 7:30 PM, and honest File System Access reporting (never updating `lastSuccessfulAutoBackup` unless a file write actually succeeds).
   - Added `getBackupState()`, `setAutoBackupEnabled()`, `clearPendingAutoPrompt()`, and `recordRestoreResult()` persisted in `svmh_backup_state`.
5. **`src/pages/Settings/Settings.js`**
   - Added full-width **Backup & ZIP Package System** controls: **Backup Now (ZIP)**, **Export ZIP Package**, **Restore ZIP / JSON** (`accept=".zip,.json"`), **Daily Automatic Backup (7:30 PM)** toggle, and **Backup & Recovery History** panel showing overall status badge, Last Successful Manual Backup (date/time, filename, size, method), Last Successful Automatic Backup (date/time, filename, size, method), honest status/error banners, and Recent Restore History.
   - Added pre-confirmation **Confirm Safe Restore** summary modal displaying file name, format version, created timestamp, SHA-256 checksum verification status, and record counts before confirming restore.
6. **`tests/run-tests.js`**
   - Updated `MockBlob` in `createRichDomEnv` for cross-realm `Uint8Array` `arrayBuffer()` support and wired `window.dispatchEvent` into `mockDoc._fire`.
   - Added `runPhase32A3Tests()` (Tests 37–50) covering all 14 Phase 3.2A.3 test requirements.
7. **`PHASE-3.2A.3-IMPLEMENTATION-REPORT.md`** — this report.

---

## 2. Backup Architecture

- **Archive Container:** Standard PKZIP (`.zip`) with two entries:
  1. `backup.json` — full JSON payload containing `products`, `customers`, `bills` (active), `deletedBills` (trash), `billItems`, `productHistory`, sanitized `settings`, `meta` (counters/init metadata), and `archivedInvoices`, plus `backupFormatVersion: '2.0'`, `version: '1.0.0'`, `appVersion: '2.0-local'`, `createdAt`, `recordCounts`, and `checksum` (`sha256` over `data`).
  2. `manifest.json` — compact summary metadata & SHA-256 digest.
- **No Secrets:** Any keys matching `secret`, `apiKey`, `serviceRole`, `anonKey`, `password`, `privateKey`, `accessToken`, `refreshToken`, or `env` are stripped from backup snapshots.
- **Storage Isolation:** Preserves existing IndexedDB stores (`SVMH_Billing_DurableStore`, v1) and `localStorage` table keys without database schema changes.

---

## 3. Manual & Scheduled Backup Behaviour

### Manual Backup Now (`FolderSetup.runManualBackup`)
- Triggered by **💾 Backup Now (ZIP)** or **📦 Export ZIP Package** in Settings.
- Works even when **Daily Automatic Backup** is unchecked.
- Prevents simultaneous runs via `_backupLock` and disables backup buttons while running.
- Waits for `DB.waitForPendingSync()` + `DB.syncToIndexedDB()`, builds `SVMH_Backup_YYYY-MM-DD_HHMMSS.zip`, triggers browser ZIP download (`Blob` + `a[download].click()`), and writes binary `.zip` bytes to the active `DiskStorage` folder if a directory handle is granted.
- Records `lastSuccessfulManualBackup` (date/time, filename, size, method) only after download/write completes.

### Daily Automatic Backup (7:30 PM Local Time, `FolderSetup.checkAutoBackup`)
- Runs at startup (after `DB.ready()`) and every 60 seconds via `setInterval`, completely independent from Billing's draft auto-save.
- **Once per calendar day:** Tracks `lastScheduledSlotDate` (`YYYY-MM-DD` local time) so page refreshes or repeated timer ticks do not create duplicates.
- **Missed schedule catch-up:** If the app has historical data from before today and missed yesterday's 7:30 PM slot while closed, opening the app next morning runs a single `missed_catchup` backup for yesterday's slot without blocking today's upcoming 7:30 PM slot.
- **Actual File System Access API Behaviour (Important Browser Constraint):**
  - Unattended background browser downloads cannot be guaranteed when closed or without a user gesture, and client JS cannot verify whether the OS completed an unattended `a.click()` download.
  - Because File System Access API directory handles (`_dirHandle` from `window.showDirectoryPicker`) live only in active session memory unless re-granted by the user after a browser reload, silent unattended `.zip` disk writes only occur when an active writable folder handle exists in the current session.
  - If no active folder handle is present (or disk write fails), `FolderSetup` **never** marks `lastSuccessfulAutoBackup` as succeeded; instead it sets `lastBackupAttempt.status` to `action_required` or `failed` and displays an honest warning prompting the user to re-select the storage folder or click **Backup Now**.

---

## 4. Restore Safety Behaviour

1. Reads `.zip` or `.json` file (`StorageHelper.readBackupFile`) — enforces valid PKZIP headers and CRC-32 checksum on every extracted ZIP entry.
2. Parses JSON and runs `DB.validateBackup()` — verifies system identifier, supported version, collection types/record objects, and SHA-256 integrity checksum (rejecting tampered/corrupted files before touching any state).
3. Displays the **Confirm Safe Restore** summary modal with version, timestamp, checksum verification badge, and exact record counts (`products`, `customers`, `bills`, `deletedBills`, `billItems`, `productHistory`).
4. On confirmation (`DB.restoreDataSafe`):
   - Waits for pending IndexedDB syncs.
   - Saves current live state into `svmh_backup_before_restore` before overwriting.
   - Restores all collections consistently (`products`, `customers`, merged active + trash `bills`, `bill_items`, `product_history`, `settings`, `meta`, `archived_invoices`), re-initializes `DB`, and awaits `DB.syncToIndexedDB()`.
   - Rolls back `localStorage`, in-memory DB cache, and IndexedDB if any step throws or IndexedDB sync fails.

---

## 5. Automated Test Results

- **`node --check`** (`diskStorage.js`, `db.js`, `storage-helper.js`, `folder-setup.js`, `Settings.js`, `run-tests.js`): `SYNTAX_EXIT=0`.
- **`git diff --check`**: Exited `0` with zero whitespace/conflict errors.
- **`node tests/run-tests.js`**: **`50 PASSED, 0 FAILED (TOTAL: 50)`** (exit `0`):
  - Tests 1–16 (v1.0 regression): 16 passed.
  - Tests 17–24 (Phase 3.2A): 8 passed.
  - Tests 25–32 (Phase 3.2A.1): 8 passed.
  - Tests 33–36 (Phase 3.2A.2): 4 passed.
  - Tests 37–50 (Phase 3.2A.3): 14 passed (covering all 14 checklist scenarios: manual ZIP download & concurrency lock, manual when auto disabled, complete collections & secret exclusion, `SVMH_Backup_YYYY-MM-DD_HHMMSS.zip` naming, once-per-day auto schedule, missed catch-up on startup, invalid/CRC-corrupted ZIP rejection, corrupted JSON/checksum/version rejection, pre-restore snapshot, full ZIP restore round-trip, restore failure rollback for both `localStorage` & IndexedDB, post-restore IDB/LS consistency across restart, zero false success UI states, and independence from draft auto-save).

---

## 6. Browser Manual Verification Requirements

Because live Chrome DevTools automation remained disconnected without `DevToolsActivePort`, manually verify in **Google Chrome / Microsoft Edge**:
1. Open **Settings → Backup & ZIP Package System**, click **💾 Backup Now (ZIP)**, confirm `SVMH_Backup_YYYY-MM-DD_HHMMSS.zip` downloads, extract it in Windows Explorer to confirm `backup.json` and `manifest.json` open cleanly, and verify Backup History shows the timestamp, filename, size, and method.
2. Uncheck **Daily Automatic Backup**, save/toggle, click **Backup Now (ZIP)**, and verify manual backup still downloads.
3. Click **📁 Change storage folder**, grant permission to a local test folder, and verify `.zip` backups appear under its `backups/` subfolder.
4. Select a valid `.zip` via **📤 Restore ZIP / JSON**, verify the **Confirm Safe Restore** summary modal displays accurate record counts and `✓ SHA-256 Checksum Verified`, then test uploading a corrupted text file renamed `.zip` and confirm it is rejected cleanly without modifying data.

---

## 7. Known Limitations

- **File System Access API Session Persistence:** In Chrome/Edge, directory handles granted via `showDirectoryPicker` require explicit user re-selection or permission prompt after closing/reopening the browser, so silent unattended 7:30 PM `.zip` disk writes require an active browser session with granted folder permission (otherwise Settings honestly reports `Folder Permission Needed` until the user clicks **Backup Now** or re-links the folder).
- **PKZIP Compression Method:** Newly created backups use standard PKZIP Stored (method `0`) with IEEE CRC-32 for universal browser/`file://`/Node compatibility without external libraries; larger databases remain uncompressed (~plain JSON size). Existing Deflate-raw (method `8`) ZIP files remain readable during restore in browsers supporting `DecompressionStream`.
