/**
 * storage-helper.js – Safe Data Storage, ZIP Archive & Backup Validation Utility
 *
 * Provides non-destructive ZIP/JSON backup creation, strict archive/checksum
 * validation, pre-restore snapshot creation, and atomic rollback helpers.
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const StorageHelper = (() => {

  const PFX = 'svmh_';

  /* ── UTF-8 & CRC-32 Helpers (Pure JS, works on file://, http://, https:// & Node) ── */
  function _toUtf8Bytes(str) {
    const s = String(str ?? '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c < 0xd800 || c >= 0xe000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      else {
        i++;
        c = 0x10000 + (((c & 0x3ff) << 10) | (s.charCodeAt(i) & 0x3ff));
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function _fromUtf8Bytes(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    let str = '';
    for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(str));
  }

  const _CRC_TABLE = (() => {
    const tbl = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[n] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(uint8) {
    let crc = 0xffffffff;
    for (let i = 0; i < uint8.length; i++) {
      crc = _CRC_TABLE[(crc ^ uint8[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function formatBackupFilename(date = new Date(), ext = 'zip') {
    const d = (date instanceof Date && !isNaN(date.getTime())) ? date : new Date();
    const YYYY = d.getFullYear();
    const MM = String(d.getMonth() + 1).padStart(2, '0');
    const DD = String(d.getDate()).padStart(2, '0');
    const HH = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `SVMH_Backup_${YYYY}-${MM}-${DD}_${HH}${mm}${ss}.${ext}`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }

  /* ── Standard PKZIP Builder (Store / Method 0 with IEEE CRC-32) ── */
  function createZipArchive(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('Cannot build empty ZIP archive.');
    }

    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
    const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

    for (const entry of entries) {
      const nameBytes = _toUtf8Bytes(entry.name);
      const dataBytes = (entry.bytes instanceof Uint8Array) ? entry.bytes : _toUtf8Bytes(entry.content || '');
      const entryCrc = crc32(dataBytes);
      const size = dataBytes.length;

      // Local file header (30 bytes + filename)
      const lfh = new Uint8Array(30 + nameBytes.length);
      const ldv = new DataView(lfh.buffer);
      ldv.setUint32(0, 0x04034b50, true);
      ldv.setUint16(4, 20, true);
      ldv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      ldv.setUint16(8, 0, true);      // Method 0 (Stored)
      ldv.setUint16(10, dosTime, true);
      ldv.setUint16(12, dosDate, true);
      ldv.setUint32(14, entryCrc, true);
      ldv.setUint32(18, size, true);
      ldv.setUint32(22, size, true);
      ldv.setUint16(26, nameBytes.length, true);
      ldv.setUint16(28, 0, true);
      lfh.set(nameBytes, 30);

      localChunks.push(lfh, dataBytes);

      // Central directory header (46 bytes + filename)
      const cdh = new Uint8Array(46 + nameBytes.length);
      const cdv = new DataView(cdh.buffer);
      cdv.setUint32(0, 0x02014b50, true);
      cdv.setUint16(4, 20, true);
      cdv.setUint16(6, 20, true);
      cdv.setUint16(8, 0x0800, true);
      cdv.setUint16(10, 0, true);
      cdv.setUint16(12, dosTime, true);
      cdv.setUint16(14, dosDate, true);
      cdv.setUint32(16, entryCrc, true);
      cdv.setUint32(20, size, true);
      cdv.setUint32(24, size, true);
      cdv.setUint16(28, nameBytes.length, true);
      cdv.setUint16(30, 0, true);
      cdv.setUint16(32, 0, true);
      cdv.setUint16(34, 0, true);
      cdv.setUint16(36, 0, true);
      cdv.setUint32(38, 0, true);
      cdv.setUint32(42, offset, true);
      cdh.set(nameBytes, 46);

      centralChunks.push(cdh);
      offset += lfh.length + size;
    }

    const centralOffset = offset;
    let centralSize = 0;
    centralChunks.forEach(c => { centralSize += c.length; });

    // End of central directory record (22 bytes)
    const eocd = new Uint8Array(22);
    const edv = new DataView(eocd.buffer);
    edv.setUint32(0, 0x06054b50, true);
    edv.setUint16(4, 0, true);
    edv.setUint16(6, 0, true);
    edv.setUint16(8, entries.length, true);
    edv.setUint16(10, entries.length, true);
    edv.setUint32(12, centralSize, true);
    edv.setUint32(16, centralOffset, true);
    edv.setUint16(20, 0, true);

    const totalLen = offset + centralSize + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    localChunks.forEach(c => { out.set(c, pos); pos += c.length; });
    centralChunks.forEach(c => { out.set(c, pos); pos += c.length; });
    out.set(eocd, pos);

    const blob = (typeof Blob !== 'undefined') ? new Blob([out], { type: 'application/zip' }) : null;
    return { bytes: out, blob, sizeBytes: out.length };
  }

  /* ── Strict PKZIP Reader & CRC-32 Validator ────────────────────── */
  async function extractJsonFromZip(arrayBuffer) {
    const bytes = (arrayBuffer instanceof Uint8Array) ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (bytes.length < 30) throw new Error('Invalid ZIP archive: file too small.');

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Find EOCD record (search backward up to 64KB + 22 bytes)
    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (totalEntries === 0 || cdOffset + cdSize > eocdOffset) {
      throw new Error('Invalid or truncated ZIP central directory.');
    }

    // Walk Central Directory entries
    const candidates = [];
    let cdPos = cdOffset;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (cdPos + 46 > eocdOffset || view.getUint32(cdPos, true) !== 0x02014b50) {
        throw new Error('Corrupted ZIP central directory entry.');
      }
      const compMethod = view.getUint16(cdPos + 10, true);
      const expectedCrc = view.getUint32(cdPos + 16, true);
      const compSize = view.getUint32(cdPos + 20, true);
      const uncompSize = view.getUint32(cdPos + 24, true);
      const nameLen = view.getUint16(cdPos + 28, true);
      const extraLen = view.getUint16(cdPos + 30, true);
      const commentLen = view.getUint16(cdPos + 32, true);
      const localOffset = view.getUint32(cdPos + 42, true);
      const nameBytes = bytes.subarray(cdPos + 46, cdPos + 46 + nameLen);
      const entryName = _fromUtf8Bytes(nameBytes);
      cdPos += 46 + nameLen + extraLen + commentLen;

      candidates.push({ entryName, compMethod, expectedCrc, compSize, uncompSize, localOffset });
    }

    // Prefer backup.json, otherwise first *.json (not manifest.json unless sole json)
    const target =
      candidates.find(c => /(^|\/)backup\.json$/i.test(c.entryName)) ||
      candidates.find(c => /\.json$/i.test(c.entryName) && !/manifest\.json$/i.test(c.entryName)) ||
      candidates.find(c => /\.json$/i.test(c.entryName));

    if (!target) {
      throw new Error('ZIP archive does not contain a backup JSON payload.');
    }
    if (target.localOffset + 30 > bytes.length || view.getUint32(target.localOffset, true) !== 0x04034b50) {
      throw new Error('Corrupted ZIP local file header.');
    }

    const lfNameLen = view.getUint16(target.localOffset + 26, true);
    const lfExtraLen = view.getUint16(target.localOffset + 28, true);
    const dataOffset = target.localOffset + 30 + lfNameLen + lfExtraLen;
    if (dataOffset + target.compSize > cdOffset) {
      throw new Error('Truncated ZIP entry payload.');
    }

    const compBytes = bytes.subarray(dataOffset, dataOffset + target.compSize);
    let outBytes;
    if (target.compMethod === 0) {
      outBytes = compBytes;
    } else if (target.compMethod === 8 && typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compBytes);
      writer.close();
      const decompressedBuffer = await new Response(ds.readable).arrayBuffer();
      outBytes = new Uint8Array(decompressedBuffer);
    } else {
      throw new Error(`Unsupported ZIP compression method (${target.compMethod}).`);
    }

    if (outBytes.length !== target.uncompSize) {
      throw new Error('Corrupted ZIP entry: uncompressed size mismatch.');
    }
    if (crc32(outBytes) !== target.expectedCrc) {
      throw new Error('Corrupted ZIP entry: CRC-32 checksum mismatch.');
    }

    return _fromUtf8Bytes(outBytes);
  }

  function backupData() {
    if (typeof DB !== 'undefined' && typeof DB.backupData === 'function') {
      return DB.backupData();
    }
    try {
      const data = {
        version: '1.0.0',
        backupFormatVersion: '2.0',
        createdAt: new Date().toISOString(),
        products:  JSON.parse(localStorage.getItem(PFX + 'products')  || '[]'),
        customers: JSON.parse(localStorage.getItem(PFX + 'customers') || '[]'),
        bills:     JSON.parse(localStorage.getItem(PFX + 'bills')     || '[]'),
        billItems: JSON.parse(localStorage.getItem(PFX + 'bill_items')|| '[]'),
        productHistory: JSON.parse(localStorage.getItem(PFX + 'product_history') || '[]'),
        settings:  JSON.parse(localStorage.getItem(PFX + 'settings')  || '{}'),
        meta:      JSON.parse(localStorage.getItem(PFX + 'meta')      || '{}'),
      };
      return JSON.stringify(data, null, 2);
    } catch (e) {
      console.error('[StorageHelper] Backup error:', e);
      return '{}';
    }
  }

  async function buildFullBackupZip(options = {}) {
    if (typeof DB !== 'undefined' && typeof DB.waitForPendingSync === 'function') {
      await DB.waitForPendingSync();
      if (typeof DB.syncToIndexedDB === 'function') {
        await DB.syncToIndexedDB();
      }
    }

    const now = (options.date instanceof Date) ? options.date : new Date();
    const jsonString = backupData();
    const parsed = JSON.parse(jsonString);
    const fileName = formatBackupFilename(now, 'zip');

    const manifest = {
      system: parsed.system || 'SVMH_BILLING_SYSTEM',
      backupFormatVersion: parsed.backupFormatVersion || '2.0',
      appVersion: parsed.appVersion || '2.0-local',
      createdAt: parsed.createdAt || parsed.exportedAt || now.toISOString(),
      recordCounts: parsed.recordCounts || {},
      checksumAlgorithm: parsed.checksumAlgorithm || 'sha256',
      checksum: parsed.checksum || null,
      primaryFile: 'backup.json',
    };

    const archive = createZipArchive([
      { name: 'backup.json', content: jsonString },
      { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    ]);

    return {
      fileName,
      jsonString,
      parsed,
      bytes: archive.bytes,
      blob: archive.blob,
      sizeBytes: archive.sizeBytes,
      checksum: parsed.checksum || null,
      recordCounts: parsed.recordCounts || {},
      createdAt: parsed.createdAt || now.toISOString(),
    };
  }

  function exportData(filename) {
    try {
      const jsonStr = backupData();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = filename || formatBackupFilename(new Date(), 'json');
      link.click();
      return true;
    } catch (e) {
      console.error('[StorageHelper] Export error:', e);
      return false;
    }
  }

  async function readBackupFile(file) {
    const buffer = await new Promise((resolve, reject) => {
      if (file && typeof file.arrayBuffer === 'function') {
        file.arrayBuffer().then(resolve, reject);
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Failed to read backup file content'));
      reader.readAsArrayBuffer(file);
    });

    const view = new Uint8Array(buffer);
    const isZipName = Boolean(file && typeof file.name === 'string' && /\.zip$/i.test(file.name));
    const hasPkSig = view.length >= 4 && view[0] === 0x50 && view[1] === 0x4B && view[2] === 0x03 && view[3] === 0x04;

    if (isZipName || hasPkSig) {
      if (!hasPkSig) {
        throw new Error('Invalid ZIP file: missing PK archive header.');
      }
      return await extractJsonFromZip(buffer);
    }

    return _fromUtf8Bytes(view);
  }

  /** Read file content and generate validated preview metadata. */
  function previewBackup(jsonStr) {
    if (typeof DB !== 'undefined' && typeof DB.validateBackup === 'function') {
      const res = DB.validateBackup(jsonStr);
      if (!res.success) return { success: false, error: res.error };
      return {
        success: true,
        backupFormatVersion: res.backupFormatVersion,
        version: res.version,
        appVersion: res.appVersion,
        createdAt: res.createdAt,
        hasChecksum: res.hasChecksum,
        checksumVerified: res.checksumVerified,
        recordCounts: res.recordCounts,
        billsCount: res.recordCounts.bills,
        productsCount: res.recordCounts.products,
        customersCount: res.recordCounts.customers,
        data: res.tables,
      };
    }

    try {
      const data = JSON.parse(jsonStr);
      const payload = data.data || data.folders || data;
      return {
        success: true,
        billsCount: (payload.bills || []).length,
        productsCount: (payload.products || []).length,
        customersCount: (payload.customers || []).length,
        data: payload,
      };
    } catch (e) {
      return { success: false, error: 'Invalid JSON backup file' };
    }
  }

  /** Restore backup after creating safety snapshot. */
  function restoreData(jsonStr) {
    if (typeof DB !== 'undefined' && DB.restoreData) {
      return DB.restoreData(jsonStr);
    }
    return { success: false, error: 'Database module unavailable for restore.' };
  }

  async function restoreDataSafe(jsonStr) {
    if (typeof DB !== 'undefined' && typeof DB.restoreDataSafe === 'function') {
      return await DB.restoreDataSafe(jsonStr);
    }
    return restoreData(jsonStr);
  }

  return {
    backupData,
    buildFullBackupZip,
    createZipArchive,
    extractJsonFromZip,
    crc32,
    formatBackupFilename,
    formatBytes,
    exportData,
    previewBackup,
    readBackupFile,
    restoreData,
    restoreDataSafe,
  };

})();
