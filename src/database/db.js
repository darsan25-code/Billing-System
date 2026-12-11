/**
 * db.js – Local Database Engine (localStorage)
 *
 * Tables:   products | customers | bills | bill_items
 * Storage:  window.localStorage — no network, instant reads/writes
 *
 * Bill number format: SVMH-YYYYMM-NNNN  (e.g. SVMH-202608-0001)
 *
 * Public API:
 *   DB.init()             – Seed products once on first run
 *   DB.Products.*         – CRUD on products table
 *   DB.Customers.*        – CRUD on customers table
 *   DB.Bills.*            – CRUD on bills table
 *   DB.BillItems.*        – CRUD on bill_items table
 *   DB.nextBillNo()       – Reserve next sequential bill number
 *   DB.saveBill({...})    – Validate → save bill + items + reduce stock
 *   DB.stats()            – Dashboard aggregates
 *
 * Project: Sree Vel Murugan Hardware and Tiles – Billing System
 */

const DB = (() => {

  /* ── Storage prefix ─────────────────────────────────────────── */
  const PFX = 'svmh_';

  /* ── In-memory table cache for ultra-fast < 1ms reads ───────── */
  const _cache = {};

  /* ── Raw table access ───────────────────────────────────────── */
  const T = {
    get: (name) => {
      if (_cache[name]) return _cache[name];
      try {
        _cache[name] = JSON.parse(localStorage.getItem(PFX + name) || '[]');
      } catch {
        _cache[name] = [];
      }
      return _cache[name];
    },
    set: (name, data) => {
      const serialized = JSON.stringify(data);
      localStorage.setItem(PFX + name, serialized);
      _cache[name] = data;
    },
    clear: (name) => {
      delete _cache[name];
      localStorage.removeItem(PFX + name);
    },
    invalidate: (name) => {
      delete _cache[name];
    }
  };

  /* ── Meta (counters / flags) ────────────────────────────────── */
  const Meta = {
    get: ()     => { try { return JSON.parse(localStorage.getItem(PFX + 'meta') || '{}'); } catch { return {}; } },
    set: (data) => localStorage.setItem(PFX + 'meta', JSON.stringify(data)),
    patch: (partial) => Meta.set({ ...Meta.get(), ...partial }),
  };

  /* ── Helpers ────────────────────────────────────────────────── */
  const _now   = () => new Date().toISOString();
  const _localDateISO = (d = new Date()) => {
    const dt = (d instanceof Date) ? d : new Date(d);
    if (isNaN(dt.getTime())) return '';
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };
  const _today = () => _localDateISO(new Date());   // Local YYYY-MM-DD

  /** Generate a unique ID with optional prefix string. */
  function _id(pfx = 'ID') {
    return `${pfx}${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  }

  /** Wrap an object with id / timestamps. */
  function _stamp(record, pfx = 'ID') {
    const now = _now();
    return {
      id: record.id || _id(pfx),
      ...record,
      createdAt: record.createdAt || now,
      updatedAt: now,
    };
  }

  /* ══════════════════════════════════════════════════════════════
     TRANSACTION SNAPSHOT & ROLLBACK HELPERS
     ══════════════════════════════════════════════════════════════ */
  function _createSnapshot() {
    return {
      bills: JSON.parse(JSON.stringify(T.get('bills'))),
      bill_items: JSON.parse(JSON.stringify(T.get('bill_items'))),
      products: JSON.parse(JSON.stringify(T.get('products'))),
      customers: JSON.parse(JSON.stringify(T.get('customers'))),
      product_history: JSON.parse(JSON.stringify(T.get('product_history'))),
      meta: Meta.get(),
    };
  }

  function _rollback(snapshot) {
    if (!snapshot) return;
    try {
      if (snapshot.bills) {
        _cache['bills'] = snapshot.bills;
        try { localStorage.setItem(PFX + 'bills', JSON.stringify(snapshot.bills)); } catch (e) {}
      }
      if (snapshot.bill_items) {
        _cache['bill_items'] = snapshot.bill_items;
        try { localStorage.setItem(PFX + 'bill_items', JSON.stringify(snapshot.bill_items)); } catch (e) {}
      }
      if (snapshot.products) {
        _cache['products'] = snapshot.products;
        try { localStorage.setItem(PFX + 'products', JSON.stringify(snapshot.products)); } catch (e) {}
      }
      if (snapshot.customers) {
        _cache['customers'] = snapshot.customers;
        try { localStorage.setItem(PFX + 'customers', JSON.stringify(snapshot.customers)); } catch (e) {}
      }
      if (snapshot.product_history) {
        _cache['product_history'] = snapshot.product_history;
        try { localStorage.setItem(PFX + 'product_history', JSON.stringify(snapshot.product_history)); } catch (e) {}
      }
      if (snapshot.meta) {
        try { Meta.set(snapshot.meta); } catch (e) {}
      }
    } catch (e) {
      console.error('[DB] Critical: Rollback error:', e);
    }
  }

  /* ══════════════════════════════════════════════════════════════
     PRODUCT HISTORY
     ══════════════════════════════════════════════════════════════ */
  const ProductHistory = {
    all: () => T.get('product_history'),
    forProduct: (productId) => T.get('product_history').filter(h => h.productId === productId),
    add(productId, type, description) {
      try {
        const all = T.get('product_history');
        const entry = _stamp({
          id: _id('PH'),
          productId,
          type,
          description,
        });
        all.push(entry);
        if (all.length > 500) {
          all.splice(0, all.length - 500); // Prevent unbounded storage growth
        }
        T.set('product_history', all);
        return entry;
      } catch (err) {
        console.warn('[DB] ProductHistory.add skipped or failed:', err);
        return null;
      }
    }
  };

  /* ══════════════════════════════════════════════════════════════
     INDEXEDDB PERSISTENCE LAYER (Background Durable Storage)
     ══════════════════════════════════════════════════════════════ */
  const IDB_NAME = 'SVMH_Billing_DurableStore';
  const IDB_VER  = 1;
  const IDB_ARRAY_TABLES = ['bills', 'bill_items', 'products', 'customers', 'product_history'];
  const IDB_ALL_STORES   = ['bills', 'bill_items', 'products', 'customers', 'product_history', 'settings', 'meta'];
  let _idb = null;
  let _idbSyncQueue = Promise.resolve(true);
  let _recoveryPromise = Promise.resolve(false);
  let _inTransaction = 0;

  function _openIDB() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      if (_idb) return resolve(_idb);
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VER);
        req.onupgradeneeded = (e) => {
          try {
            const db = e.target.result;
            IDB_ALL_STORES.forEach(table => {
              if (!db.objectStoreNames.contains(table)) {
                db.createObjectStore(table, { keyPath: 'id', autoIncrement: false });
              }
            });
          } catch (upErr) {
            console.warn('[DB] IndexedDB upgrade error:', upErr);
          }
        };
        req.onsuccess = (e) => {
          _idb = e.target.result;
          if (_idb) {
            _idb.onversionchange = () => {
              try { _idb.close(); } catch {}
              _idb = null;
            };
            _idb.onclose = () => {
              _idb = null;
            };
          }
          resolve(_idb);
        };
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  function _parseTimestampMs(val) {
    if (!val || typeof val !== 'string') return 0;
    const ms = Date.parse(val);
    return Number.isFinite(ms) ? ms : 0;
  }

  function _getMaxTimestampMs({ bills = [], products = [], customers = [], settings = null, meta = null } = {}) {
    let maxTs = 0;
    const scanList = (list) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        maxTs = Math.max(
          maxTs,
          _parseTimestampMs(item.updatedAt),
          _parseTimestampMs(item.createdAt),
          _parseTimestampMs(item.deletedAt)
        );
      }
    };
    scanList(bills);
    scanList(products);
    scanList(customers);
    if (settings && typeof settings === 'object') {
      maxTs = Math.max(maxTs, _parseTimestampMs(settings.updatedAt));
    }
    if (meta && typeof meta === 'object') {
      maxTs = Math.max(maxTs, _parseTimestampMs(meta.updatedAt), _parseTimestampMs(meta.createdAt));
    }
    return maxTs;
  }

  function _syncToIndexedDB() {
    const runSync = async () => {
      try {
        const db = await _openIDB();
        if (!db) return false;
        const missingStore = IDB_ALL_STORES.some(s => !db.objectStoreNames.contains(s));
        if (missingStore) return false;

        return await new Promise((resolve) => {
          try {
            const tx = db.transaction(IDB_ALL_STORES, 'readwrite');
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);

            IDB_ARRAY_TABLES.forEach(tableName => {
              const store = tx.objectStore(tableName);
              store.clear();
              const records = T.get(tableName);
              if (Array.isArray(records)) {
                records.forEach(r => {
                  if (r && typeof r === 'object' && r.id) store.put(r);
                });
              }
            });

            // Store singleton settings & meta cleanly within existing keyPath: 'id' stores
            const settingsStore = tx.objectStore('settings');
            settingsStore.clear();
            const rawSettings = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'settings') : null;
            if (rawSettings) {
              try {
                const parsedSet = JSON.parse(rawSettings);
                if (parsedSet && typeof parsedSet === 'object' && !Array.isArray(parsedSet)) {
                  settingsStore.put({ id: 'singleton_settings', data: parsedSet, updatedAt: parsedSet.updatedAt || _now() });
                }
              } catch {}
            }

            const metaStore = tx.objectStore('meta');
            metaStore.clear();
            const curMeta = Meta.get();
            if (curMeta && typeof curMeta === 'object' && Object.keys(curMeta).length > 0) {
              metaStore.put({ id: 'singleton_meta', data: curMeta, updatedAt: curMeta.updatedAt || curMeta.createdAt || _now() });
            }
          } catch {
            resolve(false);
          }
        });
      } catch {
        return false;
      }
    };

    _idbSyncQueue = _idbSyncQueue.then(runSync, runSync);
    return _idbSyncQueue;
  }

  async function _checkAndRecoverFromIndexedDB(options = {}) {
    try {
      if (typeof indexedDB === 'undefined') return false;

      const lsBills     = Array.isArray(T.get('bills')) ? T.get('bills') : [];
      const lsProducts  = Array.isArray(T.get('products')) ? T.get('products') : [];
      const lsCustomers = Array.isArray(T.get('customers')) ? T.get('customers') : [];
      const lsMeta      = Meta.get();
      const lsSettingsRaw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'settings') : null;
      let lsSettings = null;
      try { lsSettings = lsSettingsRaw ? JSON.parse(lsSettingsRaw) : null; } catch { lsSettings = null; }

      const isFreshAutoSeed = !!(lsMeta && lsMeta._freshSeed === true && lsBills.length === 0 && lsCustomers.length === 0);
      const localHasRealData = lsBills.length > 0 || lsCustomers.length > 0 || (lsProducts.length > 0 && !isFreshAutoSeed);

      // Fast exit when localStorage already holds real data unless caller explicitly requests freshness check
      if (localHasRealData && !options.compareFreshness) {
        return false;
      }

      const db = await _openIDB();
      if (!db) return false;
      const availableStores = IDB_ALL_STORES.filter(s => db.objectStoreNames.contains(s));
      if (!availableStores.includes('bills') || !availableStores.includes('products')) {
        return false;
      }

      const recovered = await new Promise((resolve) => {
        try {
          const tx = db.transaction(availableStores, 'readonly');
          const result = {
            bills: [],
            products: [],
            bill_items: [],
            customers: [],
            product_history: [],
            settings: null,
            meta: null,
            corrupted: false,
          };

          const readArray = (name) => {
            if (!availableStores.includes(name)) return;
            const req = tx.objectStore(name).getAll();
            req.onsuccess = (e) => {
              const rows = e.target.result;
              if (!Array.isArray(rows)) {
                result.corrupted = true;
                return;
              }
              result[name] = rows.filter(r => r && typeof r === 'object' && r.id);
            };
            req.onerror = () => { result.corrupted = true; };
          };

          IDB_ARRAY_TABLES.forEach(readArray);

          if (availableStores.includes('settings')) {
            const sReq = tx.objectStore('settings').getAll();
            sReq.onsuccess = (e) => {
              const rows = e.target.result;
              if (Array.isArray(rows) && rows.length > 0) {
                const entry = rows.find(r => r && r.id === 'singleton_settings') || rows[0];
                const candidate = (entry && entry.data && typeof entry.data === 'object') ? entry.data : entry;
                if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
                  const cleaned = { ...candidate };
                  if (entry && entry.data) delete cleaned.id;
                  result.settings = cleaned;
                }
              }
            };
          }

          if (availableStores.includes('meta')) {
            const mReq = tx.objectStore('meta').getAll();
            mReq.onsuccess = (e) => {
              const rows = e.target.result;
              if (Array.isArray(rows) && rows.length > 0) {
                const entry = rows.find(r => r && r.id === 'singleton_meta') || rows[0];
                const candidate = (entry && entry.data && typeof entry.data === 'object') ? entry.data : entry;
                if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
                  const cleaned = { ...candidate };
                  if (entry && entry.data) delete cleaned.id;
                  result.meta = cleaned;
                }
              }
            };
          }

          tx.oncomplete = () => resolve(result);
          tx.onerror = () => resolve(null);
          tx.onabort = () => resolve(null);
        } catch {
          resolve(null);
        }
      });

      if (!recovered || recovered.corrupted) return false;

      const idbHasData = recovered.bills.length > 0 || recovered.products.length > 0 || recovered.customers.length > 0;
      if (!idbHasData) return false;

      // Never overwrite newer valid localStorage data with stale IndexedDB snapshots
      if (localHasRealData) {
        const localMaxTs = _getMaxTimestampMs({
          bills: lsBills, products: lsProducts, customers: lsCustomers, settings: lsSettings, meta: lsMeta,
        });
        const idbMaxTs = _getMaxTimestampMs({
          bills: recovered.bills, products: recovered.products, customers: recovered.customers,
          settings: recovered.settings, meta: recovered.meta,
        });
        if (localMaxTs >= idbMaxTs) {
          return false;
        }
        // Even if idbMaxTs is newer, only allow replacing if localStorage was explicitly empty/missing bills while IDB has bills
        if (lsBills.length > 0 && lsBills.length >= recovered.bills.length) {
          return false;
        }
      }

      // If localStorage holds a fresh auto-seed (0 bills, 0 customers) and IDB only holds seed products with 0 bills/0 customers and no settings, keep local
      if (isFreshAutoSeed && recovered.bills.length === 0 && recovered.customers.length === 0 && !recovered.settings) {
        const localProdTs = _getMaxTimestampMs({ products: lsProducts, meta: lsMeta });
        const idbProdTs   = _getMaxTimestampMs({ products: recovered.products, meta: recovered.meta });
        if (localProdTs >= idbProdTs && recovered.products.length <= lsProducts.length) {
          return false;
        }
      }

      // Snapshot before applying recovery so partial failure rolls back cleanly without clearing existing data
      const snapshot = _createSnapshot();
      const prevSettingsRaw = lsSettingsRaw;
      try {
        if (recovered.bills.length > 0)           T.set('bills', recovered.bills);
        if (recovered.products.length > 0)        T.set('products', recovered.products);
        if (recovered.bill_items.length > 0)      T.set('bill_items', recovered.bill_items);
        if (recovered.customers.length > 0)       T.set('customers', recovered.customers);
        if (recovered.product_history.length > 0) T.set('product_history', recovered.product_history);
        if (recovered.settings)                   T.set('settings', recovered.settings);

        let maxSeq = 0;
        recovered.bills.forEach(b => {
          const no = String(b.billNo || b.invoiceNo || '');
          const match = no.match(/-(\d+)$/);
          if (match) {
            const s = parseInt(match[1], 10);
            if (!isNaN(s) && s > maxSeq) maxSeq = s;
          }
        });

        const nextMeta = {
          ...(recovered.meta || {}),
          initialized: true,
          _freshSeed: false,
          billCounter: Math.max((recovered.meta && recovered.meta.billCounter) || 0, maxSeq),
          updatedAt: _now(),
        };
        Meta.set(nextMeta);

        console.warn(`[DB] Auto-recovered ${recovered.bills.length} bills and ${recovered.products.length} products from IndexedDB!`);
        if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try { window.dispatchEvent(new CustomEvent('svmh:db-recovered')); } catch {}
        }
        return true;
      } catch (applyErr) {
        console.warn('[DB] IndexedDB recovery write failed, rolling back:', applyErr);
        _rollback(snapshot);
        try {
          if (typeof localStorage !== 'undefined') {
            if (prevSettingsRaw !== null) localStorage.setItem(PFX + 'settings', prevSettingsRaw);
            else localStorage.removeItem(PFX + 'settings');
            delete _cache['settings'];
          }
        } catch {}
        return false;
      }
    } catch {
      return false;
    }
  }

  /* ══════════════════════════════════════════════════════════════
     PRODUCTS
     ══════════════════════════════════════════════════════════════ */
  const Products = {

    all:        (opts)     => (opts && opts.includeArchived)
      ? T.get('products')
      : T.get('products').filter(p => !p.isArchived && !p.isDeleted),
    archived:   ()         => T.get('products').filter(p => p.isArchived === true || p.isDeleted === true),
    find:       (id, opts) => T.get('products').find(p =>
      (p.id === id || String(p.id) === String(id)) &&
      (!opts?.excludeArchived || (!p.isArchived && !p.isDeleted))
    ) || null,
    get:        (id, opts) => Products.find(id, opts),
    findByName: (n)        => Products.all().find(p => p.name.toLowerCase() === n.toLowerCase()) || null,

    /** Full-text search across name, model, brand, product code (id), HSN, unit. */
    search(query, max = 8) {
      if (!query || query.length < 2) return [];
      const q = query.toLowerCase();
      return Products.all()
        .filter(p =>
          String(p.name  || '').toLowerCase().includes(q)  ||
          String(p.model || '').toLowerCase().includes(q)  ||
          String(p.brand || '').toLowerCase().includes(q)  ||
          String(p.id    || '').toLowerCase().includes(q)  ||
          String(p.hsn   || '').includes(q)                ||
          String(p.unit  || '').toLowerCase().includes(q)
        )
        .slice(0, max);
    },

    /** Return Set of product IDs referenced by any historical bill item (active or trashed). */
    _referencedIdSet() {
      const refs = new Set();
      const billItems = T.get('bill_items') || [];
      billItems.forEach(bi => {
        if (bi && bi.productId !== null && bi.productId !== undefined && String(bi.productId).trim() !== '') {
          refs.add(String(bi.productId));
        }
      });
      return refs;
    },

    /** Check whether a product record represents a pipe (CPVC, PVC, UPVC, SWR, Agri, Electrical, etc.). */
    isPipeProduct(prod) {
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
    },

    _isPipeUnitNeedingMetre(unit) {
      const u = String(unit || '').trim().toLowerCase();
      return !u || /^(?:length|len|m|mtr|mtrs|meter|meters|metre|metres|per\s*met(?:er|re))$/.test(u);
    },

    normalizeUnitForProduct(prod, rawUnit) {
      const cleaned = String(rawUnit ?? prod?.unit ?? '').trim();
      if (Products.isPipeProduct(prod)) {
        if (!cleaned || Products._isPipeUnitNeedingMetre(cleaned)) {
          return 'Metre';
        }
        // Any explicit Length unit on a pipe also converts to canonical Metre
        if (cleaned.toLowerCase() === 'length') return 'Metre';
      }
      return cleaned;
    },

    /**
     * Idempotent bulk correction for persisted pipe products currently stored with Length/Meter/blank units back to Metre.
     * Preserves selling/purchase prices, stock, HSN, GST, product codes, fittings, and all historical bills/bill items.
     */
    fixPipeUnitsToMetre(options = {}) {
      const dryRun = Boolean(options && options.dryRun);
      const includeArchived = options && options.includeArchived !== undefined ? Boolean(options.includeArchived) : true;
      const rows = JSON.parse(JSON.stringify(T.get('products') || []));
      const changes = [];

      rows.forEach((p, idx) => {
        if (!p) return;
        if (!includeArchived && (p.isArchived || p.isDeleted)) return;
        if (!Products.isPipeProduct(p)) return;
        const oldUnit = String(p.unit || '').trim();
        if (oldUnit === 'Metre') return;

        changes.push({
          idx,
          id: p.id,
          name: p.name,
          oldUnit: oldUnit || '(blank)',
          newUnit: 'Metre',
          rate: p.rate,
        });
      });

      if (dryRun) {
        return {
          success: true,
          dryRun: true,
          count: changes.length,
          matches: changes.map(({ idx, ...rest }) => rest),
        };
      }

      if (changes.length === 0) {
        if (_inTransaction === 0) _syncToIndexedDB();
        return { success: true, correctedCount: 0, correctedIds: [], changes: [] };
      }

      const snapshot = _createSnapshot();
      _inTransaction++;
      try {
        const now = _now();
        const correctedIds = [];
        changes.forEach(c => {
          rows[c.idx].unit = 'Metre';
          rows[c.idx].updatedAt = now;
          correctedIds.push(c.id);
          ProductHistory.add(
            c.id,
            'unit_corrected',
            `Unit corrected from "${c.oldUnit}" to "Metre" (price, stock, HSN & GST unchanged)`
          );
        });

        T.set('products', rows);
        if (typeof DiskStorage !== 'undefined' && DiskStorage.writeProductsFile) {
          try { DiskStorage.writeProductsFile(rows); } catch {}
        }

        _inTransaction = Math.max(0, _inTransaction - 1);
        if (_inTransaction === 0) _syncToIndexedDB();

        return {
          success: true,
          correctedCount: correctedIds.length,
          correctedIds,
          changes: changes.map(({ idx, ...rest }) => rest),
        };
      } catch (err) {
        _inTransaction = Math.max(0, _inTransaction - 1);
        console.error('[DB] fixPipeUnitsToMetre failed, rolling back:', err);
        _rollback(snapshot);
        return { success: false, rolledBack: true, error: err.message || 'Failed to update pipe units.', correctedCount: 0, correctedIds: [], changes: [] };
      }
    },

    /** Check whether a product ID is referenced by historical bills. */
    isReferencedByBills(id) {
      if (id === null || id === undefined || String(id).trim() === '') return false;
      return Products._referencedIdSet().has(String(id));
    },

    /** Reduce or restore stock. Never goes below zero. Tracks history. */
    adjustStock(id, qty, billNo = '') {
      if (!id || qty === undefined || qty === null) return;
      const numericQty = parseFloat(qty);
      if (isNaN(numericQty) || numericQty === 0) return;

      const rows = T.get('products');
      const i    = rows.findIndex(p => p.id === id);
      if (i === -1) return;
      const oldStock = parseFloat(rows[i].stock) || 0;
      const newStock = Math.max(0, oldStock - numericQty);
      rows[i].stock     = Math.round(newStock * 100) / 100;
      rows[i].updatedAt = _now();
      T.set('products', rows);

      const billInfo = billNo ? ` (Bill: ${billNo})` : '';
      const actionDesc = numericQty > 0
        ? `Stock reduced: ${oldStock} → ${rows[i].stock}${billInfo}`
        : `Stock restored: ${oldStock} → ${rows[i].stock}${billInfo}`;
      ProductHistory.add(id, 'stock_update', actionDesc);
      if (_inTransaction === 0) _syncToIndexedDB();
    },

    /** Update rate (future: product management page). */
    updateRate(id, rate) {
      const rows = T.get('products');
      const i    = rows.findIndex(p => p.id === id);
      if (i === -1) return null;
      rows[i].rate      = rate;
      rows[i].updatedAt = _now();
      T.set('products', rows);
      if (_inTransaction === 0) _syncToIndexedDB();
      return rows[i];
    },

    _nextCode(extraReserved = new Set()) {
      const rows = T.get('products');
      const existingIds = new Set(rows.map(p => String(p.id || '').toUpperCase()));
      extraReserved.forEach(c => existingIds.add(String(c || '').toUpperCase()));
      let maxNum = rows.reduce((m, p) => {
        const match = String(p.id || '').match(/^PRD(\d+)$/i);
        const n = match ? parseInt(match[1], 10) : (parseInt(String(p.id || '').replace(/\D/g, ''), 10) || 0);
        return Math.max(m, n);
      }, 0);
      let candidate = `PRD${String(maxNum + 1).padStart(3, '0')}`;
      while (existingIds.has(candidate.toUpperCase())) {
        maxNum++;
        candidate = `PRD${String(maxNum + 1).padStart(3, '0')}`;
      }
      return candidate;
    },

    /**
     * Add a new product.
     * Uses explicit unique id/productCode if provided; otherwise auto-generates next PRD code.
     */
    insert(data) {
      const rows = T.get('products');
      const explicitRaw = String(data.id || data.productCode || '').trim();
      let newId = explicitRaw;
      if (newId) {
        const collision = rows.some(p => String(p.id || '').toUpperCase() === newId.toUpperCase());
        if (collision) {
          throw new Error(`Product code "${newId}" already exists.`);
        }
      } else {
        newId = Products._nextCode();
      }

      const rawUnit = (data.unit || '').trim();
      const unit    = Products.normalizeUnitForProduct(data, rawUnit) || rawUnit;

      const product = _stamp({
        id:            newId,
        name:          (data.name          || '').trim(),
        model:         (data.model         || '').trim(),
        category:      (data.category      || '').trim(),
        brand:         (data.brand         || '').trim(),
        hsn:           String(data.hsn     || '').trim(),
        unit,
        purchasePrice: parseFloat(data.purchasePrice) || 0,
        rate:          parseFloat(data.rate)          || 0,
        gst:           parseFloat(data.gst)           || 0,
        stock:         parseFloat(data.stock)         || 0,
        minStock:      parseFloat(data.minStock)      || 10,
      });

      rows.push(product);
      T.set('products', rows);

      // Log history
      ProductHistory.add(newId, 'created',
        `Product "${product.name}" added at ₹${product.rate}. Opening stock: ${product.stock}`);
      if (_inTransaction === 0) _syncToIndexedDB();

      return product;
    },

    /**
     * Transactional batch product import (supports 'add', 'update', 'skip').
     * Validates all approved rows before mutating storage and rolls back on any error.
     * Existing stock is preserved on update unless item.updateStock === true.
     */
    importBatch(items) {
      if (!Array.isArray(items)) {
        return { success: false, error: 'Invalid import batch payload.' };
      }

      const rows = JSON.parse(JSON.stringify(T.get('products') || []));
      const existingById = new Map(rows.map((p, idx) => [String(p.id || '').toUpperCase(), { prod: p, idx }]));
      const activeRows = items.filter(it => it && it.action !== 'skip');

      if (activeRows.length === 0) {
        return { success: false, error: 'No approved rows selected for import.' };
      }

      // 1. Complete pre-validation pass
      const batchNewIds = new Set();
      const validationErrors = [];
      activeRows.forEach((it, idx) => {
        const rowLabel = `Row ${idx + 1} (${it.name || 'Unnamed'})`;
        const nameTrim = String(it.name || '').trim();
        if (!nameTrim || nameTrim.length < 2) {
          validationErrors.push(`${rowLabel}: Product name is required (min 2 chars).`);
        }
        const rateNum = (it.rate === '' || it.rate === null || it.rate === undefined) ? 0 : Number(it.rate);
        if (!Number.isFinite(rateNum) || rateNum < 0) {
          validationErrors.push(`${rowLabel}: Selling price must be 0 or greater.`);
        }
        const purchaseNum = (it.purchasePrice === '' || it.purchasePrice === null || it.purchasePrice === undefined) ? 0 : Number(it.purchasePrice);
        if (!Number.isFinite(purchaseNum) || purchaseNum < 0) {
          validationErrors.push(`${rowLabel}: Purchase price must be 0 or greater.`);
        }
        const gstNum = (it.gst === '' || it.gst === null || it.gst === undefined) ? 0 : Number(it.gst);
        if (!Number.isFinite(gstNum) || gstNum < 0 || gstNum > 50) {
          validationErrors.push(`${rowLabel}: GST rate must be between 0 and 50.`);
        }
        const stockNum = (it.stock === '' || it.stock === null || it.stock === undefined) ? 0 : Number(it.stock);
        if (!Number.isFinite(stockNum) || stockNum < 0) {
          validationErrors.push(`${rowLabel}: Opening stock cannot be negative.`);
        }

        if (it.action === 'update') {
          const tKey = String(it.targetId || it.productCode || '').trim().toUpperCase();
          if (!tKey || !existingById.has(tKey)) {
            validationErrors.push(`${rowLabel}: Target product "${it.targetId || it.productCode || ''}" not found for update.`);
          }
        } else {
          const explicitCode = String(it.productCode || it.id || '').trim();
          if (explicitCode) {
            const upper = explicitCode.toUpperCase();
            if (existingById.has(upper) || batchNewIds.has(upper)) {
              validationErrors.push(`${rowLabel}: Duplicate product code "${explicitCode}".`);
            }
            batchNewIds.add(upper);
          }
        }
      });

      if (validationErrors.length > 0) {
        return { success: false, error: validationErrors[0], errors: validationErrors };
      }

      const snapshot = _createSnapshot();
      _inTransaction++;

      try {
        let addedCount = 0;
        let updatedCount = 0;
        const skippedCount = items.length - activeRows.length;
        const importedIds = [];
        const reservedForGen = new Set(batchNewIds);

        for (const it of activeRows) {
          if (it.action === 'update') {
            const tKey = String(it.targetId || it.productCode || '').trim().toUpperCase();
            const entry = existingById.get(tKey);
            const target = rows[entry.idx];
            const prevStock = parseFloat(target.stock) || 0;
            const prevRate = parseFloat(target.rate) || 0;

            target.name = String(it.name || target.name).trim();
            if (it.model !== undefined) target.model = String(it.model || '').trim();
            if (it.brand !== undefined) target.brand = String(it.brand || '').trim();
            if (it.category !== undefined) target.category = String(it.category || '').trim();
            if (it.hsn !== undefined && String(it.hsn).trim() !== '') target.hsn = String(it.hsn).trim();
            if (it.unit !== undefined) {
              const candidateUnit = String(it.unit || '').trim();
              if (candidateUnit !== '' || Products.isPipeProduct(target)) {
                target.unit = Products.normalizeUnitForProduct(target, candidateUnit || target.unit) || candidateUnit || target.unit;
              }
            }
            if (it.purchasePrice !== undefined && it.purchasePrice !== '' && it.purchasePrice !== null) {
              target.purchasePrice = parseFloat(it.purchasePrice) || 0;
            }
            if (it.rate !== undefined && it.rate !== '' && it.rate !== null) {
              target.rate = parseFloat(it.rate) || 0;
            }
            if (it.gst !== undefined && it.gst !== '' && it.gst !== null) {
              target.gst = parseFloat(it.gst) || 0;
            }
            if (it.updateStock === true && it.stock !== undefined && it.stock !== '' && it.stock !== null) {
              target.stock = parseFloat(it.stock) || 0;
            }
            target.updatedAt = _now();

            const prevRateText = (prevRate === null || prevRate === undefined || prevRate === '') ? 'Not set' : `₹${prevRate}`;
            const nextRateText = (target.rate === null || target.rate === undefined || target.rate === '') ? 'Not set' : `₹${target.rate}`;
            const descParts = [`Imported update: rate ${prevRateText} → ${nextRateText}`];
            if (it.updateStock === true && target.stock !== prevStock) {
              descParts.push(`stock ${prevStock} → ${target.stock}`);
            } else {
              descParts.push(`stock preserved at ${prevStock}`);
            }
            ProductHistory.add(target.id, 'import_updated', descParts.join(' · '));
            updatedCount++;
            importedIds.push(target.id);
          } else {
            const explicitCode = String(it.productCode || it.id || '').trim();
            let newId = explicitCode;
            if (!newId) {
              let maxNum = rows.reduce((m, p) => {
                const match = String(p.id || '').match(/^PRD(\d+)$/i);
                const n = match ? parseInt(match[1], 10) : (parseInt(String(p.id || '').replace(/\D/g, ''), 10) || 0);
                return Math.max(m, n);
              }, 0);
              newId = `PRD${String(maxNum + 1).padStart(3, '0')}`;
              while (existingById.has(newId.toUpperCase()) || reservedForGen.has(newId.toUpperCase())) {
                maxNum++;
                newId = `PRD${String(maxNum + 1).padStart(3, '0')}`;
              }
            }
            reservedForGen.add(newId.toUpperCase());

            const toNullableNum = (v) => (v === '' || v === null || v === undefined) ? null : parseFloat(v);

            const product = _stamp({
              id:            newId,
              name:          String(it.name || '').trim(),
              model:         String(it.model || '').trim(),
              category:      String(it.category || '').trim(),
              brand:         String(it.brand || '').trim(),
              hsn:           String(it.hsn ?? '').trim(),
              unit:          Products.normalizeUnitForProduct(it, it.unit) || 'Nos',
              purchasePrice: toNullableNum(it.purchasePrice),
              rate:          toNullableNum(it.rate),
              gst:           toNullableNum(it.gst),
              stock:         (it.stock === '' || it.stock === null || it.stock === undefined) ? 0 : (parseFloat(it.stock) || 0),
              minStock:      parseFloat(it.minStock) || 10,
            });
            rows.push(product);
            existingById.set(newId.toUpperCase(), { prod: product, idx: rows.length - 1 });
            const rateLabel = product.rate !== null ? `at ₹${product.rate}` : 'with selling price not set';
            ProductHistory.add(newId, 'imported',
              `Product "${product.name}" imported ${rateLabel}. Opening stock: ${product.stock}`);
            addedCount++;
            importedIds.push(newId);
          }
        }

        T.set('products', rows);
        if (typeof DiskStorage !== 'undefined' && DiskStorage.writeProductsFile) {
          try { DiskStorage.writeProductsFile(rows); } catch {}
        }

        _inTransaction = Math.max(0, _inTransaction - 1);
        _syncToIndexedDB();

        return { success: true, addedCount, updatedCount, skippedCount, importedIds };
      } catch (err) {
        _inTransaction = Math.max(0, _inTransaction - 1);
        console.error('[DB] importBatch failed, rolling back:', err);
        _rollback(snapshot);
        return { success: false, rolledBack: true, error: err.message || 'Database failure during batch import.' };
      }
    },

    /**
     * Update an existing product by ID.
     * Tracks changes in ProductHistory.
     */
    update(id, data) {
      const rows = T.get('products');
      const i    = rows.findIndex(p => p.id === id);
      if (i === -1) return null;

      const old      = { ...rows[i] };
      const changes  = [];

      if (data.name          !== undefined) { rows[i].name          = (data.name || '').trim(); }
      if (data.model         !== undefined) { rows[i].model         = (data.model || '').trim(); }
      if (data.category      !== undefined) { rows[i].category      = (data.category || '').trim(); }
      if (data.brand         !== undefined) { rows[i].brand         = (data.brand || '').trim(); }
      if (data.hsn           !== undefined) { rows[i].hsn           = String(data.hsn); }
      if (data.unit          !== undefined) {
        const nextUnit = Products.normalizeUnitForProduct({ ...rows[i], ...data }, data.unit) || data.unit || rows[i].unit;
        rows[i].unit = nextUnit;
      }
      if (data.purchasePrice !== undefined) {
        rows[i].purchasePrice = (data.purchasePrice === '' || data.purchasePrice === null) ? null : (parseFloat(data.purchasePrice) || 0);
      }
      if (data.rate !== undefined) {
        const nextRate = (data.rate === '' || data.rate === null) ? null : parseFloat(data.rate);
        if (nextRate !== old.rate) changes.push(`Selling price: ${old.rate ?? 'Not set'} → ${nextRate ?? 'Not set'}`);
        rows[i].rate = nextRate;
      }
      if (data.gst !== undefined) {
        rows[i].gst = (data.gst === '' || data.gst === null) ? null : (parseFloat(data.gst) || 0);
      }
      if (data.stock         !== undefined) {
        if (data.stock !== old.stock) changes.push(`Stock: ${old.stock} → ${data.stock}`);
        rows[i].stock = parseFloat(data.stock) || 0;
      }
      if (data.minStock      !== undefined) { rows[i].minStock = parseFloat(data.minStock) || 10; }
      rows[i].updatedAt = _now();

      T.set('products', rows);

      // Log history if meaningful changes occurred
      if (changes.length > 0 || data.name !== old.name) {
        const desc = changes.length > 0 ? changes.join(' · ') : `Product details updated`;
        ProductHistory.add(id, changes.length > 0 ? 'edited' : 'edited', desc);
      }
      if (_inTransaction === 0) _syncToIndexedDB();

      return rows[i];
    },

    /**
     * Safely delete or archive multiple products in one atomic transaction.
     * - Products referenced by historical bills are archived (soft-deleted) so bill history and stock snapshots remain intact.
     * - Unreferenced products follow the safe removal policy (hard-removed with deletion history preserved).
     */
    removeBulk(ids) {
      if (!Array.isArray(ids) || ids.length === 0) {
        return { success: false, error: 'No products selected for deletion.', deletedCount: 0, archivedCount: 0, totalRemoved: 0, deletedIds: [], archivedIds: [] };
      }

      const targetIds = new Set(ids.map(id => String(id)));
      const snapshot = _createSnapshot();
      _inTransaction++;

      try {
        const rows = T.get('products') || [];
        const referencedIds = Products._referencedIdSet();
        const now = _now();

        const deletedIds = [];
        const archivedIds = [];
        const nextRows = [];

        rows.forEach(p => {
          const pKey = String(p.id);
          if (!targetIds.has(pKey) || p.isArchived || p.isDeleted) {
            nextRows.push(p);
            return;
          }

          if (referencedIds.has(pKey)) {
            nextRows.push({
              ...p,
              isArchived: true,
              isDeleted: true,
              archivedAt: now,
              deletedAt: now,
              updatedAt: now,
            });
            ProductHistory.add(p.id, 'archived', `Product "${p.name}" was archived (referenced by historical bills; stock snapshot preserved at ${p.stock ?? 0})`);
            archivedIds.push(p.id);
          } else {
            ProductHistory.add(p.id, 'deleted', `Product "${p.name}" was deleted`);
            deletedIds.push(p.id);
          }
        });

        T.set('products', nextRows);
        if (typeof DiskStorage !== 'undefined' && DiskStorage.writeProductsFile) {
          try { DiskStorage.writeProductsFile(nextRows); } catch {}
        }

        _inTransaction = Math.max(0, _inTransaction - 1);
        if (_inTransaction === 0) _syncToIndexedDB();

        return {
          success: true,
          deletedCount: deletedIds.length,
          archivedCount: archivedIds.length,
          totalRemoved: deletedIds.length + archivedIds.length,
          deletedIds,
          archivedIds,
        };
      } catch (err) {
        _inTransaction = Math.max(0, _inTransaction - 1);
        console.error('[DB] removeBulk failed, rolling back:', err);
        _rollback(snapshot);
        return { success: false, rolledBack: true, error: err.message || 'Failed to delete selected products.', deletedCount: 0, archivedCount: 0, totalRemoved: 0, deletedIds: [], archivedIds: [] };
      }
    },

    /** Safely delete or archive a single product by ID. */
    remove(id) {
      return Products.removeBulk([id]);
    },

    count: (opts) => Products.all(opts).length,
  };

  /* ══════════════════════════════════════════════════════════════
     CUSTOMERS
     ══════════════════════════════════════════════════════════════ */
  const Customers = {

    all:  ()   => T.get('customers'),
    find: (id) => T.get('customers').find(c => c.id === id || String(c.id) === String(id)) || null,

    findByPhone: (phone) =>
      T.get('customers').find(c => c.phone && c.phone === (phone || '').trim()) || null,

    /**
     * Look up an existing customer (by phone, then by name) or create one.
     * Returns the customer record.
     */
    upsert(name, phone, address = '') {
      const all  = T.get('customers');
      const norm = (s) => (s || '').trim().toLowerCase();

      let customer = null;
      if (phone && phone.trim()) {
        customer = all.find(c => c.phone === phone.trim()) || null;
      }
      if (!customer && name) {
        customer = all.find(c => norm(c.name) === norm(name)) || null;
      }

      if (!customer) {
        customer = _stamp({
          id:               _id('CUS'),
          name:             (name || 'Walk-in Customer').trim(),
          phone:            (phone || '').trim(),
          address:          (address || '').trim(),
          totalBills:       0,
          totalAmount:      0,
          lastPurchaseDate: _today(),
        });
        all.push(customer);
        T.set('customers', all);
      } else if (address && address.trim() && !customer.address) {
        customer.address = address.trim();
        customer.updatedAt = _now();
        T.set('customers', all);
      }

      return customer;
    },

    insert(data) {
      const all = T.get('customers');
      const customer = _stamp({
        id:               _id('CUS'),
        name:             (data.name || '').trim(),
        phone:            (data.phone || '').trim(),
        address:          (data.address || '').trim(),
        notes:            (data.notes || '').trim(),
        totalBills:       0,
        totalAmount:      0,
        lastPurchaseDate: null,
      });
      all.push(customer);
      T.set('customers', all);
      if (_inTransaction === 0) _syncToIndexedDB();
      return customer;
    },

    update(id, data) {
      const all = T.get('customers');
      const i   = all.findIndex(c => c.id === id);
      if (i === -1) return null;
      if (data.name    !== undefined) all[i].name    = data.name.trim();
      if (data.phone   !== undefined) all[i].phone   = data.phone.trim();
      if (data.address !== undefined) all[i].address = data.address.trim();
      if (data.notes   !== undefined) all[i].notes   = data.notes.trim();
      all[i].updatedAt = _now();
      T.set('customers', all);
      if (_inTransaction === 0) _syncToIndexedDB();
      return all[i];
    },

    remove(id) {
      T.set('customers', T.get('customers').filter(c => c.id !== id));
      if (_inTransaction === 0) _syncToIndexedDB();
    },

    /** Increment bill count, revenue, and update last purchase date. */
    addBillTotals(id, amount, date) {
      const all = T.get('customers');
      const i   = all.findIndex(c => c.id === id);
      if (i === -1) return;
      all[i].totalBills       = (all[i].totalBills  || 0) + 1;
      all[i].totalAmount      = (all[i].totalAmount || 0) + amount;
      all[i].lastPurchaseDate = date || _today();
      all[i].updatedAt        = _now();
      T.set('customers', all);
    },

    billsForCustomer(idOrCustomer) {
      const allBills = Bills.all();
      if (!idOrCustomer) return [];

      let cust = null;
      if (typeof idOrCustomer === 'object' && idOrCustomer !== null) {
        cust = idOrCustomer;
      } else {
        cust = Customers.find(idOrCustomer);
      }

      if (cust) {
        const normName = (cust.name || '').trim().toLowerCase();
        const normPhone = (cust.phone || '').trim();
        const isWalkin = normName.includes('walk-in');

        return allBills.filter(b => {
          if (b.customerId === cust.id) return true;
          if (cust.billNo && (b.billNo === cust.billNo || b.id === cust.billNo)) return true;
          if (!isWalkin && normPhone && (b.customerPhone || '').trim() === normPhone) return true;
          if (!isWalkin && normName && (b.customerName || '').trim().toLowerCase() === normName) return true;
          return false;
        }).sort((a, b) => (b.createdAt || b.date || '').localeCompare(a.createdAt || a.date || ''));
      }

      return allBills.filter(b => b.customerId === idOrCustomer || b.billNo === idOrCustomer || b.id === idOrCustomer)
        .sort((a, b) => (b.createdAt || b.date || '').localeCompare(a.createdAt || a.date || ''));
    },

    count: () => T.get('customers').length,
  };

  /* ══════════════════════════════════════════════════════════════
     BILLS
     ══════════════════════════════════════════════════════════════ */
  const Bills = {

    all:       ()     => T.get('bills').filter(b => !b.isDeleted),
    deleted:   ()     => T.get('bills').filter(b => b.isDeleted === true),
    find:      (id)   => T.get('bills').find(b => b.id === id || String(b.id) === String(id)) || null,
    findByNo:  (no)   => {
      const target = String(no || '').trim();
      if (!target) return null;
      const all = T.get('bills');
      return all.find(b => b.billNo === target || b.invoiceNo === target)
        || all.find(b => Array.isArray(b.billNumberHistory) && b.billNumberHistory.some(h => h.oldBillNo === target))
        || null;
    },

    forCustomer: (customerId) =>
      T.get('bills').filter(b => !b.isDeleted && b.customerId === customerId),

    /** Most-recent first, capped at `n`. */
    recent: (n = 20) =>
      T.get('bills')
        .filter(b => !b.isDeleted)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, n),

    insert(data) {
      const all  = T.get('bills');
      const bill = _stamp({ id: _id('BILL'), ...data, status: 'saved', date: _today(), isDeleted: false });
      all.push(bill);
      T.set('bills', all);
      return bill;
    },

    updateStatus(id, status) {
      const all = T.get('bills');
      const i   = all.findIndex(b => b.id === id);
      if (i === -1) return null;
      all[i].status    = status;
      all[i].updatedAt = _now();
      T.set('bills', all);
      return all[i];
    },

    count:        ()  => T.get('bills').filter(b => !b.isDeleted).length,
    todayCount:   ()  => T.get('bills').filter(b => !b.isDeleted && b.date === _today()).length,
    todayRevenue: ()  => T.get('bills').filter(b => !b.isDeleted && b.date === _today()).reduce((s, b) => s + (b.grandTotal || 0), 0),
    weeklyRevenue: () => {
      const now = new Date();
      const weekAgo = _localDateISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7));
      return T.get('bills').filter(b => !b.isDeleted && (b.date || _localDateISO(b.createdAt)) >= weekAgo).reduce((s, b) => s + (b.grandTotal || 0), 0);
    },
    monthlyRevenue: () => {
      const currentYM = _today().slice(0, 7);
      return T.get('bills').filter(b => !b.isDeleted && (b.date || '').startsWith(currentYM)).reduce((s, b) => s + (b.grandTotal || 0), 0);
    },
    totalRevenue: () => T.get('bills').filter(b => !b.isDeleted).reduce((s, b) => s + (b.grandTotal || 0), 0),
  };

  /* ══════════════════════════════════════════════════════════════
     BILL ITEMS
     ══════════════════════════════════════════════════════════════ */
  const BillItems = {

    forBill: (billId) => T.get('bill_items').filter(i => i.billId === billId),

    insertMany(billId, items) {
      const all     = T.get('bill_items');
      const created = items.map(item =>
        _stamp({ id: _id('BI'), billId, ...item })
      );
      T.set('bill_items', [...all, ...created]);
      return created;
    },

    count: () => T.get('bill_items').length,
  };

  /* ══════════════════════════════════════════════════════════════
     BILL NUMBER  (sequential, never repeats)
     ══════════════════════════════════════════════════════════════ */

  /**
   * Historical duplicate repair helper.
   * Scans all stored bills (active and deleted). If any duplicate invoice number exists,
   * reassigns a new unique sequence to duplicate historical records preserving all data.
   */
  function _repairHistoricalDuplicateInvoiceNumbers() {
    const bills = T.get('bills');
    if (!bills || !Array.isArray(bills) || bills.length === 0) return;

    const seen = new Set();
    let modified = false;

    bills.forEach((bill) => {
      const currentNo = String(bill.invoiceNo || bill.billNo || '').trim();

      if (!currentNo || seen.has(currentNo)) {
        const d = new Date();
        const ym = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
        let prefix = `SVMH-${ym}-`;
        if (currentNo && currentNo.startsWith('SVMH-')) {
          const parts = currentNo.split('-');
          if (parts.length >= 3) {
            prefix = `${parts[0]}-${parts[1]}-`;
          }
        }

        let seq = 1;
        let newNo = `${prefix}${String(seq).padStart(4, '0')}`;
        const allNos = new Set([...seen, ...bills.map(b => String(b.invoiceNo || b.billNo || ''))]);

        while (allNos.has(newNo)) {
          seq++;
          newNo = `${prefix}${String(seq).padStart(4, '0')}`;
        }

        console.warn(`[DB] Repaired duplicate invoice number: "${currentNo}" -> "${newNo}" (Bill ID: ${bill.id})`);
        bill.billNo = newNo;
        bill.invoiceNo = newNo;
        seen.add(newNo);
        modified = true;
      } else {
        bill.billNo = currentNo;
        bill.invoiceNo = currentNo;
        seen.add(currentNo);
      }
    });

    if (modified) {
      T.set('bills', bills);
    }
  }

  /**
   * Reserve the next available unique bill number.
   * Format: SVMH-YYYYMM-NNNN   e.g. SVMH-202608-0108
   * Checks ALL active and deleted/trash bills to guarantee no duplication.
   */
  function _collectAllUsedAndHistoricalBillNos(bills) {
    const used = new Set();
    (bills || []).forEach(b => {
      if (b.billNo) used.add(String(b.billNo).trim());
      if (b.invoiceNo) used.add(String(b.invoiceNo).trim());
      if (Array.isArray(b.billNumberHistory)) {
        b.billNumberHistory.forEach(h => {
          if (h && h.oldBillNo) used.add(String(h.oldBillNo).trim());
          if (h && h.newBillNo) used.add(String(h.newBillNo).trim());
        });
      }
    });
    return used;
  }

  function nextBillNo() {
    const bills = T.get('bills') || [];
    const d     = new Date();
    const ym    = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
    const prefix = `SVMH-${ym}-`;

    const existingNos = _collectAllUsedAndHistoricalBillNos(bills);
    let maxSeq = 0;
    existingNos.forEach(no => {
      if (no.startsWith(prefix)) {
        const seq = parseInt(no.replace(prefix, ''), 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      } else if (no.startsWith('SVMH-')) {
        const parts = no.split('-');
        const seq = parseInt(parts[parts.length - 1], 10);
        if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
      }
    });

    const curCounter = parseInt((Meta.get() || {}).billCounter || 0, 10) || 0;
    if (curCounter > maxSeq) maxSeq = curCounter;

    let nextSeq = maxSeq + 1;
    let candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;

    while (existingNos.has(candidate)) {
      nextSeq++;
      candidate = `${prefix}${String(nextSeq).padStart(4, '0')}`;
    }

    Meta.patch({ billCounter: Math.max(curCounter, nextSeq) });
    return candidate;
  }

  /* ══════════════════════════════════════════════════════════════
     SAVE BILL  (main transactional operation)
     ══════════════════════════════════════════════════════════════ */

  /**
   * Validate, persist a complete bill, reduce product stock atomically with rollback.
   */
  function saveBill({ customerName, customerPhone, customerAddress, billType, paymentMode, billNo, reference, items, totals }) {

    /* ── 1. Validation ── */
    const errors      = [];
    const fieldErrors = {};

    const nameTrimmed  = (customerName  || '').trim();
    const phoneTrimmed = (customerPhone || '').replace(/\D/g, '');
    const addressTrimmed = (customerAddress || '').trim();
    const refTrimmed = (reference || '').trim();

    // At least one item is required
    if (!items || items.length === 0) {
      errors.push('Add at least one product to the bill.');
    } else {
      items.forEach((item, i) => {
        const q = parseFloat(item.qty);
        if (isNaN(q) || q <= 0)
          errors.push(`Row ${i + 1}: Quantity must be greater than zero.`);
        if (!item.productName || !item.productName.trim())
          errors.push(`Row ${i + 1}: Product name is missing.`);
        const r = parseFloat(item.rate);
        if (isNaN(r) || r < 0)
          errors.push(`Row ${i + 1}: Product price must be zero or greater.`);
      });
    }

    if (errors.length > 0) return { success: false, errors, fieldErrors };

    const snapshot = _createSnapshot();
    _inTransaction++;

    try {
      /* ── 2. Ensure Bill Number is non-empty and unique ── */
      const allBills = T.get('bills') || [];
      const usedNos = _collectAllUsedAndHistoricalBillNos(allBills);
      let finalBillNo = billNo ? billNo.trim() : '';

      if (!finalBillNo || usedNos.has(finalBillNo)) {
        finalBillNo = nextBillNo();
      }

      /* ── 3. Find or create customer (walk-in when name is blank) ── */
      const effectiveName = nameTrimmed || 'Walk-in Customer';
      const customer = Customers.upsert(effectiveName, (customerPhone || '').trim(), addressTrimmed);

      /* ── 4. Insert bill ── */
      const bill = Bills.insert({
        billNo:          finalBillNo,
        invoiceNo:       finalBillNo,
        reference:       refTrimmed,
        customerId:      customer.id,
        customerName:    customer.name,
        customerPhone:   customer.phone,
        customerAddress: addressTrimmed,
        address:         addressTrimmed,
        billType:        billType || 'normal',
        paymentMode:     paymentMode || 'Cash',
        paymentMethod:   paymentMode || 'Cash',
        itemCount:       items.length,
        subtotal:          totals.subtotal          || 0,
        totalItemDiscount: totals.totalItemDiscount || 0,
        totalTaxable:      totals.totalTaxable      || 0,
        totalGst:          totals.totalGst          || 0,
        billDiscount:      totals.billDiscount      || 0,
        roundOff:          totals.roundOff          || 0,
        grandTotal:        totals.grandTotal        || 0,
      });

      /* ── 5. Insert bill items + reduce stock ── */
      const savedItems = BillItems.insertMany(bill.id, items.map(item => ({
        productId:      item.productId   || null,
        productName:    item.productName || '',
        hsn:            item.hsn         || '',
        unit:           item.unit        || '',
        qty:            parseFloat(item.qty) || 0,
        rate:           parseFloat(item.rate) || 0,
        discPct:        parseFloat(item.discPct) || 0,
        gstPct:         parseFloat(item.gstPct)  || 0,
        baseAmount:     parseFloat(item.baseAmount)     || 0,
        discountAmount: parseFloat(item.discountAmount) || 0,
        taxableAmount:  parseFloat(item.taxableAmount)  || 0,
        gstAmount:      parseFloat(item.gstAmount)      || 0,
        rowTotal:       parseFloat(item.rowTotal)       || 0,
      })));

      items.forEach(item => {
        if (item.productId) Products.adjustStock(item.productId, item.qty, finalBillNo);
      });

      /* ── 6. Update customer aggregates ── */
      Customers.addBillTotals(customer.id, totals.grandTotal || 0, bill.date);

      /* ── 7. Sync to DiskStorage (non-blocking) ── */
      if (typeof DiskStorage !== 'undefined') {
        try {
          DiskStorage.writeBillFile(bill, savedItems);
          DiskStorage.writeProductsFile(Products.all());
          DiskStorage.writeCustomersFile(Customers.all());
        } catch (e) {}
      }

      /* ── 8. Sync to IndexedDB for true persistent storage ── */
      try { Meta.patch({ _freshSeed: false, updatedAt: _now() }); } catch {}
      _inTransaction--;
      _syncToIndexedDB();

      return { success: true, bill, items: savedItems, customer };
    } catch (err) {
      _inTransaction = Math.max(0, _inTransaction - 1);
      console.error('[DB] Transaction error in saveBill, rolling back:', err);
      _rollback(snapshot);
      return { success: false, error: err.message || 'Database write failure during bill save.' };
    }
  }

  /* ══════════════════════════════════════════════════════════════
     UPDATE EXISTING BILL
     ══════════════════════════════════════════════════════════════ */
  function updateBill({ billId, customerName, customerPhone, customerAddress, billType, paymentMode, billNo, reference, items, totals }) {
    /* Validation */
    if (!items || items.length === 0) {
      return { success: false, error: 'Cannot update bill with zero items.' };
    }
    for (let i = 0; i < items.length; i++) {
      const q = parseFloat(items[i].qty);
      if (isNaN(q) || q <= 0) {
        return { success: false, error: `Row ${i + 1}: Quantity must be greater than zero.` };
      }
    }

    const bills = T.get('bills') || [];
    const index = bills.findIndex(b => b.id === billId || b.billNo === billNo || b.invoiceNo === billNo || b.invoiceNo === billId || b.id === billNo || b.billNo === billId);
    if (index === -1) return { success: false, error: 'Bill not found' };

    const snapshot = _createSnapshot();
    _inTransaction++;

    try {
      const targetBill = bills[index];
      const targetInvoiceNo = targetBill.invoiceNo || targetBill.billNo || billNo || billId;
      const oldGrandTotal = parseFloat(targetBill.grandTotal) || 0;
      const oldCustomerId = targetBill.customerId;

      const nameTrimmed    = (customerName  || '').trim();
      const addressTrimmed = (customerAddress || '').trim();
      const effectiveName  = nameTrimmed || 'Walk-in Customer';
      const customer       = Customers.upsert(effectiveName, (customerPhone || '').trim(), addressTrimmed);

      // Restore old stock for previous items of this bill before applying new items
      const oldItems = BillItems.forBill(targetBill.id);
      oldItems.forEach(oldIt => {
        if (oldIt.productId) {
          Products.adjustStock(oldIt.productId, -oldIt.qty, targetInvoiceNo);
        }
      });

      // Remove old bill_items
      const allBillItems = T.get('bill_items').filter(it => it.billId !== targetBill.id);

      // Insert new bill_items
      const newItems = items.map(item => _stamp({
        id: _id('BI'),
        billId: targetBill.id,
        productId:      item.productId   || null,
        productName:    item.productName || '',
        hsn:            item.hsn         || '',
        unit:           item.unit        || '',
        qty:            parseFloat(item.qty) || 0,
        rate:           parseFloat(item.rate) || 0,
        discPct:        parseFloat(item.discPct) || 0,
        gstPct:         parseFloat(item.gstPct)  || 0,
        baseAmount:     parseFloat(item.baseAmount)     || 0,
        discountAmount: parseFloat(item.discountAmount) || 0,
        taxableAmount:  parseFloat(item.taxableAmount)  || 0,
        gstAmount:      parseFloat(item.gstAmount)      || 0,
        rowTotal:       parseFloat(item.rowTotal)       || 0,
      }));

      T.set('bill_items', [...allBillItems, ...newItems]);

      // Reduce stock for new items
      items.forEach(item => {
        if (item.productId) {
          Products.adjustStock(item.productId, item.qty, targetInvoiceNo);
        }
      });

      // Reconcile customer totals accurately
      const newGrandTotal = parseFloat(totals.grandTotal) || 0;
      const allCustomers = T.get('customers');

      if (oldCustomerId && oldCustomerId !== customer.id) {
        // Customer was changed: adjust old customer totals
        const oldCustIdx = allCustomers.findIndex(c => c.id === oldCustomerId);
        if (oldCustIdx !== -1) {
          allCustomers[oldCustIdx].totalBills = Math.max(0, (allCustomers[oldCustIdx].totalBills || 1) - 1);
          allCustomers[oldCustIdx].totalAmount = Math.max(0, (allCustomers[oldCustIdx].totalAmount || 0) - oldGrandTotal);
          allCustomers[oldCustIdx].updatedAt = _now();
        }
        // Add new customer totals
        const newCustIdx = allCustomers.findIndex(c => c.id === customer.id);
        if (newCustIdx !== -1) {
          allCustomers[newCustIdx].totalBills = (allCustomers[newCustIdx].totalBills || 0) + 1;
          allCustomers[newCustIdx].totalAmount = (allCustomers[newCustIdx].totalAmount || 0) + newGrandTotal;
          allCustomers[newCustIdx].lastPurchaseDate = targetBill.date || _today();
          allCustomers[newCustIdx].updatedAt = _now();
        }
      } else {
        // Same customer: adjust amount difference
        const custIdx = allCustomers.findIndex(c => c.id === customer.id);
        if (custIdx !== -1) {
          const diff = newGrandTotal - oldGrandTotal;
          allCustomers[custIdx].totalAmount = Math.max(0, (allCustomers[custIdx].totalAmount || 0) + diff);
          allCustomers[custIdx].updatedAt = _now();
        }
      }
      T.set('customers', allCustomers);

      // Update bill record keeping the same invoiceNo & billNo & ID
      const updatedBill = {
        ...targetBill,
        invoiceNo:         targetInvoiceNo,
        billNo:            targetInvoiceNo,
        reference:         reference !== undefined ? String(reference || '').trim() : (targetBill.reference || ''),
        customerId:        customer.id,
        customerName:      customer.name,
        customerPhone:     customer.phone,
        customerAddress:   addressTrimmed,
        address:           addressTrimmed,
        billType:          billType || targetBill.billType || 'normal',
        paymentMode:       paymentMode || targetBill.paymentMode || 'Cash',
        paymentMethod:     paymentMode || targetBill.paymentMethod || 'Cash',
        items:             newItems,
        itemCount:         items.length,
        subtotal:          totals.subtotal          || 0,
        totalItemDiscount: totals.totalItemDiscount || 0,
        totalTaxable:      totals.totalTaxable      || 0,
        totalGst:          totals.totalGst          || 0,
        billDiscount:      totals.billDiscount      || 0,
        roundOff:          totals.roundOff          || 0,
        grandTotal:        newGrandTotal,
        updatedAt:         _now(),
      };

      bills[index] = updatedBill;
      T.set('bills', bills);

      // Sync to DiskStorage (non-blocking)
      if (typeof DiskStorage !== 'undefined') {
        try {
          DiskStorage.writeBillFile(updatedBill, newItems);
          DiskStorage.writeProductsFile(Products.all());
          DiskStorage.writeCustomersFile(Customers.all());
        } catch (e) {}
      }

      // Sync to IndexedDB
      _inTransaction = Math.max(0, _inTransaction - 1);
      _syncToIndexedDB();

      return { success: true, bill: updatedBill, items: newItems, customer };
    } catch (err) {
      _inTransaction = Math.max(0, _inTransaction - 1);
      console.error('[DB] Transaction error in updateBill, rolling back:', err);
      _rollback(snapshot);
      return { success: false, error: err.message || 'Database write failure during bill update.' };
    }
  }

  /* ══════════════════════════════════════════════════════════════
     UPDATE BILL PAYMENT MODE
     ══════════════════════════════════════════════════════════════ */
  function updateBillPaymentMode(billIdOrNo, newMode) {
    const bills = T.get('bills');
    const i = bills.findIndex(b => b.id === billIdOrNo || b.billNo === billIdOrNo);
    if (i === -1) return { success: false, error: 'Bill not found' };

    bills[i].paymentMode   = newMode;
    bills[i].paymentMethod = newMode;
    bills[i].updatedAt     = _now();
    T.set('bills', bills);

    if (typeof DiskStorage !== 'undefined') {
      try {
        const items = BillItems.forBill(bills[i].id);
        DiskStorage.writeBillFile(bills[i], items);
      } catch (e) {}
    }
    _syncToIndexedDB();

    return { success: true, bill: bills[i] };
  }

  /**
   * Update optional Bill Name / Reference without modifying official invoiceNo,
   * totals, GST, stock, or customer balances.
   */
  function updateBillReference(billIdOrNo, reference) {
    const bills = T.get('bills') || [];
    const target = String(billIdOrNo || '').trim();
    const i = bills.findIndex(b => b.id === target || b.billNo === target || b.invoiceNo === target);
    if (i === -1) return { success: false, error: 'Bill not found.' };

    bills[i] = {
      ...bills[i],
      reference: String(reference || '').trim(),
      updatedAt: _now(),
    };
    T.set('bills', bills);

    if (typeof DiskStorage !== 'undefined') {
      try {
        DiskStorage.writeBillFile(bills[i], BillItems.forBill(bills[i].id));
      } catch {}
    }
    _syncToIndexedDB();
    return { success: true, bill: bills[i] };
  }

  /**
   * Controlled Invoice Number Correction.
   * - Validates format & prevents collisions across all active, deleted & historical numbers.
   * - Requires mandatory reason and explicit GST compliance confirmation for GST bills.
   * - Preserves old invoice number permanently in bill.billNumberHistory.
   * - Does NOT duplicate bills or alter financial totals, taxes, stock, or customer balances.
   */
  function renumberBill({ billId, newBillNo, reason, gstComplianceConfirmed }) {
    const trimmedNew = String(newBillNo || '').trim();
    const trimmedReason = String(reason || '').trim();

    if (!trimmedNew) {
      return { success: false, error: 'New invoice number is required.' };
    }
    if (trimmedNew.length < 3 || trimmedNew.length > 40 || !/^[A-Za-z0-9][A-Za-z0-9\-_/]*$/.test(trimmedNew)) {
      return { success: false, error: 'Invoice number may contain only letters, digits, hyphens, underscores, or slashes (3–40 chars).' };
    }
    if (!trimmedReason || trimmedReason.length < 3) {
      return { success: false, error: 'Please provide a clear reason (minimum 3 characters) for changing the invoice number.' };
    }

    const bills = T.get('bills') || [];
    const idx = bills.findIndex(b => b.id === billId || b.billNo === billId || b.invoiceNo === billId);
    if (idx === -1) {
      return { success: false, error: 'Bill not found.' };
    }

    const targetBill = bills[idx];
    const oldBillNo = String(targetBill.billNo || targetBill.invoiceNo || '');
    if (trimmedNew.toLowerCase() === oldBillNo.toLowerCase()) {
      return { success: false, error: 'New invoice number is identical to the existing invoice number.' };
    }

    const isGst = targetBill.billType !== 'normal';
    if (isGst && gstComplianceConfirmed !== true) {
      return { success: false, error: 'Explicit GST compliance confirmation is required before renumbering an issued GST Tax Invoice.' };
    }

    const usedLower = new Set();
    bills.forEach(b => {
      if (b.billNo) usedLower.add(String(b.billNo).trim().toLowerCase());
      if (b.invoiceNo) usedLower.add(String(b.invoiceNo).trim().toLowerCase());
      if (Array.isArray(b.billNumberHistory)) {
        b.billNumberHistory.forEach(h => {
          if (h && h.oldBillNo) usedLower.add(String(h.oldBillNo).trim().toLowerCase());
          if (h && h.newBillNo) usedLower.add(String(h.newBillNo).trim().toLowerCase());
        });
      }
    });
    if (usedLower.has(trimmedNew.toLowerCase())) {
      return { success: false, error: `Duplicate invoice number "${trimmedNew}" already exists or is reserved in bill number history.` };
    }

    const snapshot = _createSnapshot();
    const prevArchivedRaw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'archived_invoices') : null;
    _inTransaction++;

    try {
      const historyEntry = {
        oldBillNo,
        newBillNo: trimmedNew,
        changedAt: _now(),
        reason: trimmedReason,
        billType: targetBill.billType || 'normal',
        gstComplianceConfirmed: Boolean(gstComplianceConfirmed),
      };

      const nextHistory = Array.isArray(targetBill.billNumberHistory)
        ? [...targetBill.billNumberHistory, historyEntry]
        : [historyEntry];

      const updatedBill = {
        ...targetBill,
        billNo: trimmedNew,
        invoiceNo: trimmedNew,
        billNumberHistory: nextHistory,
        updatedAt: _now(),
      };

      bills[idx] = updatedBill;
      T.set('bills', bills);

      const seqMatch = trimmedNew.match(/-(\d+)$/);
      const oldSeqMatch = oldBillNo.match(/-(\d+)$/);
      const curCounter = parseInt((Meta.get() || {}).billCounter || 0, 10) || 0;
      const newSeq = seqMatch ? parseInt(seqMatch[1], 10) : 0;
      const oldSeq = oldSeqMatch ? parseInt(oldSeqMatch[1], 10) : 0;
      Meta.patch({ billCounter: Math.max(curCounter, newSeq, oldSeq), updatedAt: _now() });

      if (typeof localStorage !== 'undefined' && prevArchivedRaw) {
        try {
          const archives = JSON.parse(prevArchivedRaw);
          if (Array.isArray(archives)) {
            const nextArchives = archives.map(a => {
              if (a && a.billNo === oldBillNo) {
                return {
                  ...a,
                  previousBillNo: a.previousBillNo || oldBillNo,
                  billNo: trimmedNew,
                  fileName: `invoice-${trimmedNew}.pdf`,
                  renamedAt: _now(),
                };
              }
              return a;
            });
            localStorage.setItem(PFX + 'archived_invoices', JSON.stringify(nextArchives));
          }
        } catch {}
      }

      if (typeof DiskStorage !== 'undefined') {
        try {
          DiskStorage.removeBillFile(oldBillNo);
          DiskStorage.writeBillFile(updatedBill, BillItems.forBill(updatedBill.id));
        } catch {}
      }

      _inTransaction = Math.max(0, _inTransaction - 1);
      _syncToIndexedDB();
      return { success: true, bill: updatedBill, historyEntry };
    } catch (err) {
      _inTransaction = Math.max(0, _inTransaction - 1);
      _rollback(snapshot);
      if (typeof localStorage !== 'undefined') {
        try {
          if (prevArchivedRaw !== null) localStorage.setItem(PFX + 'archived_invoices', prevArchivedRaw);
          else localStorage.removeItem(PFX + 'archived_invoices');
        } catch {}
      }
      return { success: false, error: err.message || 'Database failure during bill renumbering.' };
    }
  }

  /* ══════════════════════════════════════════════════════════════
     DELETE & RESTORE BILL (Soft Delete with Stock Reversal)
     ══════════════════════════════════════════════════════════════ */

  function deleteBill(billIdOrNo) {
    const bills = T.get('bills');
    const i = bills.findIndex(b => b.id === billIdOrNo || b.billNo === billIdOrNo);
    if (i === -1) return { success: false, error: 'Bill not found' };

    const bill = bills[i];
    if (bill.isDeleted) return { success: false, error: 'Bill already deleted' };

    const snapshot = _createSnapshot();
    _inTransaction++;

    try {
      // Step 1: Soft-delete bill in memory & storage (instant)
      bills[i].isDeleted = true;
      bills[i].deletedAt = _now();
      T.set('bills', bills);

      // Step 2: Update customer aggregate totals
      if (bill.customerId) {
        const custs = T.get('customers');
        const ci = custs.findIndex(c => c.id === bill.customerId);
        if (ci !== -1) {
          custs[ci].totalBills = Math.max(0, (custs[ci].totalBills || 1) - 1);
          custs[ci].totalAmount = Math.max(0, (custs[ci].totalAmount || 0) - (bill.grandTotal || 0));
          custs[ci].updatedAt = _now();
          T.set('customers', custs);
        }
      }

      // Step 3: Restore product stock quantities SYNCHRONOUSLY and ATOMICALLY
      const items = BillItems.forBill(bill.id);
      items.forEach(item => {
        if (item.productId) {
          Products.adjustStock(item.productId, -(item.qty || 0), bill.billNo);
        }
      });

      _inTransaction = Math.max(0, _inTransaction - 1);
      _syncToIndexedDB();
      return { success: true, bill: bills[i] };
    } catch (err) {
      _inTransaction = Math.max(0, _inTransaction - 1);
      console.error('[DB] Error in deleteBill, rolling back:', err);
      _rollback(snapshot);
      return { success: false, error: err.message || 'Failed to delete bill' };
    }
  }

  function permanentlyDeleteBill(billIdOrNo) {
    const bills = T.get('bills');
    const bill = bills.find(b => b.id === billIdOrNo || b.billNo === billIdOrNo);
    if (!bill) return { success: false, error: 'Bill not found' };

    const snapshot = _createSnapshot();
    try {
      // Remove bill and bill items permanently
      const updatedBills = bills.filter(b => b.id !== bill.id);
      const updatedItems = T.get('bill_items').filter(i => i.billId !== bill.id);
      T.set('bills', updatedBills);
      T.set('bill_items', updatedItems);

      if (typeof DiskStorage !== 'undefined') {
        try { DiskStorage.removeBillFile(bill.billNo); } catch (e) {}
      }
      _syncToIndexedDB();
      return { success: true, bill };
    } catch (err) {
      _rollback(snapshot);
      return { success: false, error: err.message };
    }
  }

  function restoreBill(billIdOrNo) {
    const bills = T.get('bills');
    const i = bills.findIndex(b => b.id === billIdOrNo || b.billNo === billIdOrNo);
    if (i === -1) return { success: false, error: 'Bill not found' };

    const bill = bills[i];
    if (!bill.isDeleted) return { success: false, error: 'Bill is not deleted' };

    const snapshot = _createSnapshot();
    _inTransaction++;
    try {
      // 1. Fetch items and re-deduct product stock
      const items = BillItems.forBill(bill.id);
      items.forEach(item => {
        if (item.productId) {
          Products.adjustStock(item.productId, item.qty || 0, bill.billNo);
        }
      });

      // 2. Clear soft-delete flag
      bills[i].isDeleted = false;
      delete bills[i].deletedAt;
      T.set('bills', bills);

      // 3. Re-add customer aggregate totals
      if (bill.customerId) {
        const custs = T.get('customers');
        const ci = custs.findIndex(c => c.id === bill.customerId);
        if (ci !== -1) {
          custs[ci].totalBills = (custs[ci].totalBills || 0) + 1;
          custs[ci].totalAmount = (custs[ci].totalAmount || 0) + (bill.grandTotal || 0);
          custs[ci].updatedAt = _now();
          T.set('customers', custs);
        }
      }

      _inTransaction = Math.max(0, _inTransaction - 1);
      _syncToIndexedDB();
      return { success: true, bill: bills[i] };
    } catch (err) {
      _inTransaction = Math.max(0, _inTransaction - 1);
      _rollback(snapshot);
      return { success: false, error: err.message };
    }
  }

  /* ══════════════════════════════════════════════════════════════
     DASHBOARD STATS
     ══════════════════════════════════════════════════════════════ */

  function stats() {
    return {
      todayBills:     Bills.todayCount(),
      todayRevenue:   Bills.todayRevenue(),
      totalBills:     Bills.count(),
      totalCustomers: Customers.count(),
      totalProducts:  Products.count(),
      totalRevenue:   Bills.totalRevenue(),
    };
  }

  /* ══════════════════════════════════════════════════════════════
     INITIALISATION  (run once on first app launch)
     ══════════════════════════════════════════════════════════════ */

  function _mergeDeletedBillsIntoCanonical(billsList = [], deletedList = []) {
    const merged = new Map();
    const putRecord = (b, forceDeleted = false) => {
      if (!b || typeof b !== 'object') return;
      const key = b.id || b.billNo || b.invoiceNo;
      if (!key) return;
      const prev = merged.get(key);
      const isDel = forceDeleted ? true : (b.isDeleted === true || (prev && prev.isDeleted === true));
      merged.set(key, {
        ...(prev || {}),
        ...b,
        isDeleted: isDel,
        ...(isDel ? { deletedAt: b.deletedAt || (prev && prev.deletedAt) || _now() } : {}),
      });
    };
    if (Array.isArray(billsList)) billsList.forEach(b => putRecord(b, false));
    if (Array.isArray(deletedList)) deletedList.forEach(b => putRecord(b, true));
    return Array.from(merged.values());
  }

  function init() {
    // 0. Clear in-memory cache to ensure fresh read from persistent storage
    for (const k of Object.keys(_cache)) {
      delete _cache[k];
    }

    // 1. One-time cleanup of legacy duplicate mirror keys in localStorage to prevent QuotaExceededError
    try {
      if (typeof localStorage !== 'undefined') {
        const legacyBills = localStorage.getItem('bills');
        const canonBills = localStorage.getItem(PFX + 'bills');
        if (legacyBills && (!canonBills || canonBills === '[]')) {
          localStorage.setItem(PFX + 'bills', legacyBills);
        }
        localStorage.removeItem('bills'); // Remove redundant mirror copy

        // Reconcile any orphaned svmh_deleted_bills into canonical svmh_bills
        const orphanDeletedRaw = localStorage.getItem(PFX + 'deleted_bills');
        if (orphanDeletedRaw) {
          try {
            const orphanDeleted = JSON.parse(orphanDeletedRaw);
            if (Array.isArray(orphanDeleted) && orphanDeleted.length > 0) {
              const merged = _mergeDeletedBillsIntoCanonical(T.get('bills'), orphanDeleted);
              T.set('bills', merged);
            }
            localStorage.removeItem(PFX + 'deleted_bills');
          } catch {}
        }

        // Remove legacy fake disk files that clogged localStorage
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k.startsWith('svmh_disk_bill_')) {
            localStorage.removeItem(k);
          }
        }
      }
    } catch (e) {}

    // 2. Perform one-time historical duplicate repair if needed
    _repairHistoricalDuplicateInvoiceNumbers();

    // 3. Check existing data: NEVER overwrite if data already exists
    const existingProducts = T.get('products');
    const existingBills = T.get('bills');
    const existingCustomers = T.get('customers');

    if (existingProducts.length > 0 || existingBills.length > 0) {
      const currentMeta = Meta.get();
      if (!currentMeta.pipeMetreNormalized) {
        Products.fixPipeUnitsToMetre();
      }

      let maxSeq = 0;
      existingBills.forEach(b => {
        const no = String(b.billNo || b.invoiceNo || '');
        const match = no.match(/-(\d+)$/);
        if (match) {
          const s = parseInt(match[1], 10);
          if (!isNaN(s) && s > maxSeq) maxSeq = s;
        }
      });

      const isStillFreshSeed = !!(currentMeta._freshSeed === true && existingBills.length === 0 && existingCustomers.length === 0);
      Meta.patch({
        initialized: true,
        _freshSeed: isStillFreshSeed,
        pipeLengthNormalized: true,
        pipeLengthMigrationDisabled: true,
        pipeMetreNormalized: true,
        billCounter: Math.max(currentMeta.billCounter || 0, maxSeq),
      });

      if (isStillFreshSeed && typeof indexedDB !== 'undefined') {
        _recoveryPromise = _checkAndRecoverFromIndexedDB({ allowReplaceFreshSeed: true }).then((recovered) => {
          if (!recovered) {
            try { Meta.patch({ _freshSeed: false }); } catch {}
            return _syncToIndexedDB();
          }
          return true;
        });
      } else {
        console.log(`[DB] Ready — ${existingProducts.length} products, ${existingBills.length} bills preserved`);
        _recoveryPromise = Promise.resolve(false);
        _syncToIndexedDB();
      }
      return;
    }

    // 4. Seed products synchronously on first run if products table is empty
    if (typeof SampleProducts !== 'undefined' && SampleProducts.length > 0) {
      const seeded = SampleProducts.map((p, i) => _stamp({
        id:    p.id || `PRD${String(i + 1).padStart(3, '0')}`,
        name:  p.name,
        hsn:   String(p.hsn || ''),
        unit:  p.unit || 'Nos',
        rate:  p.rate || 0,
        gst:   p.gst || 0,
        stock: p.stock !== undefined ? p.stock : 500, // Default opening stock
      }));
      T.set('products', seeded);
      console.log(`[DB] Seeded ${seeded.length} products`);
    }

    const currentMeta = Meta.get();
    let maxSeq = 0;
    existingBills.forEach(b => {
      const no = String(b.billNo || b.invoiceNo || '');
      const match = no.match(/-(\d+)$/);
      if (match) {
        const s = parseInt(match[1], 10);
        if (!isNaN(s) && s > maxSeq) maxSeq = s;
      }
    });

    Meta.set({
      initialized: true,
      _freshSeed:  true,
      pipeLengthNormalized: true,
      pipeLengthMigrationDisabled: true,
      pipeMetreNormalized: true,
      billCounter: Math.max(currentMeta.billCounter || 0, maxSeq),
      version:     '1.0.0',
      createdAt:   currentMeta.createdAt || _now(),
    });

    // Safely check IndexedDB BEFORE overwriting it with fresh seed data
    if (typeof indexedDB !== 'undefined') {
      _recoveryPromise = _checkAndRecoverFromIndexedDB({ allowReplaceFreshSeed: true }).then((recovered) => {
        if (!recovered) {
          try { Meta.patch({ _freshSeed: false }); } catch {}
          return _syncToIndexedDB();
        }
        return true;
      });
    } else {
      _recoveryPromise = Promise.resolve(false);
    }
    console.log('[DB] Initialized successfully');
  }

  async function initAsync() {
    init();
    try {
      await _recoveryPromise;
    } catch {}
  }

  /* ══════════════════════════════════════════════════════════════
     DEBUG / DEV UTILITIES
     ══════════════════════════════════════════════════════════════ */

  /** Clear all data and re-initialize (dev use only). */
  function _hardReset() {
    ['products', 'customers', 'bills', 'bill_items', 'product_history'].forEach(T.clear);
    T.clear('meta');  // triggers re-seed on next init()
    console.warn('[DB] Hard reset — all data cleared');
    init();
  }

  /* ══════════════════════════════════════════════════════════════
     SETTINGS & BACKUP / RESTORE
     ══════════════════════════════════════════════════════════════ */
  const Settings = {
    get: () => {
      const stored = T.get('settings');
      if (stored && !Array.isArray(stored) && typeof stored === 'object') {
        return stored;
      }
      return {
        shopName: 'Sree Vel Murugan Hardware and Tiles',
        gstin: '33ARRPJ3902G3ZU',
        address: 'No.143, Kundrathur Main Road, Porur, Chennai - 600116',
        phone: '7305274926 / 9840461152',
        defaultPaymentMode: 'Cash',
        footerText: 'Thank you for your business! Goods once sold cannot be returned.',
        thermalPrinter: false,
        a4Printer: true,
        logoUrl: '',
      };
    },
    set: (data) => {
      const current = Settings.get();
      const updated = { ...current, ...data, updatedAt: _now() };
      T.set('settings', updated);
      _syncToIndexedDB();
      return updated;
    }
  };

  /* ── Pure-JS SHA-256 Checksum & Secret Sanitization Helpers ────── */
  function _utf8Bytes(str) {
    const s = String(str ?? '');
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c < 0x80) {
        out.push(c);
      } else if (c < 0x800) {
        out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c < 0xd800 || c >= 0xe000) {
        out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      } else {
        i++;
        c = 0x10000 + (((c & 0x3ff) << 10) | (s.charCodeAt(i) & 0x3ff));
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(out);
  }

  function _sha256Hex(str) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const bytes = _utf8Bytes(str);
    const bitLen = bytes.length * 8;
    const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
    const msg = new Uint8Array(padLen);
    msg.set(bytes);
    msg[bytes.length] = 0x80;
    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    const dv = new DataView(msg.buffer);
    dv.setUint32(padLen - 8, hi, false);
    dv.setUint32(padLen - 4, lo, false);

    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let offset = 0; offset < padLen; offset += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(offset + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    return H.map(v => v.toString(16).padStart(8, '0')).join('');
  }

  function _isPlainObj(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function _isValidRecordArray(arr) {
    return Array.isArray(arr) && arr.every(item => _isPlainObj(item));
  }

  function _sanitizeObjectSecrets(obj) {
    if (!_isPlainObj(obj)) return {};
    const out = {};
    Object.keys(obj).forEach(k => {
      if (/secret|apikey|service_?role|anonkey|password|privatekey|access_?token|refresh_?token|^env$/i.test(k)) return;
      out[k] = _isPlainObj(obj[k]) ? _sanitizeObjectSecrets(obj[k]) : obj[k];
    });
    return out;
  }

  function _getArchivedInvoices() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(PFX + 'archived_invoices');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(_isPlainObj) : [];
    } catch {
      return [];
    }
  }

  function backupData() {
    const exportedAt = _now();
    const tables = {
      meta: Meta.get(),
      settings: _sanitizeObjectSecrets(Settings.get()),
      products: Products.all(),
      customers: Customers.all(),
      bills: Bills.all(),
      billItems: T.get('bill_items'),
      productHistory: T.get('product_history'),
      deletedBills: Bills.deleted(),
      archivedInvoices: _getArchivedInvoices(),
    };
    const recordCounts = {
      products: tables.products.length,
      customers: tables.customers.length,
      bills: tables.bills.length,
      deletedBills: tables.deletedBills.length,
      billItems: tables.billItems.length,
      productHistory: tables.productHistory.length,
      archivedInvoices: tables.archivedInvoices.length,
    };
    const checksum = _sha256Hex(JSON.stringify(tables));
    const backup = {
      system: 'SVMH_BILLING_SYSTEM',
      version: '1.0.0',
      backupFormatVersion: '2.0',
      appVersion: '2.0-local',
      createdAt: exportedAt,
      exportedAt,
      recordCounts,
      checksumAlgorithm: 'sha256',
      checksum,
      ...tables,
      data: tables
    };
    return JSON.stringify(backup, null, 2);
  }

  function validateBackup(inputData) {
    try {
      const data = (typeof inputData === 'string') ? JSON.parse(inputData) : inputData;
      if (!_isPlainObj(data)) {
        return { success: false, error: 'Empty or invalid backup payload.' };
      }

      if (data.system !== undefined && data.system !== 'SVMH_BILLING_SYSTEM') {
        return { success: false, error: `Unsupported backup system identifier: ${data.system}` };
      }

      const fmtVer = data.backupFormatVersion;
      if (fmtVer !== undefined && !['1.0', '2.0'].includes(String(fmtVer))) {
        return { success: false, error: `Unsupported backup format version: ${fmtVer}` };
      }
      if (data.version !== undefined && !/^([12])\.\d+(\.\d+)?$/.test(String(data.version))) {
        return { success: false, error: `Unsupported backup version: ${data.version}` };
      }

      const payload = _isPlainObj(data.data)
        ? data.data
        : (_isPlainObj(data.folders) ? data.folders : data);

      const pick = (key) => (payload[key] !== undefined ? payload[key] : data[key]);
      const products         = pick('products');
      const customers        = pick('customers');
      const bills            = pick('bills');
      const billItems        = pick('billItems');
      const productHistory   = pick('productHistory');
      const settings         = pick('settings');
      const deletedBills     = pick('deletedBills');
      const archivedInvoices = pick('archivedInvoices');
      const meta             = pick('meta');

      // Type check every provided collection
      const arrayChecks = [
        ['products', products],
        ['customers', customers],
        ['bills', bills],
        ['billItems', billItems],
        ['productHistory', productHistory],
        ['deletedBills', deletedBills],
        ['archivedInvoices', archivedInvoices],
      ];
      for (const [label, val] of arrayChecks) {
        if (val !== undefined && !_isValidRecordArray(val)) {
          return { success: false, error: `Invalid record collection format for "${label}".` };
        }
      }
      if (settings !== undefined && !_isPlainObj(settings)) {
        return { success: false, error: 'Invalid settings object format in backup.' };
      }
      if (meta !== undefined && !_isPlainObj(meta)) {
        return { success: false, error: 'Invalid meta object format in backup.' };
      }

      const isV2 = String(fmtVer || '') === '2.0';
      if (isV2) {
        if (!Array.isArray(products) || !Array.isArray(customers) || !Array.isArray(bills) || !Array.isArray(billItems) || !_isPlainObj(settings)) {
          return { success: false, error: 'Required collections (products, customers, bills, billItems, settings) are missing in v2.0 backup.' };
        }
      } else {
        const hasCore = Array.isArray(products) || Array.isArray(customers) || Array.isArray(bills) || _isPlainObj(settings);
        if (!hasCore) {
          return { success: false, error: 'Invalid Billing System backup file format. Required data tables are missing.' };
        }
      }

      // Verify checksum if present
      const providedChecksum = data.checksum || (data.integrity && data.integrity.checksum) || null;
      let checksumVerified = false;
      if (providedChecksum) {
        const canonicalTarget = _isPlainObj(data.data) ? data.data : {
          meta: meta || {},
          settings: settings || {},
          products: products || [],
          customers: customers || [],
          bills: bills || [],
          billItems: billItems || [],
          productHistory: productHistory || [],
          deletedBills: deletedBills || [],
          archivedInvoices: archivedInvoices || [],
        };
        const computed = _sha256Hex(JSON.stringify(canonicalTarget));
        if (computed !== String(providedChecksum)) {
          return { success: false, error: 'Backup integrity check failed (checksum mismatch). The file may be corrupted or modified.' };
        }
        checksumVerified = true;
      }

      const recordCounts = {
        products: Array.isArray(products) ? products.length : 0,
        customers: Array.isArray(customers) ? customers.length : 0,
        bills: Array.isArray(bills) ? bills.length : 0,
        deletedBills: Array.isArray(deletedBills) ? deletedBills.length : 0,
        billItems: Array.isArray(billItems) ? billItems.length : 0,
        productHistory: Array.isArray(productHistory) ? productHistory.length : 0,
        archivedInvoices: Array.isArray(archivedInvoices) ? archivedInvoices.length : 0,
      };

      return {
        success: true,
        data,
        tables: {
          meta,
          settings: settings ? _sanitizeObjectSecrets(settings) : undefined,
          products,
          customers,
          bills,
          billItems,
          productHistory,
          deletedBills,
          archivedInvoices,
        },
        recordCounts,
        hasChecksum: Boolean(providedChecksum),
        checksumVerified,
        backupFormatVersion: fmtVer || String(data.version || '1.0'),
        version: data.version || '1.0.0',
        appVersion: data.appVersion || '1.0',
        createdAt: data.createdAt || data.exportedAt || null,
      };
    } catch (e) {
      return { success: false, error: `Invalid JSON backup file: ${e.message}` };
    }
  }

  function restoreData(inputData) {
    const validated = validateBackup(inputData);
    if (!validated.success) {
      return { success: false, error: validated.error };
    }

    const { products, customers, bills, billItems, productHistory, settings, deletedBills, archivedInvoices, meta } = validated.tables;

    // 1. Capture safety snapshots of CURRENT state before touching anything
    let safetySnapshot = '';
    const inMemSnapshot = _createSnapshot();
    const prevSettingsRaw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'settings') : null;
    const prevArchivedRaw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'archived_invoices') : null;
    const prevBackupSnapRaw = (typeof localStorage !== 'undefined') ? localStorage.getItem(PFX + 'backup_before_restore') : null;

    try {
      safetySnapshot = backupData();
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(PFX + 'backup_before_restore', safetySnapshot);
      }
    } catch (snapErr) {
      return { success: false, error: `Could not create pre-restore safety backup: ${snapErr.message}` };
    }

    try {
      // 2. Merge active bills and deletedBills into canonical bills collection (preserving isDeleted)
      const hasAnyBills = Array.isArray(bills) || Array.isArray(deletedBills);
      const mergedBills = hasAnyBills
        ? _mergeDeletedBillsIntoCanonical(bills || [], deletedBills || [])
        : null;

      // 3. Perform atomic restoration of stored tables
      if (products)       T.set('products', products);
      if (customers)      T.set('customers', customers);
      if (mergedBills)    T.set('bills', mergedBills);
      if (billItems)      T.set('bill_items', billItems);
      if (productHistory) T.set('product_history', productHistory);
      if (settings)       T.set('settings', settings);
      if (archivedInvoices && typeof localStorage !== 'undefined') {
        localStorage.setItem(PFX + 'archived_invoices', JSON.stringify(archivedInvoices));
      }
      T.clear('deleted_bills');

      if (meta)           Meta.set({ ...meta, _freshSeed: false, updatedAt: _now() });
      else                Meta.patch({ _freshSeed: false, updatedAt: _now() });

      // Re-initialize DB in-memory cache
      init();

      return {
        success: true,
        billsCount: mergedBills ? mergedBills.filter(b => !b.isDeleted).length : 0,
        recordCounts: validated.recordCounts,
        preRestoreBackupSaved: true,
      };
    } catch (e) {
      console.error('[DB] Restore error, rolling back:', e);
      try {
        _rollback(inMemSnapshot);
        if (typeof localStorage !== 'undefined') {
          if (prevSettingsRaw !== null) localStorage.setItem(PFX + 'settings', prevSettingsRaw);
          else localStorage.removeItem(PFX + 'settings');
          delete _cache['settings'];

          if (prevArchivedRaw !== null) localStorage.setItem(PFX + 'archived_invoices', prevArchivedRaw);
          else localStorage.removeItem(PFX + 'archived_invoices');

          if (prevBackupSnapRaw !== null) localStorage.setItem(PFX + 'backup_before_restore', prevBackupSnapRaw);
        }
        T.clear('deleted_bills');
        init();
      } catch (rbErr) {
        console.error('[DB] Rollback failed:', rbErr);
      }
      return { success: false, rolledBack: true, error: e.message || 'Corrupted or invalid backup package.' };
    }
  }

  async function restoreDataSafe(inputData) {
    try { await _idbSyncQueue; } catch {}

    // Capture exact previous state JSON before calling restoreData
    let priorSnapshotJson = null;
    try { priorSnapshotJson = backupData(); } catch {}

    const res = restoreData(inputData);
    if (!res.success) return res;

    if (typeof indexedDB !== 'undefined') {
      const idbSynced = await _syncToIndexedDB();
      if (!idbSynced) {
        if (priorSnapshotJson) {
          try {
            restoreData(priorSnapshotJson);
            await _syncToIndexedDB();
          } catch {}
        }
        return {
          success: false,
          rolledBack: true,
          error: 'IndexedDB sync failed during restore; rolled back to previous business data.',
        };
      }
      return { ...res, idbSynced: true };
    }

    return { ...res, idbSynced: false };
  }

  /* ── Public API ─────────────────────────────────────────────── */
  return {
    Products,
    Customers,
    Bills,
    BillItems,
    ProductHistory,
    Settings,
    nextBillNo,
    saveBill,
    updateBill,
    deleteBill,
    permanentlyDeleteBill,
    restoreBill,
    updateBillPaymentMode,
    updateBillReference,
    renumberBill,
    backupData,
    validateBackup,
    restoreData,
    restoreDataSafe,
    computeChecksum: _sha256Hex,
    getMeta: () => Meta.get(),
    waitForPendingSync: () => _idbSyncQueue,
    ready: () => _recoveryPromise,
    stats,
    init,
    initAsync,
    syncToIndexedDB: _syncToIndexedDB,
    checkAndRecoverFromIndexedDB: _checkAndRecoverFromIndexedDB,
    localDateISO: _localDateISO,
    // dev helpers (available from browser console)
    _hardReset,
    _raw: (table) => T.get(table),
  };

})();
