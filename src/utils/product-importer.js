/**
 * product-importer.js – Bulk Product Catalogue Parser & Extraction Engine
 *
 * Supports local extraction from:
 *   • Excel (.xlsx via PKZIP + XML + SharedStrings)
 *   • CSV (.csv RFC-4180 / delimiter-aware)
 *   • Text-based PDF (.pdf stream FlateDecode + BT/ET text operators)
 *
 * Rejects scanned/image-only PDFs clearly without OCR guessing.
 * Strictly separates Product Code and HSN Code, never invents missing
 * HSN codes or GST rates, preserves decimals and original units.
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const ProductImporter = (() => {

  function _decodeUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function _decodeLatin1(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function _unescapeXml(str) {
    return String(str || '')
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }

  /* ── Shared PKZIP Multi-Entry Extractor (Method 0 & Method 8) ─── */
  async function _inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const ab = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(ab);
    }
    throw new Error('Deflate decompression (DecompressionStream) is not supported in this environment.');
  }

  async function _inflateZlib(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      try {
        const ds = new DecompressionStream('deflate');
        const writer = ds.writable.getWriter();
        writer.write(bytes);
        writer.close();
        const ab = await new Response(ds.readable).arrayBuffer();
        return new Uint8Array(ab);
      } catch {
        // Fallback: strip 2-byte zlib header if present and try deflate-raw
        if (bytes.length > 6) {
          return await _inflateRaw(bytes.subarray(2, bytes.length - 4));
        }
        throw new Error('Failed to inflate PDF FlateDecode stream.');
      }
    }
    throw new Error('DecompressionStream is not supported in this environment.');
  }

  async function _unzipAllEntries(arrayBuffer) {
    const bytes = (arrayBuffer instanceof Uint8Array) ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (bytes.length < 22) throw new Error('Invalid archive: file too small.');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('Invalid .xlsx/.zip archive: missing central directory.');

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize > eocdOffset) throw new Error('Corrupted archive central directory.');

    const entries = new Map();
    let cdPos = cdOffset;
    for (let idx = 0; idx < totalEntries; idx++) {
      if (cdPos + 46 > eocdOffset || view.getUint32(cdPos, true) !== 0x02014b50) break;
      const compMethod = view.getUint16(cdPos + 10, true);
      const compSize = view.getUint32(cdPos + 20, true);
      const uncompSize = view.getUint32(cdPos + 24, true);
      const nameLen = view.getUint16(cdPos + 28, true);
      const extraLen = view.getUint16(cdPos + 30, true);
      const commentLen = view.getUint16(cdPos + 32, true);
      const localOffset = view.getUint32(cdPos + 42, true);
      const entryName = _decodeUtf8(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen)).replace(/\\/g, '/');
      cdPos += 46 + nameLen + extraLen + commentLen;

      if (entryName.endsWith('/')) continue;
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
      const lfNameLen = view.getUint16(localOffset + 26, true);
      const lfExtraLen = view.getUint16(localOffset + 28, true);
      const dataOffset = localOffset + 30 + lfNameLen + lfExtraLen;
      if (dataOffset + compSize > cdOffset) continue;

      const compBytes = bytes.subarray(dataOffset, dataOffset + compSize);
      let outBytes;
      if (compMethod === 0) {
        outBytes = compBytes;
      } else if (compMethod === 8) {
        outBytes = await _inflateRaw(compBytes);
      } else {
        throw new Error(`Unsupported compression method (${compMethod}) in archive entry ${entryName}`);
      }
      if (uncompSize > 0 && outBytes.length !== uncompSize) {
        throw new Error(`Corrupted archive entry: size mismatch in ${entryName}`);
      }
      entries.set(entryName, outBytes);
    }
    return entries;
  }

  /* ── 1. CSV Parser ───────────────────────────────────────────── */
  function _detectDelimiter(text) {
    const firstLine = (String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).find(l => l.trim().length > 0)) || '';
    const counts = {
      ',': (firstLine.match(/,/g) || []).length,
      ';': (firstLine.match(/;/g) || []).length,
      '\t': (firstLine.match(/\t/g) || []).length,
    };
    if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t';
    if (counts[';'] > counts[',']) return ';';
    return ',';
  }

  function parseCsvText(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    const delimiter = _detectDelimiter(text);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === delimiter) {
          row.push(field.trim());
          field = '';
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          row.push(field.trim());
          if (row.some(c => c !== '')) rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field.trim());
          if (row.some(c => c !== '')) rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    row.push(field.trim());
    if (row.some(c => c !== '')) rows.push(row);
    return rows;
  }

  /* ── 2. Excel (.xlsx) Parser ─────────────────────────────────── */
  function _colLettersToIndex(letters) {
    let col = 0;
    const s = String(letters || '').toUpperCase();
    for (let i = 0; i < s.length; i++) {
      col = col * 26 + (s.charCodeAt(i) - 64);
    }
    return Math.max(0, col - 1);
  }

  function _parseSharedStringsXml(xmlText) {
    const out = [];
    const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = siRe.exec(xmlText)) !== null) {
      const inner = m[1];
      const parts = [];
      const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tm;
      while ((tm = tRe.exec(inner)) !== null) {
        parts.push(_unescapeXml(tm[1]));
      }
      out.push(parts.join(''));
    }
    return out;
  }

  function _parseSheetXml(xmlText, sharedStrings = []) {
    const rows = [];
    const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(xmlText)) !== null) {
      const rowContent = rm[1];
      const cells = [];
      let autoCol = 0;
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g;
      let cm;
      while ((cm = cellRe.exec(rowContent)) !== null) {
        const attrs = cm[1] !== undefined ? cm[1] : (cm[3] || '');
        const body = cm[2] || '';
        const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
        const colIdx = refMatch ? _colLettersToIndex(refMatch[1]) : autoCol;
        autoCol = colIdx + 1;

        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch ? typeMatch[1] : 'n';

        let value = '';
        if (cellType === 'inlineStr') {
          const tParts = [];
          const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
          let tm;
          while ((tm = tRe.exec(body)) !== null) tParts.push(_unescapeXml(tm[1]));
          value = tParts.join('');
        } else {
          const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawV = vMatch ? _unescapeXml(vMatch[1]) : '';
          if (cellType === 's') {
            const idx = parseInt(rawV, 10);
            value = (!isNaN(idx) && sharedStrings[idx] !== undefined) ? sharedStrings[idx] : '';
          } else {
            value = rawV;
          }
        }
        cells[colIdx] = String(value ?? '').trim();
      }
      for (let i = 0; i < cells.length; i++) {
        if (cells[i] === undefined) cells[i] = '';
      }
      if (cells.some(c => c !== '')) rows.push(cells);
    }
    return rows;
  }

  async function parseXlsxBuffer(arrayBuffer) {
    const bytes = (arrayBuffer instanceof Uint8Array) ? arrayBuffer : new Uint8Array(arrayBuffer);
    // Reject legacy BIFF8 binary .xls cleanly
    if (bytes.length >= 4 && bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0) {
      throw new Error('Legacy binary .xls files are not supported. Please save as Excel (.xlsx) or CSV (.csv).');
    }

    const entries = await _unzipAllEntries(arrayBuffer);
    const ssBytes = entries.get('xl/sharedStrings.xml');
    const sharedStrings = ssBytes ? _parseSharedStringsXml(_decodeUtf8(ssBytes)) : [];

    // Resolve first worksheet path via workbook.xml + workbook.xml.rels if available
    let sheetPath = null;
    const wbBytes = entries.get('xl/workbook.xml');
    const relsBytes = entries.get('xl/_rels/workbook.xml.rels');
    if (wbBytes && relsBytes) {
      const wbXml = _decodeUtf8(wbBytes);
      const relsXml = _decodeUtf8(relsBytes);
      const rIdMatch = wbXml.match(/<sheet\b[^>]*\br:id="([^"]+)"/i);
      if (rIdMatch) {
        const rid = rIdMatch[1];
        const relRe = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`, 'i');
        const targetMatch = relsXml.match(relRe) || relsXml.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`, 'i'));
        if (targetMatch) {
          const tgt = targetMatch[1].replace(/^\/+/, '');
          sheetPath = tgt.startsWith('xl/') ? tgt : `xl/${tgt}`;
        }
      }
    }
    if (!sheetPath || !entries.has(sheetPath)) {
      sheetPath = Array.from(entries.keys()).find(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
    }
    if (!sheetPath || !entries.has(sheetPath)) {
      throw new Error('Invalid Excel (.xlsx) file: no worksheet data found.');
    }

    const sheetXml = _decodeUtf8(entries.get(sheetPath));
    return _parseSheetXml(sheetXml, sharedStrings);
  }

  /* ── 3. Text-Based PDF Parser & Scanned-PDF Detector ─────────── */
  function _decodePdfLiteralString(raw) {
    let out = '';
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (ch === '\\' && i + 1 < raw.length) {
        const next = raw[i + 1];
        if (next === 'n') { out += '\n'; i++; }
        else if (next === 'r') { out += '\r'; i++; }
        else if (next === 't') { out += '\t'; i++; }
        else if (next === 'b') { out += '\b'; i++; }
        else if (next === 'f') { out += '\f'; i++; }
        else if (next === '(' || next === ')' || next === '\\') { out += next; i++; }
        else if (/[0-7]/.test(next)) {
          const oct = raw.substr(i + 1, 3).match(/^[0-7]{1,3}/)[0];
          out += String.fromCharCode(parseInt(oct, 8));
          i += oct.length;
        } else {
          out += next;
          i++;
        }
      } else {
        out += ch;
      }
    }
    return out;
  }

  function _decodePdfHexString(hex) {
    const clean = hex.replace(/\s+/g, '');
    if (clean.length < 2) return '';
    if (clean.toUpperCase().startsWith('FEFF')) {
      let out = '';
      for (let i = 4; i + 3 < clean.length; i += 4) {
        out += String.fromCharCode(parseInt(clean.substr(i, 4), 16));
      }
      return out;
    }
    let out = '';
    for (let i = 0; i + 1 < clean.length; i += 2) {
      out += String.fromCharCode(parseInt(clean.substr(i, 2), 16));
    }
    return out;
  }

  function _extractTextLinesFromPdfContent(contentStr) {
    const lines = [];
    let currentLine = [];
    const flushLine = () => {
      const joined = currentLine.join(' ')
        .replace(/ *\t */g, '\t')
        .replace(/ {2,}/g, ' ')
        .trim();
      if (joined) lines.push(joined);
      currentLine = [];
    };

    // Split into lines/operations while parsing PDF literal/hex strings and text operators
    let i = 0;
    let inTextObj = false;
    let arrayTokens = null;

    while (i < contentStr.length) {
      const ch = contentStr[i];
      if (ch === '%' ) {
        while (i < contentStr.length && contentStr[i] !== '\n' && contentStr[i] !== '\r') i++;
        continue;
      }
      if (/\s/.test(ch)) { i++; continue; }

      if (ch === '(') {
        let depth = 1;
        let buf = '';
        i++;
        while (i < contentStr.length && depth > 0) {
          const c = contentStr[i];
          if (c === '\\' && i + 1 < contentStr.length) {
            buf += c + contentStr[i + 1];
            i += 2;
            continue;
          }
          if (c === '(') depth++;
          else if (c === ')') {
            depth--;
            if (depth === 0) { i++; break; }
          }
          buf += c;
          i++;
        }
        const decoded = _decodePdfLiteralString(buf);
        if (arrayTokens) arrayTokens.push({ type: 'str', val: decoded });
        else arrayTokens = [{ type: 'str', val: decoded }];
        continue;
      }

      if (ch === '<' && contentStr[i + 1] !== '<') {
        const end = contentStr.indexOf('>', i + 1);
        if (end !== -1) {
          const decoded = _decodePdfHexString(contentStr.slice(i + 1, end));
          if (arrayTokens) arrayTokens.push({ type: 'str', val: decoded });
          else arrayTokens = [{ type: 'str', val: decoded }];
          i = end + 1;
          continue;
        }
      }

      if (ch === '[') {
        arrayTokens = [];
        i++;
        continue;
      }

      if (ch === ']') {
        i++;
        continue;
      }

      // Read word/number token
      let tok = '';
      while (i < contentStr.length && !/[\s()\[\]<>\/%]/.test(contentStr[i])) {
        tok += contentStr[i++];
      }
      if (!tok) { i++; continue; }

      if (tok === 'BT') {
        inTextObj = true;
      } else if (tok === 'ET') {
        flushLine();
        inTextObj = false;
      } else if (inTextObj && (tok === 'Td' || tok === 'TD' || tok === 'T*' || tok === 'Tm')) {
        if (tok === 'T*') {
          flushLine();
        } else if (tok === 'Td' || tok === 'TD') {
          const ty = parseFloat(arrayTokens?.[arrayTokens.length - 1]?.val ?? 0);
          if (!isNaN(ty) && Math.abs(ty) > 1) flushLine();
          else if (currentLine.length > 0) currentLine.push('\t');
        } else if (tok === 'Tm') {
          flushLine();
        }
        arrayTokens = null;
      } else if (inTextObj && (tok === 'Tj' || tok === 'TJ' || tok === "'" || tok === '"')) {
        if (tok === "'" || tok === '"') flushLine();
        if (Array.isArray(arrayTokens)) {
          let segment = '';
          for (const item of arrayTokens) {
            if (item.type === 'str') segment += item.val;
            else if (item.type === 'num' && item.val < -180) segment += '\t';
          }
          if (segment.trim()) currentLine.push(segment.trim());
        }
        arrayTokens = null;
      } else if (/^-?\d+(\.\d+)?$/.test(tok)) {
        if (arrayTokens) arrayTokens.push({ type: 'num', val: parseFloat(tok) });
        else arrayTokens = [{ type: 'num', val: parseFloat(tok) }];
      } else {
        arrayTokens = null;
      }
    }
    flushLine();
    return lines;
  }

  function _splitPdfLineToCells(line) {
    if (line.includes('\t')) {
      return line.split(/\t+/).map(s => s.trim()).filter(s => s !== '');
    }
    if (/\s{2,}/.test(line)) {
      return line.split(/\s{2,}/).map(s => s.trim()).filter(s => s !== '');
    }
    if (line.includes('|')) {
      return line.split('|').map(s => s.trim()).filter(s => s !== '');
    }
    return [line.trim()];
  }

  async function parsePdfBuffer(arrayBuffer) {
    const bytes = (arrayBuffer instanceof Uint8Array) ? arrayBuffer : new Uint8Array(arrayBuffer);
    const rawStr = _decodeLatin1(bytes);
    if (!rawStr.startsWith('%PDF-')) {
      throw new Error('Invalid PDF file: missing %PDF- header.');
    }

    const hasImages = /\/Subtype\s*\/Image\b/.test(rawStr);
    const allLines = [];

    // Locate all stream ... endstream blocks with their preceding dictionary
    let pos = 0;
    while (pos < rawStr.length) {
      const streamIdx = rawStr.indexOf('stream', pos);
      if (streamIdx === -1) break;

      const afterKeyword = rawStr.slice(streamIdx + 6, streamIdx + 8);
      if (!/^(\r\n|\n|\r)/.test(afterKeyword)) {
        pos = streamIdx + 6;
        continue;
      }

      const dataStart = streamIdx + 6 + (afterKeyword.startsWith('\r\n') ? 2 : 1);
      const endIdx = rawStr.indexOf('endstream', dataStart);
      if (endIdx === -1) break;

      let dataEnd = endIdx;
      if (bytes[dataEnd - 1] === 0x0A) dataEnd--;
      if (bytes[dataEnd - 1] === 0x0D) dataEnd--;

      const dictWindow = rawStr.slice(Math.max(0, streamIdx - 400), streamIdx);
      const isImageStream = /\/Subtype\s*\/Image\b/.test(dictWindow);
      const isFlate = /\/FlateDecode\b/.test(dictWindow);

      if (!isImageStream && dataEnd > dataStart) {
        let contentBytes = bytes.subarray(dataStart, dataEnd);
        if (isFlate) {
          try {
            contentBytes = await _inflateZlib(contentBytes);
          } catch {
            contentBytes = null;
          }
        }
        if (contentBytes) {
          const contentText = _decodeLatin1(contentBytes);
          if (contentText.includes('BT') && (contentText.includes('Tj') || contentText.includes('TJ'))) {
            const lines = _extractTextLinesFromPdfContent(contentText);
            allLines.push(...lines);
          }
        }
      }

      pos = endIdx + 9;
    }

    const alphaChars = allLines.join('').replace(/[^A-Za-z0-9]/g, '').length;
    if (allLines.length === 0 || alphaChars < 12) {
      return {
        success: false,
        isScannedPdf: true,
        hasImages,
        error: 'This PDF appears to be scanned or image-only (no selectable text extracted). OCR is not performed automatically to prevent guessing prices or HSN codes. Please export or upload an .xlsx or .csv file, or a text-based PDF.',
      };
    }

    const rows = allLines.map(_splitPdfLineToCells).filter(r => r.length > 0);
    return { success: true, rows, rawLines: allLines };
  }

  /* ── 4. Header Detection & Field Mapping ─────────────────────── */
  const HEADER_ALIASES = {
    productCode:   ['product code', 'item code', 'code', 'sku', 'prd code', 'product id', 'part no', 'part code', 'id'],
    name:          ['product name', 'item name', 'item description', 'description', 'particulars', 'product', 'item', 'name'],
    hsn:           ['hsn code', 'hsn/sac', 'hsn no', 'hsn', 'sac code', 'sac'],
    brand:         ['brand', 'make', 'manufacturer', 'company'],
    model:         ['model no', 'model', 'variant', 'ref', 'specification', 'spec', 'size'],
    category:      ['category', 'product category', 'group', 'dept'],
    unit:          ['unit', 'uom', 'units', 'measure'],
    purchasePrice: ['purchase price', 'cost price', 'buy price', 'landing price', 'cost', 'cp', 'p.rate', 'purchase rate'],
    rate:          ['selling price', 'sale price', 'unit price', 'mrp', 'rate', 'price', 'sp', 'selling rate'],
    gst:           ['gst rate', 'gst %', 'gst%', 'gst', 'tax rate', 'tax %', 'tax'],
    stock:         ['opening stock', 'opening qty', 'stock', 'qty', 'quantity', 'initial stock', 'balance'],
  };

  function _normalizeHeader(cell) {
    return String(cell || '')
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\(₹\)|\(rs\.?\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _matchHeaderField(headerText) {
    const h = _normalizeHeader(headerText);
    if (!h) return null;

    // Strict HSN check BEFORE productCode check
    if (HEADER_ALIASES.hsn.includes(h) || /\bhsn\b|\bsac\b/.test(h)) return 'hsn';
    if (HEADER_ALIASES.productCode.includes(h)) return 'productCode';
    if (HEADER_ALIASES.purchasePrice.includes(h)) return 'purchasePrice';
    if (HEADER_ALIASES.rate.includes(h)) return 'rate';
    if (HEADER_ALIASES.gst.includes(h)) return 'gst';
    if (HEADER_ALIASES.stock.includes(h)) return 'stock';
    if (HEADER_ALIASES.unit.includes(h)) return 'unit';
    if (HEADER_ALIASES.brand.includes(h)) return 'brand';
    if (HEADER_ALIASES.model.includes(h)) return 'model';
    if (HEADER_ALIASES.category.includes(h)) return 'category';
    if (HEADER_ALIASES.name.includes(h)) return 'name';

    // Partial fallbacks (keeping HSN and Product Code strictly separate!)
    for (const [field, list] of Object.entries(HEADER_ALIASES)) {
      if (field === 'hsn' || field === 'productCode') continue;
      if (list.some(alias => h.includes(alias))) return field;
    }
    return null;
  }

  function _isPipeProduct(prod) {
    if (!prod) return false;
    const name = String(prod.name || '').trim();
    const cat  = String(prod.category || '').trim();
    const combined = `${name} ${cat}`.toLowerCase();
    if (!/\b(?:cpvc|upvc|pvc|swr|agri(?:culture)?|electrical|conduit|hdpe|gi)?\s*pipes?\b/i.test(combined)) {
      return false;
    }
    if (/\b(elbow|t-?joint|tee|reducer|coupler|socket|bend|end\s*cap|cap|plug|clamp|clip|strap|holder|valve|union|nipple|bush|bushing|collar|saddle|flange|trap|gully|grating|adhesive|solvent|cement|cutter|y-?branch|adapt(?:or|er)|connector|cross|mta|fta|fittings?)\b/i.test(name)) {
      return false;
    }
    return true;
  }

  function _isPipeUnitNeedingMetre(unit) {
    const u = String(unit || '').trim().toLowerCase();
    return u !== 'metre' && (!u || /^(?:length|len|m|mtr|mtrs|meter|meters|metres|per\s*met(?:er|re))$/.test(u));
  }

  function _parseDecimalField(raw) {
    if (raw === undefined || raw === null) return '';
    const cleaned = String(raw).replace(/[₹,%]/g, '').replace(/Rs\.?/gi, '').replace(/,/g, '').trim();
    if (cleaned === '') return '';
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : NaN;
  }

  function extractProductsFromRows(rawRows) {
    if (!Array.isArray(rawRows) || rawRows.length === 0) {
      return { success: false, error: 'No tabular rows found in the uploaded file.' };
    }

    // Find best header row within first 10 rows
    let headerIdx = -1;
    let colMap = {};
    let bestScore = 0;

    const scanLimit = Math.min(rawRows.length, 10);
    for (let r = 0; r < scanLimit; r++) {
      const row = rawRows[r];
      const map = {};
      let score = 0;
      row.forEach((cell, cIdx) => {
        const field = _matchHeaderField(cell);
        if (field && map[field] === undefined) {
          map[field] = cIdx;
          score++;
        }
      });
      if (score >= 2 && score > bestScore) {
        bestScore = score;
        headerIdx = r;
        colMap = map;
      }
    }

    if (headerIdx === -1 || colMap.name === undefined) {
      return {
        success: false,
        error: 'Could not detect product table headers (Product Name column required). Verify column headings and try again.',
      };
    }

    const extracted = [];
    for (let r = headerIdx + 1; r < rawRows.length; r++) {
      const row = rawRows[r];
      if (!row || row.every(c => !String(c || '').trim())) continue;

      const getVal = (field) => (colMap[field] !== undefined ? String(row[colMap[field]] ?? '').trim() : '');
      const name = getVal('name');
      if (!name || /^(total|grand total|page \d+|subtotal)$/i.test(name)) continue;

      const productCode = getVal('productCode');
      const hsn = getVal('hsn'); // Never copied from productCode!
      const brand = getVal('brand');
      const model = getVal('model');
      const category = getVal('category');
      const rawUnit = getVal('unit'); // Preserve exact original unit for non-pipes
      const pipeNormalized = _isPipeProduct({ name, category }) && (rawUnit !== 'Metre') && _isPipeUnitNeedingMetre(rawUnit);
      const unit = pipeNormalized ? 'Metre' : rawUnit;

      const purchasePrice = _parseDecimalField(getVal('purchasePrice'));
      const rate = _parseDecimalField(getVal('rate'));
      const gst = _parseDecimalField(getVal('gst'));
      const stock = _parseDecimalField(getVal('stock'));

      extracted.push({
        sourceRow: r + 1,
        productCode,
        name,
        hsn,
        brand,
        model,
        category,
        unit,
        _pipeUnitNormalized: pipeNormalized,
        purchasePrice,
        rate,
        gst,
        stock,
      });
    }

    if (extracted.length === 0) {
      return { success: false, error: 'Header row found, but no product data rows were extracted.' };
    }

    return { success: true, headerRowIndex: headerIdx, columnMap: colMap, rows: extracted };
  }

  /* ── 5. Review Analysis: Duplicate Detection & PRD Code Generation ── */
  function analyzeForReview(extractedRows, existingProducts = []) {
    const byCode = new Map();
    const byName = new Map();
    const byHsn  = new Map();

    existingProducts.forEach(p => {
      if (p.id) byCode.set(String(p.id).trim().toUpperCase(), p);
      if (p.name) byName.set(String(p.name).trim().toLowerCase(), p);
      if (p.hsn) {
        const hk = String(p.hsn).trim();
        if (!byHsn.has(hk)) byHsn.set(hk, []);
        byHsn.get(hk).push(p);
      }
    });

    // Determine next available sequential PRD number
    let maxPrdNum = existingProducts.reduce((m, p) => {
      const match = String(p.id || '').match(/^PRD(\d+)$/i);
      const n = match ? parseInt(match[1], 10) : (parseInt(String(p.id || '').replace(/\D/g, ''), 10) || 0);
      return Math.max(m, n);
    }, 0);

    const seenFileCodes = new Set();
    const seenFileNames = new Set();

    return extractedRows.map((row, idx) => {
      const warnings = [];
      const errors = [];

      const codeUpper = String(row.productCode || '').trim().toUpperCase();
      const nameLower = String(row.name || '').trim().toLowerCase();
      const hsnClean  = String(row.hsn || '').trim();

      let duplicateMatch = null;
      let matchReason = null;

      if (codeUpper && byCode.has(codeUpper)) {
        duplicateMatch = byCode.get(codeUpper);
        matchReason = 'Existing Product Code';
      } else if (nameLower && byName.has(nameLower)) {
        duplicateMatch = byName.get(nameLower);
        matchReason = 'Existing Product Name';
      } else if (codeUpper && seenFileCodes.has(codeUpper)) {
        matchReason = 'Duplicate Product Code in File';
      } else if (nameLower && seenFileNames.has(nameLower)) {
        matchReason = 'Duplicate Product Name in File';
      }

      if (codeUpper) seenFileCodes.add(codeUpper);
      if (nameLower) seenFileNames.add(nameLower);

      if (hsnClean && byHsn.has(hsnClean) && !duplicateMatch) {
        const sameHsn = byHsn.get(hsnClean);
        if (sameHsn.some(p => String(p.name || '').trim().toLowerCase() === nameLower)) {
          duplicateMatch = sameHsn.find(p => String(p.name || '').trim().toLowerCase() === nameLower);
          matchReason = 'Existing HSN + Name';
        }
      }

      // Generate preview PRD code when no supplier productCode is supplied (and not duplicate)
      let assignedCode = String(row.productCode || '').trim();
      if (!assignedCode && !duplicateMatch) {
        maxPrdNum++;
        let cand = `PRD${String(maxPrdNum).padStart(3, '0')}`;
        while (byCode.has(cand.toUpperCase()) || seenFileCodes.has(cand.toUpperCase())) {
          maxPrdNum++;
          cand = `PRD${String(maxPrdNum).padStart(3, '0')}`;
        }
        assignedCode = cand;
        seenFileCodes.add(cand.toUpperCase());
      }

      // Validate missing/suspicious values WITHOUT inventing defaults.
      // Purchase Price, Selling Price, HSN Code and GST Rate are all optional during import.
      if (!row.name || String(row.name).trim().length < 2) {
        errors.push('Missing product name');
      }

      const isBlank = (v) => v === '' || v === null || v === undefined;

      if (isBlank(row.rate)) {
        warnings.push('Missing Selling Price');
      } else if (Number.isNaN(row.rate) || Number(row.rate) < 0) {
        errors.push('Invalid selling price');
      }

      if (isBlank(row.purchasePrice)) {
        warnings.push('Missing Purchase Price');
      } else if (Number.isNaN(row.purchasePrice) || Number(row.purchasePrice) < 0) {
        errors.push('Invalid purchase price');
      }

      if (!isBlank(row.purchasePrice) && !isBlank(row.rate) &&
          !Number.isNaN(row.purchasePrice) && !Number.isNaN(row.rate) &&
          Number(row.purchasePrice) > Number(row.rate)) {
        warnings.push('Cost > Selling Price');
      }

      if (!hsnClean) warnings.push('Missing HSN');

      if (isBlank(row.gst)) {
        warnings.push('Missing GST');
      } else if (Number.isNaN(row.gst) || Number(row.gst) < 0 || Number(row.gst) > 50) {
        errors.push('Invalid GST %');
      }

      if (!isBlank(row.stock) && (Number.isNaN(row.stock) || Number(row.stock) < 0)) {
        errors.push('Invalid stock quantity');
      }

      let defaultAction = 'add';
      if (row._pipeUnitNormalized) {
        warnings.push('Pipe unit set to Metre (price unchanged)');
      }
      if (matchReason) {
        // Duplicates default to 'skip' so existing records are never overwritten unintentionally.
        // Non-duplicate rows with validation errors keep 'add' so they surface under Invalid count.
        defaultAction = 'skip';
      }

      return {
        index: idx,
        sourceRow: row.sourceRow,
        productCode: duplicateMatch ? duplicateMatch.id : assignedCode,
        generatedCode: !row.productCode && !duplicateMatch,
        targetId: duplicateMatch ? duplicateMatch.id : null,
        existingStock: duplicateMatch ? (parseFloat(duplicateMatch.stock) || 0) : null,
        duplicateMatch: Boolean(duplicateMatch || matchReason),
        matchReason,
        name: row.name,
        hsn: hsnClean,
        brand: row.brand,
        model: row.model,
        category: row.category,
        unit: row.unit,
        purchasePrice: row.purchasePrice,
        rate: row.rate,
        gst: row.gst,
        stock: row.stock,
        updateStock: false, // Never reset existing stock on update unless explicitly checked
        action: defaultAction,
        warnings,
        errors,
      };
    });
  }

  /* ── 6. Unified File Entry Point ─────────────────────────────── */
  async function parseFile(file, existingProducts = []) {
    if (!file) return { success: false, error: 'No file selected.' };
    const name = String(file.name || '').toLowerCase();

    const buffer = await new Promise((resolve, reject) => {
      if (typeof file.arrayBuffer === 'function') {
        file.arrayBuffer().then(resolve, reject);
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsArrayBuffer(file);
    });

    let rawRows;
    if (name.endsWith('.csv') || name.endsWith('.txt')) {
      const text = _decodeUtf8(new Uint8Array(buffer));
      rawRows = parseCsvText(text);
    } else if (name.endsWith('.xlsx')) {
      rawRows = await parseXlsxBuffer(buffer);
    } else if (name.endsWith('.xls')) {
      return { success: false, error: 'Legacy binary .xls files are not supported. Save as .xlsx or .csv first.' };
    } else if (name.endsWith('.pdf')) {
      const pdfRes = await parsePdfBuffer(buffer);
      if (!pdfRes.success) return pdfRes;
      rawRows = pdfRes.rows;
    } else {
      return { success: false, error: 'Unsupported file format. Please choose an Excel (.xlsx), CSV (.csv), or text-based PDF (.pdf) file.' };
    }

    const extracted = extractProductsFromRows(rawRows);
    if (!extracted.success) return extracted;

    const reviewRows = analyzeForReview(extracted.rows, existingProducts);
    return {
      success: true,
      fileName: file.name,
      rows: reviewRows,
      columnMap: extracted.columnMap,
    };
  }

  return {
    parseFile,
    parseCsvText,
    parseXlsxBuffer,
    parsePdfBuffer,
    extractProductsFromRows,
    analyzeForReview,
  };

})();
