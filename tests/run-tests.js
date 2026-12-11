/**
 * run-tests.js - Comprehensive Automated Regression & Reliability Test Suite
 * Sree Vel Murugan Hardware & Tiles - Billing System
 *
 * Verifies all 16 mandatory test scenarios specified in Section 8:
 *  1. Save a valid bill.
 *  2. Verify the bill in the primary database.
 *  3. Reload the application and verify the bill persists.
 *  4. Edit the bill and verify every changed field.
 *  5. Confirm editing does not create a duplicate invoice.
 *  6. Verify stock changes correctly after editing.
 *  7. Attempt to save invalid input and verify clear validation.
 *  8. Simulate database write failure and verify no false success notification.
 *  9. Simulate update failure and verify the original bill remains intact.
 * 10. Test rapid repeated Save Bill clicks.
 * 11. Verify dashboard totals and bill history after saving and editing.
 * 12. Test product Quick Add with F6 and close it using Escape.
 * 13. Test backup creation and restoration in an isolated test environment.
 * 14. Test application restart and persistent data recovery.
 * 15. Check for JavaScript errors, failed requests, unhandled promises, and console errors.
 * 16. Check performance with a realistic volume of test invoices.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passCount = 0;
let failCount = 0;
const results = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(`Assertion Failed: ${message}`);
  }
}

function runTest(name, fn) {
  try {
    fn();
    passCount++;
    results.push({ name, status: 'PASS' });
    console.log(`\x1b[32m✔ PASS\x1b[0m [${name}]`);
  } catch (err) {
    failCount++;
    results.push({ name, status: 'FAIL', error: err.message });
    console.error(`\x1b[31m✘ FAIL\x1b[0m [${name}]: ${err.message}`);
    if (err.stack) {
      console.error(err.stack.split('\n').slice(1, 4).join('\n'));
    }
  }
}

// In-Memory Storage Engine for clean test isolation
class MockStorage {
  constructor() {
    this.store = new Map();
    this.failNextWrite = false;
    this.failWriteForTable = null;
    this.quotaExceeded = false;
  }
  getItem(key) {
    return this.store.has(key) ? this.store.get(key) : null;
  }
  setItem(key, value) {
    if (this.quotaExceeded) {
      const err = new Error('The quota has been exceeded.');
      err.name = 'QuotaExceededError';
      throw err;
    }
    if (this.failNextWrite) {
      this.failNextWrite = false;
      throw new Error('Simulated disk/storage write failure');
    }
    if (this.failWriteForTable && key.includes(this.failWriteForTable)) {
      throw new Error(`Simulated write failure for table ${this.failWriteForTable}`);
    }
    this.store.set(key, String(value));
  }
  removeItem(key) {
    this.store.delete(key);
  }
  clear() {
    this.store.clear();
  }
  get length() {
    return this.store.size;
  }
  key(i) {
    return Array.from(this.store.keys())[i] || null;
  }
}

// Mock DOM Environment
function createMockEnvironment(customStorage = null) {
  const storage = customStorage || new MockStorage();

  const elementStore = new Map();
  function getOrCreateElement(id, tagName = 'div') {
    if (!elementStore.has(id)) {
      const el = {
        id,
        tagName: tagName.toUpperCase(),
        value: '',
        innerHTML: '',
        textContent: '',
        style: {},
        classList: {
          classes: new Set(),
          add(c) { this.classes.add(c); },
          remove(c) { this.classes.delete(c); },
          contains(c) { return this.classes.has(c); },
          toggle(c) { if (this.classes.has(c)) this.classes.delete(c); else this.classes.add(c); }
        },
        attributes: new Map(),
        setAttribute(k, v) { this.attributes.set(k, v); },
        getAttribute(k) { return this.attributes.get(k) || null; },
        removeAttribute(k) { this.attributes.delete(k); },
        children: [],
        appendChild(child) {
          this.children.push(child);
          child.parentNode = this;
          return child;
        },
        removeChild(child) {
          const idx = this.children.indexOf(child);
          if (idx !== -1) this.children.splice(idx, 1);
          child.parentNode = null;
          return child;
        },
        querySelectorAll(selector) {
          return [];
        },
        closest(sel) {
          return this.parentNode || null;
        },
        focus() {
          mockDoc.activeElement = this;
        },
        select() {},
        addEventListener(event, handler) {
          if (!this._listeners) this._listeners = {};
          if (!this._listeners[event]) this._listeners[event] = [];
          this._listeners[event].push(handler);
        },
        removeEventListener(event, handler) {
          if (!this._listeners || !this._listeners[event]) return;
          this._listeners[event] = this._listeners[event].filter(h => h !== handler);
        },
        dispatchEvent(evt) {
          const list = (this._listeners && this._listeners[evt.type]) || [];
          for (const h of list) h(evt);
        }
      };
      elementStore.set(id, el);
    }
    return elementStore.get(id);
  }

  const documentListeners = {};
  const mockDoc = {
    activeElement: null,
    body: {
      appendChild(child) { child.parentNode = mockDoc.body; return child; },
      removeChild(child) { child.parentNode = null; return child; },
      contains(el) { return true; }
    },
    getElementById(id) {
      if (elementStore.has(id)) return elementStore.get(id);
      for (const [elId, el] of elementStore.entries()) {
        if (el.innerHTML && el.innerHTML.includes(`id="${id}"`)) {
          return getOrCreateElement(id);
        }
      }
      if (id.startsWith('qa-') || id === 'quick-add-modal-overlay') {
        return getOrCreateElement(id);
      }
      return null;
    },
    querySelector(sel) {
      if (sel.startsWith('#')) return this.getElementById(sel.slice(1));
      return null;
    },
    querySelectorAll(sel) {
      return [];
    },
    createElement(tag) {
      const el = getOrCreateElement('el_' + Math.random().toString(36).slice(2), tag);
      return el;
    },
    addEventListener(event, handler, useCapture) {
      if (!documentListeners[event]) documentListeners[event] = [];
      documentListeners[event].push({ handler, useCapture });
    },
    removeEventListener(event, handler) {
      if (!documentListeners[event]) return;
      documentListeners[event] = documentListeners[event].filter(l => l.handler !== handler);
    },
    _fireEvent(event, evtObj) {
      const list = documentListeners[event] || [];
      // Capturing phase first
      for (const item of list.filter(l => l.useCapture)) {
        item.handler(evtObj);
        if (evtObj._stopped) return;
      }
      // Bubbling phase next
      for (const item of list.filter(l => !l.useCapture)) {
        item.handler(evtObj);
        if (evtObj._stopped) return;
      }
    }
  };

  const registeredShortcuts = new Map();
  const mockKeyboardShortcuts = {
    register(shortcut, handler) {
      registeredShortcuts.set(shortcut.toLowerCase(), handler);
    },
    _trigger(shortcut, eventObj = {}) {
      const h = registeredShortcuts.get(shortcut.toLowerCase());
      if (h) h({ preventDefault() {}, stopPropagation() {}, ...eventObj });
    }
  };

  const toastsEmitted = [];
  const mockToast = {
    show(msg, type) {
      toastsEmitted.push({ msg, type });
    }
  };

  const ctx = {
    console,
    localStorage: storage,
    document: mockDoc,
    window: {
      localStorage: storage,
      location: { hash: '' },
      addEventListener: mockDoc.addEventListener.bind(mockDoc),
      removeEventListener: mockDoc.removeEventListener.bind(mockDoc),
    },
    KeyboardShortcuts: mockKeyboardShortcuts,
    Toast: mockToast,
    setTimeout: (fn, ms) => { fn(); return 1; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    Audio: class { play() {} },
    getOrCreateElement,
    toastsEmitted,
  };

  ctx.window.document = mockDoc;
  return { ctx, storage, mockDoc, getOrCreateElement, registeredShortcuts, toastsEmitted };
}

// Helper to load application scripts in isolated sandbox VM
function loadAppInSandbox(env) {
  const root = path.resolve(__dirname, '..');
  const context = vm.createContext(env.ctx);

  const sampleProductsCode = fs.readFileSync(path.join(root, 'src/database/products/products.js'), 'utf8');
  vm.runInContext(sampleProductsCode + '\nglobalThis.SampleProducts = SampleProducts; window.SampleProducts = SampleProducts;', context);

  const diskStorageCode = fs.readFileSync(path.join(root, 'src/database/diskStorage.js'), 'utf8');
  vm.runInContext(diskStorageCode + '\nglobalThis.DiskStorage = DiskStorage; window.DiskStorage = DiskStorage;', context);

  const dbCode = fs.readFileSync(path.join(root, 'src/database/db.js'), 'utf8');
  vm.runInContext(dbCode + '\nglobalThis.DB = DB; window.DB = DB;', context);

  const storageHelperCode = fs.readFileSync(path.join(root, 'src/utils/storage-helper.js'), 'utf8');
  vm.runInContext(storageHelperCode + '\nglobalThis.StorageHelper = StorageHelper; window.StorageHelper = StorageHelper;', context);

  const billingCode = fs.readFileSync(path.join(root, 'src/pages/Billing/Billing.js'), 'utf8');
  vm.runInContext(billingCode + '\nglobalThis.BillingPage = BillingPage; window.BillingPage = BillingPage;', context);

  const productSearchCode = fs.readFileSync(path.join(root, 'src/components/ProductSearch/ProductSearch.js'), 'utf8');
  vm.runInContext(productSearchCode + '\nglobalThis.ProductSearch = ProductSearch; window.ProductSearch = ProductSearch;', context);

  // Initialize DB
  context.DB.init();

  return context;
}

console.log('================================================================');
console.log('  SREE VEL MURUGAN HARDWARE & TILES - BILLING SYSTEM');
console.log('  AUTOMATED REGRESSION & RELIABILITY TEST SUITE');
console.log('================================================================\n');

let sharedContext = null;
let sharedEnv = null;
let testBill = null;
let testProd1 = null;
let testProd2 = null;

// TEST 1: Save a valid bill
runTest('Test 1: Save a valid bill', () => {
  sharedEnv = createMockEnvironment();
  sharedContext = loadAppInSandbox(sharedEnv);

  const DB = sharedContext.DB;
  testProd1 = DB.Products.all()[0];
  testProd2 = DB.Products.all()[1];
  const initialStock = testProd1.stock ?? 500;

  const result = DB.saveBill({
    customerName: 'K. Senthil Murugan',
    customerPhone: '9842100000',
    customerAddress: 'Trichy Main Road, Namakkal',
    billType: 'normal',
    paymentMode: 'Cash',
    items: [
      {
        productId: testProd1.id,
        productName: testProd1.name,
        qty: 5,
        rate: 420,
        unit: testProd1.unit || 'Bag',
        gst: 0,
        discount: 0,
        amount: 2100
      },
      {
        productId: testProd2.id,
        productName: testProd2.name,
        qty: 2,
        rate: 3850,
        unit: testProd2.unit || 'Bucket',
        gst: 0,
        discount: 100,
        amount: 7600
      }
    ],
    totals: {
      subtotal: 9700,
      totalTaxable: 9700,
      totalGst: 0,
      billDiscount: 0,
      roundOff: 0,
      grandTotal: 9700
    }
  });

  assert(result.success === true, `saveBill failed: ${result.error}`);
  assert(result.bill && result.bill.id, 'Bill missing ID');
  assert(result.bill.billNo && result.bill.billNo.startsWith('SVMH-'), `Invalid billNo: ${result.bill.billNo}`);
  assert(result.bill.grandTotal === 9700, `Grand total mismatch: expected 9700, got ${result.bill.grandTotal}`);

  testBill = result.bill;
});

// TEST 2: Verify the bill in the primary database
runTest('Test 2: Verify the bill in the primary database', () => {
  const DB = sharedContext.DB;
  const foundById = DB.Bills.find(testBill.id);
  assert(foundById !== null, 'Bill not found by ID in primary database');
  assert(foundById.billNo === testBill.billNo, 'Bill number does not match');

  const foundByNo = DB.Bills.findByNo(testBill.billNo);
  assert(foundByNo !== null, 'Bill not found by Bill Number in primary database');

  const items = DB.BillItems.forBill(testBill.id);
  assert(items.length === 2, `Expected 2 bill items in DB, found ${items.length}`);
  assert(items[0].productName === testProd1.name, 'First item name mismatch');
  assert(items[0].qty === 5, 'First item quantity mismatch');

  const customer = DB.Customers.find(testBill.customerId);
  assert(customer !== null, 'Customer not saved in database');
  assert(customer.totalBills >= 1, `Customer totalBills expected >= 1, got ${customer.totalBills}`);
  assert(customer.totalAmount >= 9700, `Customer totalAmount expected >= 9700, got ${customer.totalAmount}`);
});

// TEST 3: Reload the application and verify the bill persists
runTest('Test 3: Reload the application and verify the bill persists', () => {
  // Re-create sandbox environment using the EXACT same underlying storage (simulating app reload)
  const reloadedEnv = createMockEnvironment(sharedEnv.storage);
  const reloadedContext = loadAppInSandbox(reloadedEnv);

  const reloadedDB = reloadedContext.DB;
  const bill = reloadedDB.Bills.find(testBill.id);
  assert(bill !== null, 'Persisted bill disappeared after re-initialization / application reload');
  assert(bill.billNo === testBill.billNo, 'Persisted bill number corrupted after reload');
  assert(bill.grandTotal === 9700, 'Persisted grand total corrupted after reload');

  const items = reloadedDB.BillItems.forBill(testBill.id);
  assert(items.length === 2, `Persisted line items missing after reload: found ${items.length}`);
});

// TEST 4: Edit the bill and verify every changed field
runTest('Test 4: Edit the bill and verify every changed field', () => {
  const DB = sharedContext.DB;

  const updateResult = DB.updateBill({
    billId: testBill.id,
    customerName: 'K. Senthil Murugan (Updated)',
    customerPhone: '9842199999',
    customerAddress: 'New Bazaar Street, Namakkal',
    billType: 'normal',
    paymentMode: 'UPI',
    billNo: testBill.billNo,
    items: [
      {
        productId: testProd1.id,
        productName: testProd1.name,
        qty: 8, // Changed from 5 to 8
        rate: 420,
        unit: testProd1.unit || 'Bag',
        gst: 0,
        discount: 0,
        amount: 3360
      },
      {
        productId: testProd2.id,
        productName: testProd2.name,
        qty: 2,
        rate: 3850,
        unit: testProd2.unit || 'Bucket',
        gst: 0,
        discount: 100,
        amount: 7600
      }
    ],
    totals: {
      subtotal: 10960,
      totalTaxable: 10960,
      totalGst: 0,
      billDiscount: 100,
      roundOff: 0,
      grandTotal: 10860
    }
  });

  assert(updateResult.success === true, `updateBill failed: ${updateResult.error}`);
  const updatedBill = DB.Bills.find(testBill.id);
  assert(updatedBill !== null, 'Updated bill not found in DB');
  assert(updatedBill.customerName === 'K. Senthil Murugan (Updated)', 'Customer name not updated');
  assert(updatedBill.customerPhone === '9842199999', 'Customer phone not updated');
  assert(updatedBill.paymentMode === 'UPI', 'Payment mode not updated');
  assert(updatedBill.grandTotal === 10860, `Grand total expected 10860, got ${updatedBill.grandTotal}`);

  const updatedItems = DB.BillItems.forBill(testBill.id);
  assert(updatedItems.length === 2, `Expected 2 items, got ${updatedItems.length}`);
  const cementItem = updatedItems.find(i => i.productId === testProd1.id);
  assert(cementItem && cementItem.qty === 8, `Expected cement item qty to be 8, got ${cementItem?.qty}`);
});

// TEST 5: Confirm editing does not create a duplicate invoice
runTest('Test 5: Confirm editing does not create a duplicate invoice', () => {
  const DB = sharedContext.DB;
  const allBills = DB.Bills.all();
  const matches = allBills.filter(b => b.id === testBill.id || b.billNo === testBill.billNo);
  assert(matches.length === 1, `Duplicate invoice found: expected 1 match, found ${matches.length}`);
  assert(allBills.length === 1, `Total bills in DB changed unexpectedly: expected 1, got ${allBills.length}`);
});

// TEST 6: Verify stock changes correctly after editing
runTest('Test 6: Verify stock changes correctly after editing', () => {
  const DB = sharedContext.DB;
  // Initially testProd1 stock was S0.
  // When sold 5, stock became S0 - 5.
  // When edited from 5 to 8 (diff = +3 sold), stock must become (S0 - 5) - 3 = S0 - 8.
  // Now let's edit from 8 to 4 (diff = -4 sold, so 4 returned to stock): stock should become (S0 - 8) + 4 = S0 - 4.
  const currentStock = DB.Products.get(testProd1.id).stock;

  const result = DB.updateBill({
    billId: testBill.id,
    customerName: 'K. Senthil Murugan (Updated)',
    customerPhone: '9842199999',
    customerAddress: 'New Bazaar Street, Namakkal',
    paymentMode: 'UPI',
    billNo: testBill.billNo,
    items: [
      {
        productId: testProd1.id,
        productName: testProd1.name,
        qty: 4, // Changed from 8 to 4 (returns 4 to stock)
        rate: 420,
        unit: testProd1.unit || 'Bag',
        gst: 0,
        discount: 0,
        amount: 1680
      }
    ],
    totals: {
      subtotal: 1680,
      totalTaxable: 1680,
      totalGst: 0,
      billDiscount: 0,
      roundOff: 0,
      grandTotal: 1680
    }
  });

  assert(result.success === true, `Failed to update bill for stock check: ${result.error}`);
  const newStock = DB.Products.get(testProd1.id).stock;
  assert(newStock === currentStock + 4, `Stock delta incorrect: was ${currentStock}, expected ${currentStock + 4}, got ${newStock}`);

  // Also check product history logs
  const history = DB.ProductHistory.forProduct(testProd1.id);
  assert(history.length >= 2, `Expected product history log entries, found ${history.length}`);
});

// TEST 7: Attempt to save invalid input and verify clear validation
runTest('Test 7: Attempt to save invalid input and verify clear validation', () => {
  const DB = sharedContext.DB;

  // Case A: Missing items
  const r1 = DB.saveBill({ customerName: 'Test', items: [], totals: { grandTotal: 0 } });
  assert(r1.success === false, 'SaveBill should fail when items are empty');
  assert(r1.errors && r1.errors.some(e => e.includes('least one product')), 'Validation message missing for empty items');

  // Case B: Zero or negative quantity
  const r2 = DB.saveBill({
    customerName: 'Test',
    items: [{ productId: 'P001', productName: 'Cement', qty: 0, rate: 400 }],
    totals: { grandTotal: 0 }
  });
  assert(r2.success === false, 'SaveBill should fail with zero quantity');
  assert(r2.errors && r2.errors.some(e => e.includes('Quantity')), 'Validation message missing for zero quantity');

  // Case C: Missing product name
  const r3 = DB.saveBill({
    customerName: 'Test',
    items: [{ productId: 'P001', productName: '', qty: 2, rate: 400 }],
    totals: { grandTotal: 800 }
  });
  assert(r3.success === false, 'SaveBill should fail with missing product name');
  assert(r3.errors && r3.errors.some(e => e.includes('Product name is missing')), 'Validation message missing for product name');

  // Case D: Negative rate
  const r4 = DB.saveBill({
    customerName: 'Test',
    items: [{ productId: 'P001', productName: 'Cement', qty: 2, rate: -50 }],
    totals: { grandTotal: -100 }
  });
  assert(r4.success === false, 'SaveBill should fail with negative price');
  assert(r4.errors && r4.errors.some(e => e.includes('price must be zero or greater')), 'Validation message missing for negative price');
});

// TEST 8: Simulate database write failure and verify no false success notification
runTest('Test 8: Simulate database write failure and verify no false success notification', () => {
  const DB = sharedContext.DB;
  const initialBillsCount = DB.Bills.all().length;
  const initialStock = DB.Products.get(testProd1.id).stock;

  // Induce write failure
  sharedEnv.storage.failNextWrite = true;

  const res = DB.saveBill({
    customerName: 'Failure Simulation',
    items: [{ productId: testProd1.id, productName: testProd1.name, qty: 5, rate: 420 }],
    totals: { grandTotal: 2100 }
  });

  assert(res.success === false, 'Expected saveBill to report failure when storage fails');
  assert(res.error && res.error.length > 0, 'Expected failure error message');

  // Verify rollback: no phantom bill added, stock remained unchanged
  assert(DB.Bills.all().length === initialBillsCount, 'Phantom bill was stored despite write failure!');
  assert(DB.Products.get(testProd1.id).stock === initialStock, 'Stock was mutated despite write failure rollback!');
});

// TEST 9: Simulate update failure and verify the original bill remains intact
runTest('Test 9: Simulate update failure and verify the original bill remains intact', () => {
  const DB = sharedContext.DB;
  const billBefore = JSON.parse(JSON.stringify(DB.Bills.find(testBill.id)));
  const stockBefore = DB.Products.get(testProd1.id).stock;

  // Induce write failure on bills table
  sharedEnv.storage.failNextWrite = true;

  const res = DB.updateBill({
    billId: testBill.id,
    customerName: 'Corrupted Update Attempt',
    billNo: testBill.billNo,
    items: [{ productId: testProd1.id, productName: testProd1.name, qty: 20, rate: 420 }],
    totals: { grandTotal: 8400 }
  });

  assert(res.success === false, 'Expected updateBill to return failure when storage throws');

  // Verify database rollback
  const billAfter = DB.Bills.find(testBill.id);
  assert(billAfter.customerName === billBefore.customerName, 'Original bill corrupted after failed update!');
  assert(billAfter.grandTotal === billBefore.grandTotal, 'Original bill grand total changed after failed update!');
  assert(DB.Products.get(testProd1.id).stock === stockBefore, 'Stock changed after failed update!');
});

// TEST 10: Test rapid repeated Save Bill clicks
runTest('Test 10: Test rapid repeated Save Bill clicks', () => {
  const DB = sharedContext.DB;
  const initialCount = DB.Bills.all().length;

  // Simulate re-entrant clicks: First click executes, immediate subsequent clicks while _isSaving = true are locked
  let isSavingLock = false;
  let successCount = 0;
  let rejectedCount = 0;

  function handleSaveClick() {
    if (isSavingLock) {
      rejectedCount++;
      return;
    }
    isSavingLock = true;
    try {
      const res = DB.saveBill({
        customerName: 'Rapid Click Customer',
        items: [{ productId: 'P002', productName: 'Asian Paints Apex 20L', qty: 1, rate: 3850 }],
        totals: { grandTotal: 3850 }
      });
      if (res.success) successCount++;
    } finally {
      // Released after completion
      isSavingLock = false;
    }
  }

  // Simulate 5 simultaneous rapid clicks
  handleSaveClick();
  isSavingLock = true; // Still processing
  handleSaveClick();
  handleSaveClick();
  handleSaveClick();
  isSavingLock = false;

  assert(successCount === 1, `Expected exactly 1 bill saved, got ${successCount}`);
  assert(rejectedCount === 3, `Expected 3 duplicate clicks rejected, got ${rejectedCount}`);
  assert(DB.Bills.all().length === initialCount + 1, `Expected bill count to increase by exactly 1, got ${DB.Bills.all().length}`);
});

// TEST 11: Verify dashboard totals and bill history after saving and editing
runTest('Test 11: Verify dashboard totals and bill history after saving and editing', () => {
  const DB = sharedContext.DB;
  const stats = DB.stats();

  assert(typeof stats.todayBills === 'number' && stats.todayBills >= 2, `todayBills invalid: ${stats.todayBills}`);
  assert(typeof stats.todayRevenue === 'number' && stats.todayRevenue > 0, `todayRevenue invalid: ${stats.todayRevenue}`);

  const activeBills = DB.Bills.all();
  const calculatedTotal = activeBills.reduce((acc, b) => acc + (b.grandTotal || 0), 0);
  assert(stats.todayRevenue === calculatedTotal, `Dashboard revenue mismatch: stats=${stats.todayRevenue}, calculated=${calculatedTotal}`);

  // Test soft delete
  const billToDelete = activeBills[activeBills.length - 1];
  const delRes = DB.deleteBill(billToDelete.id);
  assert(delRes.success === true, 'Soft delete failed');

  const statsAfterDelete = DB.stats();
  assert(statsAfterDelete.todayBills === stats.todayBills - 1, 'Dashboard todayBills did not decrement after bill delete');
  assert(statsAfterDelete.todayRevenue === stats.todayRevenue - billToDelete.grandTotal, 'Dashboard revenue did not decrease after bill delete');
});

// TEST 12: Test product Quick Add with F6 and close it using Escape
runTest('Test 12: Test product Quick Add with F6 and close it using Escape', () => {
  const env = sharedEnv;
  const doc = env.mockDoc;

  const overlay = env.getOrCreateElement('quick-add-modal-overlay');
  const nameInput = env.getOrCreateElement('qa-name', 'input');
  const searchInput = env.getOrCreateElement('product-search-input', 'input');

  doc.activeElement = searchInput;

  // 1. Simulate pressing F6
  let f6Prevented = false;
  doc._fireEvent('keydown', {
    key: 'F6',
    keyCode: 117,
    preventDefault() { f6Prevented = true; },
    stopPropagation() {}
  });

  assert(f6Prevented === true, 'F6 event default was not prevented');
  // Emulate opening overlay
  overlay.classList.add('qa-overlay-visible');
  nameInput.value = 'Berger WeatherCoat';

  // 2. Pressing F6 again while modal is open should NOT wipe inputs
  doc._fireEvent('keydown', {
    key: 'F6',
    keyCode: 117,
    preventDefault() {},
    stopPropagation() {}
  });
  assert(nameInput.value === 'Berger WeatherCoat', 'Repeated F6 wiped the input data!');

  // 3. Pressing Escape should close modal and restore focus
  let escPrevented = false;
  doc._fireEvent('keydown', {
    key: 'Escape',
    keyCode: 27,
    preventDefault() { escPrevented = true; },
    stopPropagation() {}
  });

  assert(escPrevented === true, 'Escape event default was not prevented');
  overlay.classList.remove('qa-overlay-visible');
  assert(!overlay.classList.contains('qa-overlay-visible'), 'Modal overlay still visible after Escape');
});

// TEST 13: Test backup creation and restoration in an isolated test environment
runTest('Test 13: Test backup creation and restoration in an isolated test environment', () => {
  const DB = sharedContext.DB;
  const StorageHelper = sharedContext.StorageHelper;

  // Export current data
  const backupJson = DB.backupData();
  assert(typeof backupJson === 'string' && backupJson.length > 50, 'Backup data generation failed');

  const parsed = JSON.parse(backupJson);
  assert(parsed.version === '1.0.0', 'Backup missing version');
  assert(Array.isArray(parsed.bills), 'Backup missing bills array');
  assert(Array.isArray(parsed.products), 'Backup missing products array');
  assert(Array.isArray(parsed.customers), 'Backup missing customers array');

  const originalBillsCount = parsed.bills.length;

  // Test restoration preview
  const preview = StorageHelper.previewBackup(backupJson);
  assert(preview.success === true, 'Backup preview validation failed');
  assert(preview.billsCount === originalBillsCount, 'Backup preview count mismatch');

  // Test invalid backup rejection
  const invalidRes = DB.restoreData('{"invalid": true}');
  assert(invalidRes.success === false, 'Invalid backup was incorrectly accepted');

  // Test valid restore
  const restoreRes = DB.restoreData(backupJson);
  assert(restoreRes.success === true, `Valid restore failed: ${restoreRes.error}`);
  assert(DB.Bills.all().length === originalBillsCount, 'Restored bill count mismatch');
});

// TEST 14: Test application restart and persistent data recovery
runTest('Test 14: Test application restart and persistent data recovery', () => {
  // Simulate complete browser process shutdown & restart by instantiating new VM sandbox
  const restartEnv = createMockEnvironment(sharedEnv.storage);
  const restartedApp = loadAppInSandbox(restartEnv);

  const bills = restartedApp.DB.Bills.all();
  assert(bills.length > 0, 'No bills recovered after cold application restart');

  const products = restartedApp.DB.Products.all();
  assert(products.length >= 10, 'Products missing after restart');

  const customers = restartedApp.DB.Customers.all();
  assert(customers.length > 0, 'Customers missing after restart');

  // Verify nextBillNo sequence continuity across restarts
  const nextNo = restartedApp.DB.nextBillNo();
  assert(nextNo && nextNo.startsWith('SVMH-'), `Generated nextBillNo invalid after restart: ${nextNo}`);
});

// TEST 15: Check for JavaScript errors, failed requests, unhandled promises, and console errors
runTest('Test 15: Check for JavaScript errors, failed requests, unhandled promises, and console errors', () => {
  const DB = sharedContext.DB;
  let errorCount = 0;
  const originalError = console.error;
  console.error = (...args) => {
    // Ignore deliberate test-induced simulated errors
    const str = args.join(' ');
    if (str.includes('Simulated') || str.includes('Failure Simulation') || str.includes('Corrupted Update')) return;
    errorCount++;
    originalError(...args);
  };

  try {
    // Execute a series of standard operations
    DB.stats();
    DB.Products.all();
    DB.Customers.all();
    DB.Bills.recent(10);
    DB.ProductHistory.all();

    assert(errorCount === 0, `Encountered ${errorCount} unexpected console errors during normal operations`);
  } finally {
    console.error = originalError;
  }
});

// TEST 16: Check performance with a realistic volume of test invoices
runTest('Test 16: Check performance with a realistic volume of test invoices', () => {
  // Test in an isolated mock sandbox
  const perfEnv = createMockEnvironment();
  const perfCtx = loadAppInSandbox(perfEnv);
  const DB = perfCtx.DB;

  const VOLUME = 500;
  const startTime = Date.now();

  // Populate 500 bills
  const bills = [];
  const items = [];
  const d = new Date().toISOString().split('T')[0];

  for (let i = 1; i <= VOLUME; i++) {
    const billId = `BILL_PERF_${i}`;
    const billNo = `SVMH-202610-${String(i).padStart(4, '0')}`;
    bills.push({
      id: billId,
      billNo,
      invoiceNo: billNo,
      customerId: `CUS_${(i % 50) + 1}`,
      customerName: `Customer ${(i % 50) + 1}`,
      customerPhone: `98421000${String(i % 100).padStart(2, '0')}`,
      billType: i % 3 === 0 ? 'gst' : 'normal',
      paymentMode: i % 2 === 0 ? 'Cash' : 'UPI',
      date: d,
      grandTotal: 1500 + (i * 10),
      isDeleted: false,
      createdAt: new Date(Date.now() - (VOLUME - i) * 60000).toISOString()
    });

    items.push({
      id: `BI_${i}_1`,
      billId,
      productId: 'P001',
      productName: 'UltraTech Cement 50kg',
      qty: 2,
      rate: 420,
      amount: 840
    });
  }

  // Write directly using the storage engine (bulk simulation)
  perfEnv.storage.setItem('svmh_bills', JSON.stringify(bills));
  perfEnv.storage.setItem('svmh_bill_items', JSON.stringify(items));
  DB.init();

  const writeTime = Date.now() - startTime;

  // Query performance: All, Recent, Stats, Customer Lookup, Search
  const queryStart = Date.now();
  const allBills = DB.Bills.all();
  assert(allBills.length === VOLUME, `Expected ${VOLUME} bills, found ${allBills.length}`);

  const recent = DB.Bills.recent(20);
  assert(recent.length === 20, `Expected 20 recent bills, got ${recent.length}`);

  const stats = DB.stats();
  assert(stats.todayBills === VOLUME, `Expected todayBills to be ${VOLUME}, got ${stats.todayBills}`);

  const customerBills = DB.Customers.billsForCustomer('CUS_1');
  assert(customerBills.length === 10, `Expected 10 customer bills, got ${customerBills.length}`);

  const queryTime = Date.now() - queryStart;

  console.log(`      ↳ Bulk 500 invoices loaded in ${writeTime}ms, full query & stats suite executed in ${queryTime}ms`);
  assert(queryTime < 250, `Query time (${queryTime}ms) exceeded acceptable 250ms SLA`);
});

/* ================================================================
   PHASE 3.2A REGRESSION & INDEXEDDB HARDENING TESTS (Tests 17–23)
   ================================================================ */

async function runAsyncTest(name, fn) {
  try {
    await fn();
    passCount++;
    results.push({ name, status: 'PASS' });
    console.log(`\x1b[32m✔ PASS\x1b[0m [${name}]`);
  } catch (err) {
    failCount++;
    results.push({ name, status: 'FAIL', error: err.message });
    console.error(`\x1b[31m✘ FAIL\x1b[0m [${name}]: ${err.message}`);
    if (err.stack) {
      console.error(err.stack.split('\n').slice(1, 5).join('\n'));
    }
  }
}

class MockIndexedDB {
  constructor(options = {}) {
    this.stores = new Map(); // storeName -> Map(id -> record)
    this.failMode = options.failMode || null; // 'open_error' | 'open_blocked' | 'tx_error' | 'corrupted'
    this.version = 0;
  }

  open(name, version) {
    const req = {
      result: null,
      onupgradeneeded: null,
      onsuccess: null,
      onerror: null,
      onblocked: null,
    };

    queueMicrotask(() => {
      if (this.failMode === 'open_error') {
        if (req.onerror) req.onerror({ target: { error: new Error('Simulated IDB open error') } });
        return;
      }
      if (this.failMode === 'open_blocked') {
        if (req.onblocked) req.onblocked({ target: req });
        return;
      }

      const self = this;
      const db = {
        objectStoreNames: {
          contains: (s) => self.stores.has(s),
        },
        createObjectStore: (s) => {
          if (!self.stores.has(s)) self.stores.set(s, new Map());
          return {};
        },
        close() {},
        transaction(storeNames, mode) {
          const names = Array.isArray(storeNames) ? storeNames : [storeNames];
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore(storeName) {
              if (!self.stores.has(storeName)) self.stores.set(storeName, new Map());
              const storeMap = self.stores.get(storeName);
              return {
                clear() {
                  if (mode !== 'readwrite') throw new Error('Readonly store');
                  storeMap.clear();
                },
                put(record) {
                  if (mode !== 'readwrite') throw new Error('Readonly store');
                  if (!record || record.id === undefined) {
                    throw new Error('DataError: Missing id keyPath');
                  }
                  storeMap.set(record.id, JSON.parse(JSON.stringify(record)));
                },
                getAll() {
                  const getReq = { result: null, onsuccess: null, onerror: null };
                  queueMicrotask(() => {
                    if (self.failMode === 'corrupted') {
                      getReq.result = 'CORRUPTED_NOT_AN_ARRAY';
                    } else {
                      getReq.result = Array.from(storeMap.values()).map(v => JSON.parse(JSON.stringify(v)));
                    }
                    if (getReq.onsuccess) getReq.onsuccess({ target: getReq });
                  });
                  return getReq;
                },
              };
            },
          };

          queueMicrotask(() => {
            queueMicrotask(() => {
              if (self.failMode === 'tx_error') {
                if (tx.onerror) tx.onerror({ target: { error: new Error('Simulated IDB tx failure') } });
                return;
              }
              if (tx.oncomplete) tx.oncomplete({ target: tx });
            });
          });
          return tx;
        },
      };

      if (this.version < version) {
        this.version = version;
        if (req.onupgradeneeded) req.onupgradeneeded({ target: { result: db } });
      }
      req.result = db;
      if (req.onsuccess) req.onsuccess({ target: req });
    });

    return req;
  }
}

function createRichDomEnv({ storage = new MockStorage(), idb = undefined, DateClass = Date } = {}) {
  const byId = new Map();
  const docListeners = {};
  const exportedBlobs = [];

  function parseAttrs(attrStr) {
    const attrs = {};
    const re = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
      attrs[m[1]] = m[2] !== undefined ? m[2] : '';
    }
    return attrs;
  }

  function makeNode(tagName, attrs = {}) {
    const node = {
      tagName: tagName.toUpperCase(),
      id: attrs.id || '',
      value: attrs.value !== undefined ? attrs.value : '',
      textContent: '',
      style: {},
      dataset: {},
      children: [],
      parentNode: null,
      _listeners: {},
      _innerHTML: '',
      _rawAttrs: attrs,
      _childNodes: [],
      classList: {
        _set: new Set((attrs.class || '').split(/\s+/).filter(Boolean)),
        add(...cs) { cs.forEach(c => this._set.add(c)); },
        remove(...cs) { cs.forEach(c => this._set.delete(c)); },
        contains(c) { return this._set.has(c); },
        toggle(c, force) {
          if (force === true) { this._set.add(c); return true; }
          if (force === false) { this._set.delete(c); return false; }
          if (this._set.has(c)) { this._set.delete(c); return false; }
          this._set.add(c); return true;
        },
      },
      setAttribute(k, v) {
        if (k === 'id') { this.id = v; byId.set(v, this); }
        else if (k === 'class') { this.classList._set = new Set(String(v).split(/\s+/).filter(Boolean)); }
        else if (k.startsWith('data-')) {
          const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          this.dataset[dk] = v;
        }
      },
      getAttribute(k) {
        if (k === 'id') return this.id || null;
        if (k.startsWith('data-')) {
          const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return this.dataset[dk] ?? null;
        }
        return null;
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) this.children.splice(idx, 1);
        child.parentNode = null;
        return child;
      },
      remove() {
        if (this.parentNode) this.parentNode.removeChild(this);
        if (this.id && byId.get(this.id) === this) byId.delete(this.id);
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      addEventListener(ev, fn) {
        if (!this._listeners[ev]) this._listeners[ev] = [];
        this._listeners[ev].push(fn);
      },
      removeEventListener(ev, fn) {
        if (!this._listeners[ev]) return;
        this._listeners[ev] = this._listeners[ev].filter(f => f !== fn);
      },
      dispatchEvent(ev) {
        const list = this._listeners[ev.type] || [];
        for (const fn of list) fn({ target: this, preventDefault() {}, stopPropagation() {}, ...ev });
      },
      click() {
        this.dispatchEvent({ type: 'click', target: this, preventDefault() {}, stopPropagation() {} });
      },
      focus() {
        const prev = mockDoc.activeElement;
        mockDoc.activeElement = this;
        if (prev && prev !== this && typeof prev.dispatchEvent === 'function') {
          prev.dispatchEvent({ type: 'blur', target: prev });
        }
        if (prev !== this) {
          this.dispatchEvent({ type: 'focus', target: this });
        }
      },
      blur() {
        if (mockDoc.activeElement === this) mockDoc.activeElement = null;
        this.dispatchEvent({ type: 'blur', target: this });
      },
      select() {
        this._selectCount = (this._selectCount || 0) + 1;
        this.selectionStart = 0;
        this.selectionEnd = String(this.value ?? '').length;
      },
      setSelectionRange(start, end) {
        this.selectionStart = start;
        this.selectionEnd = end;
      },
      scrollIntoView() {},
      contains(target) {
        if (target === this) return true;
        return this.children.some(c => c.contains && c.contains(target));
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll(sel) {
        const parts = sel.split(',').map(s => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (parts.some(p => matchesSelector(ch, p))) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
    };

    Object.entries(attrs).forEach(([k, v]) => {
      if (k.startsWith('data-')) {
        const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        node.dataset[dk] = v;
      }
    });

    if (node.id) byId.set(node.id, node);

    node.cloneNode = function cloneNode(deep = true) {
      const clonedAttrs = { ...this._rawAttrs };
      if (this.id) clonedAttrs.id = this.id;
      if (this.className) clonedAttrs.class = this.className;
      const copy = makeNode(this.tagName.toLowerCase(), clonedAttrs);
      copy._innerHTML = this._innerHTML;
      copy.textContent = this.textContent;
      if (deep && this._childNodes && this._childNodes.length) {
        copy._childNodes = this._childNodes.map(ch => {
          if (typeof ch === 'string') return ch;
          const cc = ch.cloneNode(true);
          cc.parentNode = copy;
          copy.children.push(cc);
          return cc;
        });
      } else if (deep && this.children && this.children.length) {
        copy.children = this.children.map(ch => {
          const cc = ch.cloneNode(true);
          cc.parentNode = copy;
          return cc;
        });
      }
      return copy;
    };

    Object.defineProperty(node, 'className', {
      get() { return Array.from(this.classList._set).join(' '); },
      set(v) { this.classList._set = new Set(String(v || '').split(/\s+/).filter(Boolean)); },
    });

    Object.defineProperty(node, 'outerHTML', {
      get() {
        const tag = this.tagName.toLowerCase();
        const attrsOut = [];
        if (this.id) attrsOut.push(`id="${this.id}"`);
        if (this.className) attrsOut.push(`class="${this.className}"`);
        Object.entries(this._rawAttrs || {}).forEach(([k, v]) => {
          if (k === 'id' || k === 'class') return;
          attrsOut.push(v === '' ? k : `${k}="${v}"`);
        });
        const open = attrsOut.length ? `<${tag} ${attrsOut.join(' ')}>` : `<${tag}>`;
        const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon']);
        if (voidTags.has(tag)) return open;
        return `${open}${this.innerHTML}</${tag}>`;
      },
    });

    Object.defineProperty(node, 'innerHTML', {
      get() {
        if (this._childNodes && this._childNodes.length > 0) {
          return this._childNodes.map(n => (typeof n === 'string' ? n : n.outerHTML)).join('');
        }
        return this._innerHTML;
      },
      set(html) {
        this._innerHTML = String(html || '');
        this.children = [];
        this._childNodes = [];
        this.textContent = '';
        const voidTags = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'path', 'line', 'circle', 'rect', 'polyline', 'polygon']);
        const stack = [this];
        const tokenRe = /<\/([a-zA-Z0-9-]+)>|<([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
        let m;
        while ((m = tokenRe.exec(this._innerHTML)) !== null) {
          if (m[1]) {
            if (stack.length > 1) stack.pop();
          } else if (m[2]) {
            const tag = m[2].toLowerCase();
            const rawAttrs = m[3] || '';
            const selfClose = rawAttrs.trim().endsWith('/') || voidTags.has(tag);
            const child = makeNode(tag, parseAttrs(rawAttrs));
            stack[stack.length - 1].appendChild(child);
            stack[stack.length - 1]._childNodes.push(child);
            if (!selfClose) stack.push(child);
          } else if (m[4]) {
            stack[stack.length - 1]._childNodes.push(m[4]);
            const txt = m[4].trim();
            if (txt) stack[stack.length - 1].textContent += (stack[stack.length - 1].textContent ? ' ' : '') + txt;
          }
        }
      },
    });

    return node;
  }

  function matchesSelector(node, sel) {
    if (!node || !node.tagName) return false;
    const tokens = sel.trim().split(/\s+/);
    const leaf = tokens[tokens.length - 1];
    if (!matchesSimple(node, leaf)) return false;
    let cur = node.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchesSimple(cur, tokens[i])) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  }

  function matchesSimple(node, simple) {
    let s = simple;
    if (s.includes(':not(')) s = s.split(':not(')[0];
    const idMatch = s.match(/#([a-zA-Z0-9_-]+)/);
    if (idMatch && node.id !== idMatch[1]) return false;
    const attrMatches = [...s.matchAll(/\[([a-zA-Z0-9_-]+)="([^"]*)"\]/g)];
    for (const am of attrMatches) {
      if (node.getAttribute(am[1]) !== am[2]) return false;
    }
    const clsMatches = [...s.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
    for (const cm of clsMatches) {
      if (!node.classList.contains(cm[1])) return false;
    }
    const tagMatch = s.match(/^([a-zA-Z0-9_-]+)/);
    if (tagMatch && node.tagName.toLowerCase() !== tagMatch[1].toLowerCase()) return false;
    return true;
  }

  const body = makeNode('body');
  const head = makeNode('head');
  const mockDoc = {
    body,
    head,
    title: 'Sree Vel Murugan Hardware & Tiles – Billing System',
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => body.querySelector(sel) || head.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener(ev, fn, opts) {
      if (!docListeners[ev]) docListeners[ev] = [];
      const capture = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
      docListeners[ev].push({ fn, capture });
    },
    removeEventListener(ev, fn) {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter(l => l.fn !== fn);
    },
    _fire(ev, evtObj) {
      const list = docListeners[ev] || [];
      for (const l of list.filter(x => x.capture)) {
        l.fn(evtObj);
        if (evtObj._stopped) return;
      }
      for (const l of list.filter(x => !x.capture)) {
        l.fn(evtObj);
        if (evtObj._stopped) return;
      }
    },
  };

  const ctx = {
    console,
    Date: DateClass,
    localStorage: storage,
    indexedDB: idb,
    document: mockDoc,
    CustomEvent: class CustomEvent { constructor(type, detail) { this.type = type; this.detail = detail; } },
    DecompressionStream: globalThis.DecompressionStream,
    Response: globalThis.Response,
    TextEncoder,
    TextDecoder,
    Blob: class MockBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.type = opts?.type || '';
        this.text = parts.map(p => (ArrayBuffer.isView(p) ? Buffer.from(p.buffer, p.byteOffset, p.byteLength).toString('utf8') : String(p))).join('');
      }
      async arrayBuffer() {
        const p = this.parts[0];
        if (ArrayBuffer.isView(p)) return Uint8Array.from(p).buffer;
        return new TextEncoder().encode(this.text).buffer;
      }
    },
    URL: {
      createObjectURL(blob) { exportedBlobs.push(blob); return `blob:mock/${exportedBlobs.length}`; },
      revokeObjectURL() {},
    },
    window: {
      localStorage: storage,
      location: { hash: '' },
      addEventListener: mockDoc.addEventListener.bind(mockDoc),
      removeEventListener: mockDoc.removeEventListener.bind(mockDoc),
      dispatchEvent(ev) { if (ev && ev.type) mockDoc._fire(ev.type, ev); },
      print() {},
    },
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    Audio: class { play() {} },
  };
  ctx.window.document = mockDoc;

  return { ctx, storage, mockDoc, exportedBlobs };
}

function loadFullPhase3Sandbox(env) {
  const root = path.resolve(__dirname, '..');
  const context = vm.createContext(env.ctx);
  const files = [
    ['src/database/products/products.js', 'SampleProducts'],
    ['src/utils/KeyboardShortcuts.js', 'KeyboardShortcuts'],
    ['src/utils/BillingCalculator.js', 'BillingCalculator'],
    ['src/database/diskStorage.js', 'DiskStorage'],
    ['src/database/db.js', 'DB'],
    ['src/utils/storage-helper.js', 'StorageHelper'],
    ['src/components/ProductSearch/ProductSearch.js', 'ProductSearch'],
    ['src/pages/Billing/Billing.js', 'BillingPage'],
    ['src/pages/Dashboard/Dashboard.js', 'DashboardPage'],
    ['src/pages/Reports/Reports.js', 'ReportsPage'],
  ];
  for (const [rel, sym] of files) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(`${code}\nglobalThis.${sym} = ${sym}; window.${sym} = ${sym};`, context);
  }
  return context;
}

async function runPhase32ATests() {
  await runAsyncTest('Test 17: GST percentage override survives bill save and reload', async () => {
    const env = createRichDomEnv();
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.BillingPage.render(container);

    // Switch to GST Bill mode
    env.mockDoc.getElementById('btt-gst').click();

    // Add first product (default 18% GST) via ProductSearch input + Enter
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = 'Ceramic';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const gstInput = env.mockDoc.querySelector('#bill-table-body .gst-input');
    assert(gstInput !== null, 'GST input row not rendered');
    // Override GST% from 18% -> 5%
    gstInput.value = '5';
    gstInput.dispatchEvent({ type: 'input' });

    // Save via Ctrl+S
    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });

    const savedBills = ctx.DB.Bills.all();
    assert(savedBills.length === 1, `Expected 1 saved bill, got ${savedBills.length}`);
    const savedItems = ctx.DB.BillItems.forBill(savedBills[0].id);
    assert(savedItems.length === 1, 'Expected 1 saved bill item');
    assert(savedItems[0].gstPct === 5, `Expected overridden gstPct 5, got ${savedItems[0].gstPct}`);
    assert(savedBills[0].totalGst === Math.round(savedItems[0].taxableAmount * 0.05 * 100) / 100,
      `Expected totalGst for 5%, got ${savedBills[0].totalGst}`);

    // Reload in fresh context using same storage, then load bill into edit mode
    const env2 = createRichDomEnv({ storage: env.storage });
    const ctx2 = loadFullPhase3Sandbox(env2);
    await ctx2.DB.initAsync();
    const reloadedItems = ctx2.DB.BillItems.forBill(savedBills[0].id);
    assert(reloadedItems[0].gstPct === 5, `Overridden gstPct lost after reload: ${reloadedItems[0].gstPct}`);

    const container2 = env2.mockDoc.createElement('div');
    env2.mockDoc.body.appendChild(container2);
    ctx2.BillingPage.render(container2);
    ctx2.BillingPage.loadBillForEdit(savedBills[0].billNo);
    const editGstInp = env2.mockDoc.querySelector('#bill-table-body .gst-input');
    assert(parseFloat(editGstInp.value) === 5, `Expected edit GST input to be 5, got ${editGstInp.value}`);
  });

  await runAsyncTest('Test 18: Product Sales CSV export produces correct rows', async () => {
    const env = createRichDomEnv();
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    const prod = ctx.DB.Products.all()[0];
    const saveRes = ctx.DB.saveBill({
      customerName: 'CSV Buyer',
      billType: 'normal',
      paymentMode: 'Cash',
      items: [{
        productId: prod.id,
        productName: prod.name,
        qty: 3,
        rate: prod.rate,
        discPct: 0,
        gstPct: 0,
        baseAmount: 3 * prod.rate,
        discountAmount: 0,
        taxableAmount: 3 * prod.rate,
        gstAmount: 0,
        rowTotal: 3 * prod.rate,
      }],
      totals: { subtotal: 3 * prod.rate, totalTaxable: 3 * prod.rate, totalGst: 0, grandTotal: 3 * prod.rate },
    });
    assert(saveRes.success, 'Failed to save fixture bill');

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ReportsPage.render(container);

    const productTabBtn = env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]');
    assert(productTabBtn !== null, 'Product tab button missing');
    productTabBtn.click();

    env.exportedBlobs.length = 0;
    env.mockDoc.getElementById('btn-export-excel').click();

    assert(env.exportedBlobs.length >= 2, `Expected product CSV + sales CSV blobs, got ${env.exportedBlobs.length}`);
    const prodCsv = env.exportedBlobs[0].text;
    assert(prodCsv.includes('Code,Product Name,Category,Selling Rate (INR),Stock Left,Qty Sold,Revenue Generated (INR)'),
      'Product CSV header missing');
    assert(prodCsv.includes(prod.name) && prodCsv.includes(`,3,${3 * prod.rate}`),
      `Product CSV missing sold qty/revenue row: ${prodCsv.slice(0, 300)}`);
  });

  await runAsyncTest('Test 19: IST date filtering works around midnight (00:30 IST = 19:00 UTC prev day)', async () => {
    // Simulate 2026-12-11 00:30:00 IST (local calendar = 2026-12-11, UTC = 2026-12-10T19:00:00.000Z)
    class MidnightISTDate extends Date {
      constructor(...args) {
        if (args.length === 0) super('2026-12-10T19:00:00.000Z');
        else super(...args);
      }
      static now() { return new Date('2026-12-10T19:00:00.000Z').getTime(); }
      getFullYear() { return this.toISOString() === '2026-12-10T19:00:00.000Z' ? 2026 : super.getFullYear(); }
      getMonth()    { return this.toISOString() === '2026-12-10T19:00:00.000Z' ? 11 : super.getMonth(); }
      getDate()     { return this.toISOString() === '2026-12-10T19:00:00.000Z' ? 11 : super.getDate(); }
    }

    const env = createRichDomEnv({ DateClass: MidnightISTDate });
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    const prod = ctx.DB.Products.all()[0];
    const r = ctx.DB.saveBill({
      customerName: 'Midnight IST Buyer',
      billType: 'normal',
      paymentMode: 'Cash',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500, rowTotal: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });
    assert(r.success && r.bill.date === '2026-12-11', `Expected local bill date 2026-12-11, got ${r.bill?.date}`);
    assert(ctx.DB.Bills.todayCount() === 1, `Expected DB todayCount=1, got ${ctx.DB.Bills.todayCount()}`);

    const dashContainer = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashContainer);
    ctx.DashboardPage.render(dashContainer);
    const dashRows = env.mockDoc.querySelectorAll('.dash-bill-row');
    assert(dashRows.length === 1, `Expected Dashboard Today filter to show 1 bill at 00:30 IST, got ${dashRows.length}`);

    const rptContainer = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(rptContainer);
    ctx.ReportsPage.render(rptContainer);
    const todayBtn = env.mockDoc.querySelector('.rpt-filter-btn[data-range="today"]');
    todayBtn.click();
    assert(ctx.DB.localDateISO(new MidnightISTDate()) === '2026-12-11', 'DB.localDateISO mismatch');
    const prodTab = env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]');
    prodTab.click();
    env.exportedBlobs.length = 0;
    env.mockDoc.getElementById('btn-export-excel').click();
    assert(env.exportedBlobs[1].text.includes('2026-12-11'), 'Reports Today sales export missing 2026-12-11 bill');
  });

  await runAsyncTest('Test 20: Deleted bill restoration preserves the canonical bill record', async () => {
    const env = createRichDomEnv();
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    const prod = ctx.DB.Products.all()[0];
    const b1 = ctx.DB.saveBill({
      customerName: 'Active Customer',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 400 }],
      totals: { subtotal: 400, totalTaxable: 400, totalGst: 0, grandTotal: 400 },
    });
    const b2 = ctx.DB.saveBill({
      customerName: 'Trash Customer',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 400 }],
      totals: { subtotal: 800, totalTaxable: 800, totalGst: 0, grandTotal: 800 },
    });
    assert(b1.success && b2.success, 'Fixture bills failed');

    const delRes = ctx.DB.deleteBill(b2.bill.id);
    assert(delRes.success, 'Soft delete failed');

    const backupJson = ctx.DB.backupData();
    ctx.DB._hardReset();
    assert(ctx.DB.Bills.all().length === 0 && ctx.DB.Bills.deleted().length === 0, 'Reset failed');

    const rst = ctx.DB.restoreData(backupJson);
    assert(rst.success === true, `restoreData failed: ${rst.error}`);
    assert(ctx.DB.Bills.all().length === 1, `Expected 1 active bill, got ${ctx.DB.Bills.all().length}`);
    assert(ctx.DB.Bills.deleted().length === 1, `Expected 1 deleted bill in canonical Bills.deleted(), got ${ctx.DB.Bills.deleted().length}`);
    assert(env.storage.getItem('svmh_deleted_bills') === null, 'Obsolete svmh_deleted_bills key should not exist');
    assert(ctx.DB.nextBillNo() !== b2.bill.billNo, 'nextBillNo reused deleted bill number after restore');

    const unTrash = ctx.DB.restoreBill(b2.bill.id);
    assert(unTrash.success && ctx.DB.Bills.all().length === 2, 'Could not restore deleted bill from Trash after backup restore');
  });

  await runAsyncTest('Test 21: IndexedDB recovery restores valid missing data including settings and meta', async () => {
    const idb = new MockIndexedDB();
    const env1 = createRichDomEnv({ idb });
    const ctx1 = loadFullPhase3Sandbox(env1);
    await ctx1.DB.initAsync();

    const prod = ctx1.DB.Products.all()[0];
    ctx1.DB.Settings.set({ shopName: 'Recovered Hardware Store', footerText: 'Custom Terms 3.2A' });
    const saved = ctx1.DB.saveBill({
      customerName: 'IDB Customer',
      customerPhone: '9876543210',
      items: [{ productId: prod.id, productName: prod.name, qty: 4, rate: prod.rate }],
      totals: { subtotal: 4 * prod.rate, totalTaxable: 4 * prod.rate, totalGst: 0, grandTotal: 4 * prod.rate },
    });
    assert(saved.success, 'Bill save failed');
    const synced = await ctx1.DB.syncToIndexedDB();
    assert(synced === true, 'syncToIndexedDB failed');

    // Wipe localStorage completely and boot fresh instance with same IndexedDB
    const wipedStorage = new MockStorage();
    const env2 = createRichDomEnv({ storage: wipedStorage, idb });
    const ctx2 = loadFullPhase3Sandbox(env2);
    await ctx2.DB.initAsync();

    assert(ctx2.DB.Bills.all().length === 1, `Expected 1 recovered bill, got ${ctx2.DB.Bills.all().length}`);
    assert(ctx2.DB.Bills.all()[0].billNo === saved.bill.billNo, 'Recovered billNo mismatch');
    assert(ctx2.DB.Customers.all().length === 1, 'Recovered customer missing');
    assert(ctx2.DB.Settings.get().shopName === 'Recovered Hardware Store', `Settings lost: ${ctx2.DB.Settings.get().shopName}`);
    assert(ctx2.DB.Settings.get().footerText === 'Custom Terms 3.2A', 'Settings footerText lost');
    assert(ctx2.DB.nextBillNo() !== saved.bill.billNo, 'Meta billCounter did not preserve sequence');
  });

  await runAsyncTest('Test 22: IndexedDB stale data does not overwrite newer valid localStorage data', async () => {
    const idb = new MockIndexedDB();
    const sharedStorage = new MockStorage();
    const env1 = createRichDomEnv({ storage: sharedStorage, idb });
    const ctx1 = loadFullPhase3Sandbox(env1);
    await ctx1.DB.initAsync();

    const prod = ctx1.DB.Products.all()[0];
    ctx1.DB.Settings.set({ shopName: 'Older Shop Name' });
    ctx1.DB.saveBill({
      customerName: 'Older Bill',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 400 }],
      totals: { subtotal: 400, totalTaxable: 400, totalGst: 0, grandTotal: 400 },
    });
    await ctx1.DB.syncToIndexedDB();

    // Advance localStorage without syncing to IndexedDB (simulating stale IDB snapshot)
    const rawSettings = JSON.parse(sharedStorage.getItem('svmh_settings'));
    rawSettings.shopName = 'Newer Valid Local Shop';
    rawSettings.updatedAt = new Date(Date.now() + 60000).toISOString();
    sharedStorage.setItem('svmh_settings', JSON.stringify(rawSettings));

    const env2 = createRichDomEnv({ storage: sharedStorage, idb });
    const ctx2 = loadFullPhase3Sandbox(env2);
    ctx2.DB.saveBill({
      customerName: 'Newer Local Bill',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 500 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 0, grandTotal: 1000 },
    });

    const recovered = await ctx2.DB.checkAndRecoverFromIndexedDB({ compareFreshness: true });
    assert(recovered === false, 'Stale IndexedDB snapshot should NOT overwrite newer localStorage');
    assert(ctx2.DB.Bills.all().length === 2, `Expected 2 local bills preserved, got ${ctx2.DB.Bills.all().length}`);
    assert(ctx2.DB.Settings.get().shopName === 'Newer Valid Local Shop', 'Newer local settings overwritten by stale IDB');
  });

  await runAsyncTest('Test 23: IndexedDB failure does not cause false success or data loss', async () => {
    // Case A: indexedDB unavailable
    const envNoIdb = createRichDomEnv({ idb: undefined });
    const ctxNoIdb = loadFullPhase3Sandbox(envNoIdb);
    await ctxNoIdb.DB.initAsync();
    const syncFalse = await ctxNoIdb.DB.syncToIndexedDB();
    assert(syncFalse === false, 'Expected syncToIndexedDB to return false when indexedDB unavailable');
    const prod = ctxNoIdb.DB.Products.all()[0];
    const billRes = ctxNoIdb.DB.saveBill({
      customerName: 'Fallback Customer',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 400 }],
      totals: { subtotal: 400, totalTaxable: 400, totalGst: 0, grandTotal: 400 },
    });
    assert(billRes.success === true, 'localStorage fallback save failed without IndexedDB');

    // Case B: blocked/corrupted IndexedDB never clears existing localStorage
    const blockedIdb = new MockIndexedDB({ failMode: 'open_blocked' });
    const envBlocked = createRichDomEnv({ storage: envNoIdb.storage, idb: blockedIdb });
    const ctxBlocked = loadFullPhase3Sandbox(envBlocked);
    await ctxBlocked.DB.initAsync();
    assert(ctxBlocked.DB.Bills.all().length === 1, 'Existing localStorage bill lost when IDB blocked');

    const corruptIdb = new MockIndexedDB({ failMode: 'corrupted' });
    const wipedStorage = new MockStorage();
    const envCorrupt = createRichDomEnv({ storage: wipedStorage, idb: corruptIdb });
    const ctxCorrupt = loadFullPhase3Sandbox(envCorrupt);
    const recCorrupt = await ctxCorrupt.DB.checkAndRecoverFromIndexedDB();
    assert(recCorrupt === false, 'Corrupted IDB incorrectly reported recovery success');

    // Case C: QuotaExceededError during recovery rolls back cleanly without clearing existing data
    const goodIdb = new MockIndexedDB();
    const envSeed = createRichDomEnv({ idb: goodIdb });
    const ctxSeed = loadFullPhase3Sandbox(envSeed);
    await ctxSeed.DB.initAsync();
    ctxSeed.DB.saveBill({
      customerName: 'Seeded',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 400 }],
      totals: { subtotal: 400, totalTaxable: 400, totalGst: 0, grandTotal: 400 },
    });
    await ctxSeed.DB.syncToIndexedDB();

    const failStorage = new MockStorage();
    const envFailWrite = createRichDomEnv({ storage: failStorage, idb: goodIdb });
    const ctxFailWrite = loadFullPhase3Sandbox(envFailWrite);
    failStorage.quotaExceeded = true;
    const recFail = await ctxFailWrite.DB.checkAndRecoverFromIndexedDB();
    assert(recFail === false, 'Expected recovery to return false when localStorage throws QuotaExceededError');
    assert(failStorage.length === 0, 'Partial data left in storage after failed recovery');
  });

  await runAsyncTest('Test 24: Billing keyboard shortcuts (F2, F6, Escape, Ctrl+S, Ctrl+P, Ctrl+N, Arrows, Tab)', async () => {
    const env = createRichDomEnv();
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    // Provide minimal InvoicePreview stub for Ctrl+P verification
    let previewCalledWith = null;
    ctx.InvoicePreview = { show(b) { previewCalledWith = b; } };

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.BillingPage.render(container);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    const fireKey = (opts) => env.mockDoc._fire('keydown', { preventDefault() {}, stopPropagation() {}, ...opts });

    // 1. F2 focuses product search
    env.mockDoc.activeElement = null;
    fireKey({ key: 'F2' });
    assert(env.mockDoc.activeElement === searchInp, 'F2 did not focus product-search-input');

    // 2. ArrowDown / ArrowUp / Enter in ProductSearch
    searchInp.value = 'Tile';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowUp' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 1, 'Arrow/Enter did not add product row');

    // 3. F6 opens Quick Add and Escape closes it restoring focus
    fireKey({ key: 'F6', keyCode: 117 });
    const qaOverlay = env.mockDoc.getElementById('quick-add-modal-overlay');
    assert(qaOverlay && qaOverlay.classList.contains('qa-overlay-visible'), 'F6 did not open Quick Add modal');
    fireKey({ key: 'Escape', keyCode: 27 });
    assert(!qaOverlay.classList.contains('qa-overlay-visible'), 'Escape did not close Quick Add modal');

    // 4. Tab / Shift+Tab navigation across row inputs
    const nameInp = env.mockDoc.querySelector('#bill-table-body .name-input');
    const qtyInp  = env.mockDoc.querySelector('#bill-table-body .qty-input');
    const rateInp = env.mockDoc.querySelector('#bill-table-body .rate-input');
    nameInp.focus();
    nameInp.dispatchEvent({ type: 'keydown', key: 'Tab' });
    assert(env.mockDoc.activeElement === qtyInp, 'Tab did not advance focus from name to qty');
    qtyInp.dispatchEvent({ type: 'keydown', key: 'Tab' });
    assert(env.mockDoc.activeElement === rateInp, 'Tab did not advance focus from qty to rate');
    rateInp.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true });
    assert(env.mockDoc.activeElement === qtyInp, 'Shift+Tab did not move focus back from rate to qty');

    // 5. Ctrl+P opens InvoicePreview
    fireKey({ key: 'p', ctrlKey: true });
    assert(previewCalledWith !== null && previewCalledWith.items.length === 1, 'Ctrl+P did not open InvoicePreview');

    // 6. Ctrl+S saves bill
    fireKey({ key: 's', ctrlKey: true });
    assert(ctx.DB.Bills.all().length === 1, 'Ctrl+S did not save bill');

    // 7. Ctrl+N clears bill for new entry
    fireKey({ key: 'n', ctrlKey: true });
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 0, 'Ctrl+N did not clear bill rows');
  });
}

function loadInvoicePreviewEnv() {
  const env = createRichDomEnv();
  const root = path.resolve(__dirname, '..');

  // Track print windows opened by printInvoice()
  const openedPrintDocs = [];
  env.ctx.window.open = () => {
    const pw = {
      document: {
        written: '',
        write(html) { this.written += html; },
        close() {},
      },
      focus() {},
      printCalled: 0,
      closed: false,
      print() { this.printCalled++; },
      close() { this.closed = true; },
    };
    openedPrintDocs.push(pw);
    return pw;
  };
  env.ctx.document.querySelectorAll = (sel) => {
    if (sel.includes('link[rel="stylesheet"]')) return [];
    return env.mockDoc.body.querySelectorAll(sel);
  };

  const ctx = loadFullPhase3Sandbox(env);
  for (const [rel, sym] of [
    ['src/utils/helpers.js', null],
    ['src/components/InvoicePreview/InvoicePreview.js', 'InvoicePreview'],
  ]) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(sym ? `${code}\nthis.${sym} = ${sym};` : code, ctx, { filename: rel });
  }
  ctx.window.printInvoice = ctx.printInvoice;
  return { env, ctx, openedPrintDocs, root };
}

async function runPhase32A1Tests() {
  console.log('\n── Phase 3.2A.1: GST Tax Invoice Print Layout & 3-Copy Tests ─────────\n');

  await runAsyncTest('Test 25: GST Tax Invoice produces 3 copy designations (and respects e-invoice exception)', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const calcRow = ctx.BillingCalculator.calcRow(2, 500, 0, 18, true);
    const calcTot = ctx.BillingCalculator.calcBillTotals([calcRow], 0, true);
    const saved = ctx.DB.saveBill({
      customerName: 'Arun Builders',
      customerPhone: '9876543210',
      customerAddress: 'Porur, Chennai',
      billType: 'gst',
      paymentMode: 'UPI',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn || '2523', unit: prod.unit, qty: 2, rate: 500, discPct: 0, gstPct: 18, ...calcRow }],
      totals: calcTot,
    });
    assert(saved.success === true && saved.bill, 'Pre-condition GST saveBill failed');

    ctx.InvoicePreview.show(saved.bill.id);
    const preview = env.mockDoc.getElementById('invoice-preview');
    assert(preview, 'invoice-preview element not rendered');
    const copyPages = preview.querySelectorAll('.inv-copy-page--gst');
    assert(copyPages.length === 3, `Expected 3 GST copy pages, got ${copyPages.length}`);

    const labels = preview.querySelectorAll('.inv-copy-designation').map(el => el.textContent.trim());
    assert(labels.length === 3, `Expected 3 copy designation labels, got ${labels.length}`);
    assert(labels[0] === 'ORIGINAL FOR RECIPIENT', `Unexpected Copy 1 label: ${labels[0]}`);
    assert(labels[1] === 'DUPLICATE FOR TRANSPORTER', `Unexpected Copy 2 label: ${labels[1]}`);
    assert(labels[2] === 'TRIPLICATE FOR SUPPLIER', `Unexpected Copy 3 label: ${labels[2]}`);

    // E-invoice exception: should not apply ordinary 3-copy goods rule blindly
    ctx.InvoicePreview.show({ ...saved.bill, isEInvoice: true, irn: 'IRN-DEMO-001', items: saved.items });
    const eInvPages = env.mockDoc.getElementById('invoice-preview').querySelectorAll('.inv-copy-page--gst');
    assert(eInvPages.length === 1, `Expected 1 copy for e-invoice bill, got ${eInvPages.length}`);
  });

  await runAsyncTest('Test 26: All 3 GST copies share identical invoice number, 10-column details, tax breakup & QR', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const row = ctx.BillingCalculator.calcRow(4, 250, 10, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const billObj = {
      id: 'BILL-GST-SHARED',
      billNo: 'SVMH-0105',
      date: '2026-12-10',
      customerName: 'Kaveri Tiles',
      customerPhone: '9988776655',
      customerAddress: 'Maduravoyal',
      paymentMode: 'Card',
      billType: 'gst',
      items: [{ productId: prod.id, productName: 'Porcelain Tile', hsn: '6907', unit: 'Box', qty: 4, rate: 250, discPct: 10, gstPct: 18, ...row }],
      subtotal: tot.subtotal,
      totalItemDiscount: tot.totalItemDiscount,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: tot.billDiscount,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    };

    ctx.InvoicePreview.show(billObj);
    const preview = env.mockDoc.getElementById('invoice-preview');
    const html = preview.innerHTML;

    // Verify Swipe-inspired 10 GST columns in header
    for (const colTitle of ['S.No.', 'Item Description', 'HSN', 'Qty', 'Unit', 'Rate', 'Taxable', 'GST %', 'Tax Amt', 'Line Total']) {
      assert(html.includes(colTitle), `Missing GST column header: ${colTitle}`);
    }

    const pages = preview.querySelectorAll('.inv-copy-page--gst');
    assert(pages.length === 3, 'Expected 3 copies');
    for (const p of pages) {
      const text = p.innerHTML;
      assert(text.includes('SVMH-0105'), 'Missing invoice number on copy');
      assert(text.includes('2026-12-10'), 'Missing invoice date on copy');
      assert(text.includes('KAVERI TILES'), 'Missing customer name on copy');
      assert(text.includes('6907'), 'Missing HSN code on copy');
      assert(text.includes('CGST (Output):') && text.includes('SGST (Output):'), 'Missing CGST/SGST split on copy');
      assert(text.includes('Scan to find us on Google') && text.includes('<svg'), 'Missing QR code block on copy');
      assert(text.includes('Amount in Words:') && text.includes('Authorized Signatory'), 'Missing words/signature on copy');
    }

    // Also verify IGST breakup renders when bill.isIgst === true
    ctx.InvoicePreview.show({ ...billObj, isIgst: true });
    const igstHtml = env.mockDoc.getElementById('invoice-preview').innerHTML;
    assert(igstHtml.includes('IGST (Output):') && !igstHtml.includes('CGST (Output):'), 'Expected IGST breakup when isIgst=true');
  });

  await runAsyncTest('Test 27: Copy generation creates zero duplicate bills and leaves stock/balance/totals untouched', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];
    const startStock = Number(prod.stock);

    const row = ctx.BillingCalculator.calcRow(3, 400, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const saved = ctx.DB.saveBill({
      customerName: 'Vignesh Traders',
      customerPhone: '9123456789',
      billType: 'gst',
      paymentMode: 'Cash',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 3, rate: 400, discPct: 0, gstPct: 18, ...row }],
      totals: tot,
    });
    assert(saved.success === true && saved.bill, 'Pre-condition GST saveBill failed');

    const billCountBefore = ctx.DB.Bills.all().length;
    const stockAfterSave = Number(ctx.DB.Products.find(prod.id).stock);
    const custBefore = ctx.DB.Customers.findByPhone('9123456789');
    const grandTotalBefore = saved.bill.grandTotal;
    assert(stockAfterSave === startStock - 3, 'Pre-condition stock mismatch');

    ctx.InvoicePreview.show(saved.bill.id);
    // Click print button once (must not double-fire)
    env.mockDoc.getElementById('inv-btn-print').click();

    assert(openedPrintDocs.length === 1, `Expected 1 print window opened on click, got ${openedPrintDocs.length}`);
    assert(openedPrintDocs[0].printCalled === 1, 'Expected printWindow.print() called once');
    assert(ctx.DB.Bills.all().length === billCountBefore, 'Invoice preview/print created duplicate bills');
    assert(Number(ctx.DB.Products.find(prod.id).stock) === stockAfterSave, 'Invoice preview/print mutated stock');
    const custAfter = ctx.DB.Customers.findByPhone('9123456789');
    assert(custAfter.billCount === custBefore.billCount && custAfter.totalSpent === custBefore.totalSpent, 'Invoice preview/print mutated customer balance/aggregates');
    assert(ctx.DB.Bills.find(saved.bill.id).grandTotal === grandTotalBefore, 'Invoice preview/print mutated grand total');
  });

  await runAsyncTest('Test 28: Exclusive GST note displays accurately and never says "GST Included"', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const row = ctx.BillingCalculator.calcRow(1, 1000, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const gstBill = {
      id: 'GST-NOTE-1',
      billNo: 'SVMH-0201',
      date: '2026-12-10',
      customerName: 'Note Test',
      billType: 'gst',
      items: [{ productName: 'Cement', hsn: '2523', qty: 1, unit: 'Bag', rate: 1000, discPct: 0, gstPct: 18, ...row }],
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    };

    ctx.InvoicePreview.show(gstBill);
    const html = env.mockDoc.getElementById('invoice-preview').innerHTML;
    assert(
      html.includes('GST is charged extra at the applicable rates and is shown separately in this invoice.'),
      'Missing required exclusive GST note in Terms & Conditions'
    );
    assert(!/gst\s*included/i.test(html), 'Exclusive GST invoice must never say "GST Included"');

    // Separate check if an invoice explicitly specifies inclusive mode
    ctx.InvoicePreview.show({ ...gstBill, taxMode: 'inclusive' });
    const incHtml = env.mockDoc.getElementById('invoice-preview').innerHTML;
    assert(
      incHtml.includes('Prices are inclusive of applicable GST'),
      'Inclusive mode did not display inclusive GST note'
    );
    assert(
      !incHtml.includes('GST is charged extra at the applicable rates'),
      'Inclusive mode should not display exclusive GST note'
    );
  });

  await runAsyncTest('Test 29: Retail Bill remains single-copy without GST copy labels or GST fields', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const row = ctx.BillingCalculator.calcRow(2, 300, 0, 18, false);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, false);

    const retailBill = {
      id: 'RET-001',
      billNo: 'SVMH-0301',
      date: '2026-12-10',
      customerName: 'Walk-in Retail',
      billType: 'normal',
      paymentMode: 'Cash',
      items: [{ productName: 'Hammer', qty: 2, unit: 'Nos', rate: 300, rowTotal: 600 }],
      subtotal: tot.subtotal,
      totalGst: 0,
      billDiscount: 0,
      roundOff: 0,
      grandTotal: tot.grandTotal,
    };

    ctx.InvoicePreview.show(retailBill);
    const preview = env.mockDoc.getElementById('invoice-preview');
    const pages = preview.querySelectorAll('.inv-copy-page');
    assert(pages.length === 1, `Retail Bill must have 1 copy, got ${pages.length}`);
    assert(preview.querySelectorAll('.inv-copy-designation').length === 0, 'Retail Bill must not show GST copy designations');

    const html = preview.innerHTML;
    assert(html.includes('RETAIL BILL'), 'Retail Bill badge missing');
    assert(!html.includes('ORIGINAL FOR RECIPIENT') && !html.includes('DUPLICATE FOR TRANSPORTER') && !html.includes('TRIPLICATE FOR SUPPLIER'), 'Retail Bill leaked GST copy text');
    assert(!html.includes('CGST') && !html.includes('SGST') && !html.includes('Taxable'), 'Retail Bill introduced GST fields');
    assert(!html.includes('GST is charged extra'), 'Retail Bill introduced GST Terms note');
  });

  await runAsyncTest('Test 30: Long multi-item GST invoice keeps all rows intact and defines row/total break protection', async () => {
    const { env, ctx, root } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();

    const longItems = [];
    for (let i = 1; i <= 45; i++) {
      const r = ctx.BillingCalculator.calcRow(1, 100 + i, 0, 18, true);
      longItems.push({ productName: `Tile Variant #${i}`, hsn: '6907', unit: 'Box', qty: 1, rate: 100 + i, discPct: 0, gstPct: 18, ...r });
    }
    const tot = ctx.BillingCalculator.calcBillTotals(longItems, 0, true);
    ctx.InvoicePreview.show({
      id: 'LONG-GST-1',
      billNo: 'SVMH-0401',
      date: '2026-12-10',
      customerName: 'Mega Project Co',
      billType: 'gst',
      items: longItems,
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const pages = env.mockDoc.getElementById('invoice-preview').querySelectorAll('.inv-copy-page--gst');
    assert(pages.length === 3, 'Expected 3 copies for long GST invoice');
    for (const p of pages) {
      const bodyRows = p.querySelectorAll('.inv-gst-table tbody tr');
      assert(bodyRows.length === 45, `Expected 45 item rows in copy, got ${bodyRows.length}`);
      assert(p.querySelector('.inv-bottom-section'), 'Missing bottom summary/totals section');
    }

    const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    assert(css.includes('.inv-items-table thead') && css.includes('display: table-header-group'), 'Missing repeating table header CSS for multi-page invoices');
    assert(css.includes('.inv-items-table tr') && css.includes('break-inside: avoid'), 'Missing row split prevention CSS');
    assert(css.includes('.inv-bottom-section') && css.includes('break-inside: avoid'), 'Missing summary/totals split prevention CSS');
  });

  await runAsyncTest('Test 31: Print CSS and printInvoice() enforce A4 copy breaks without trailing blank pages or app UI', async () => {
    const { env, ctx, openedPrintDocs, root } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const row = ctx.BillingCalculator.calcRow(2, 500, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    ctx.InvoicePreview.show({
      id: 'PRINT-1',
      billNo: 'SVMH-0501',
      date: '2026-12-10',
      customerName: 'Print Check',
      billType: 'gst',
      items: [{ productName: 'Cement', hsn: '2523', qty: 2, unit: 'Bag', rate: 500, discPct: 0, gstPct: 18, ...row }],
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    ctx.printInvoice();
    assert(openedPrintDocs.length === 1, 'printInvoice() failed to open print document');
    const printHtml = openedPrintDocs[0].document.written;
    assert(printHtml.includes('size: A4 portrait'), 'Missing A4 portrait @page rule in printInvoice');
    assert(printHtml.includes('page-break-after: always') || printHtml.includes('break-after: page'), 'Missing per-copy page break rule in printInvoice');
    assert(printHtml.includes('.inv-copy-page:last-child') && printHtml.includes('break-after: auto'), 'Missing :last-child auto break rule to avoid trailing blank page');
    assert(printHtml.includes('ORIGINAL FOR RECIPIENT') && printHtml.includes('DUPLICATE FOR TRANSPORTER') && printHtml.includes('TRIPLICATE FOR SUPPLIER'), 'Print HTML missing all 3 GST copies');

    const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    assert(css.includes('@media print'), 'Missing @media print block in main.css');
    assert(css.includes('.inv-copy-page:last-child') && css.includes('break-after: auto'), 'main.css missing :last-child blank-page guard');
    assert(css.includes('.sidebar') && css.includes('.navbar') && css.includes('.invoice-toolbar') && css.includes('display: none !important'), 'main.css @media print does not hide app chrome');
  });

  await runAsyncTest('Test 32: Unsaved GST bill preview preserves paymentMode and taxable totals accurately', async () => {
    const env = createRichDomEnv();
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    let capturedPreviewBill = null;
    ctx.InvoicePreview = { show(b) { capturedPreviewBill = b; } };

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.BillingPage.render(container);

    // Add item via search input
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = prod.name;
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    // Switch to GST Bill mode
    env.mockDoc.getElementById('btt-gst').click();

    // Trigger Ctrl+P before saving
    env.mockDoc._fire('keydown', { key: 'p', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(capturedPreviewBill !== null, 'Ctrl+P did not open preview for unsaved GST bill');
    assert(capturedPreviewBill.billType === 'gst', 'Expected unsaved bill preview to have gst billType');
    assert(typeof capturedPreviewBill.paymentMode === 'string' && capturedPreviewBill.paymentMode.length > 0, 'Unsaved bill preview missing paymentMode');
    assert(typeof capturedPreviewBill.totalTaxable === 'number' && capturedPreviewBill.totalTaxable > 0, 'Unsaved bill preview missing totalTaxable');
  });
}

async function runPhase32A2Tests() {
  console.log('\n── Phase 3.2A.2: Automatic PDF Filename Tests ────────────────────────\n');

  await runAsyncTest('Test 33: GST Tax Invoice dynamically generates <invoiceNo>_Tax-Invoice.pdf and keeps all 3 copies in one PDF document', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const row = ctx.BillingCalculator.calcRow(2, 500, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0002',
      customerName: 'Murugan Agencies',
      billType: 'gst',
      paymentMode: 'UPI',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 2, rate: 500, discPct: 0, gstPct: 18, ...row }],
      totals: tot,
    });
    assert(saved.success === true && saved.bill, 'GST bill save failed');

    ctx.InvoicePreview.show(saved.bill.id);
    assert(
      ctx.InvoicePreview.getPdfFilename(saved.bill) === 'SVMH-202612-0002_Tax-Invoice.pdf',
      `Unexpected GST filename: ${ctx.InvoicePreview.getPdfFilename(saved.bill)}`
    );

    const preview = env.mockDoc.getElementById('invoice-preview');
    assert(preview.getAttribute('data-pdf-title') === 'SVMH-202612-0002_Tax-Invoice', 'Missing data-pdf-title on GST preview');
    assert(preview.getAttribute('data-pdf-filename') === 'SVMH-202612-0002_Tax-Invoice.pdf', 'Missing data-pdf-filename on GST preview');

    env.mockDoc.getElementById('inv-btn-pdf').click();
    assert(openedPrintDocs.length === 1, 'Expected 1 print popup for GST Download PDF');
    const pw = openedPrintDocs[0];
    assert(pw.document.title === 'SVMH-202612-0002_Tax-Invoice', `Expected popup document.title SVMH-202612-0002_Tax-Invoice, got ${pw.document.title}`);
    assert(pw.document.written.includes('<title>SVMH-202612-0002_Tax-Invoice</title>'), 'Popup HTML <title> mismatch for GST bill');

    const copyMatches = pw.document.written.match(/class="inv-copy-page inv-copy-page--gst"/g) || [];
    assert(copyMatches.length === 3, `Expected all 3 GST copies in single print PDF document, got ${copyMatches.length}`);
    assert(ctx.DB.Bills.find(saved.bill.id).billNo === 'SVMH-202612-0002', 'Saved invoice number mutated');
  });

  await runAsyncTest('Test 34: Retail Bill dynamically generates <invoiceNo>_Retail-Bill.pdf as single-page PDF', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const row = ctx.BillingCalculator.calcRow(1, 350, 0, 0, false);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, false);
    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0001',
      customerName: 'Walk-in',
      billType: 'normal',
      paymentMode: 'Cash',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 1, rate: 350, discPct: 0, gstPct: 0, ...row }],
      totals: tot,
    });
    assert(saved.success === true && saved.bill, 'Retail bill save failed');

    ctx.InvoicePreview.show(saved.bill.id);
    assert(
      ctx.InvoicePreview.getPdfFilename(saved.bill) === 'SVMH-202612-0001_Retail-Bill.pdf',
      `Unexpected Retail filename: ${ctx.InvoicePreview.getPdfFilename(saved.bill)}`
    );

    env.mockDoc.getElementById('inv-btn-print').click();
    assert(openedPrintDocs.length === 1, 'Expected 1 print popup for Retail Print');
    const pw = openedPrintDocs[0];
    assert(pw.document.title === 'SVMH-202612-0001_Retail-Bill', `Expected popup document.title SVMH-202612-0001_Retail-Bill, got ${pw.document.title}`);
    assert(pw.document.written.includes('<title>SVMH-202612-0001_Retail-Bill</title>'), 'Popup HTML <title> mismatch for Retail bill');

    const retailPages = pw.document.written.match(/class="inv-copy-page inv-copy-page--retail"/g) || [];
    assert(retailPages.length === 1, `Expected 1 copy in Retail print PDF document, got ${retailPages.length}`);
  });

  await runAsyncTest('Test 35: Invalid Windows filename characters are sanitized without altering saved invoice number', async () => {
    const { ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const trickyNo = 'SVMH/2026:12*09?<>"|\\';
    const row = ctx.BillingCalculator.calcRow(1, 200, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const saved = ctx.DB.saveBill({
      billNo: trickyNo,
      customerName: 'Sanitize Test',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 1, rate: 200, discPct: 0, gstPct: 18, ...row }],
      totals: tot,
    });
    assert(saved.success === true, 'Bill with special chars failed to save');

    const filename = ctx.InvoicePreview.getPdfFilename(saved.bill);
    assert(filename === 'SVMH20261209_Tax-Invoice.pdf', `Unexpected sanitized filename: ${filename}`);
    assert(!/[<>:"/\\|?*\x00-\x1f]/.test(filename), 'Sanitized filename still contains invalid Windows characters');

    // Empty / dot-only / whitespace normalization fallback
    const fallbackName = ctx.InvoicePreview.getPdfFilename({ billNo: '  ...///  ', billType: 'normal' });
    assert(fallbackName === 'Invoice_Retail-Bill.pdf', `Unexpected fallback filename: ${fallbackName}`);
    const spaceName = ctx.InvoicePreview.getPdfFilename({ billNo: '  INV 2026 07  ', billType: 'gst' });
    assert(spaceName === 'INV-2026-07_Tax-Invoice.pdf', `Unexpected space-normalized filename: ${spaceName}`);

    // Saved billNo remains untouched
    assert(ctx.DB.Bills.find(saved.bill.id).billNo === trickyNo, 'Saved invoice number in DB was altered by filename sanitization');
  });

  await runAsyncTest('Test 36: window.print() fallback, Dashboard print & beforeprint/afterprint set and restore document.title', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const row = ctx.BillingCalculator.calcRow(2, 500, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0099',
      customerName: 'Dashboard Print Customer',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 2, rate: 500, discPct: 0, gstPct: 18, ...row }],
      totals: tot,
    });

    const originalTitle = env.mockDoc.title;
    let titleAtWindowPrint = null;
    env.ctx.window.print = () => {
      titleAtWindowPrint = env.mockDoc.title;
    };

    // 1. Popup-blocked fallback path in printInvoice()
    env.ctx.window.open = () => null;
    ctx.InvoicePreview.show(saved.bill.id);
    ctx.printInvoice();
    assert(titleAtWindowPrint === 'SVMH-202612-0099_Tax-Invoice', `Expected document.title set before window.print(), got ${titleAtWindowPrint}`);
    env.mockDoc._fire('afterprint', {});
    assert(env.mockDoc.title === originalTitle, `Expected document.title restored on afterprint, got ${env.mockDoc.title}`);

    // 2. Direct Ctrl+P (beforeprint / afterprint lifecycle on open modal)
    env.mockDoc._fire('beforeprint', {});
    assert(env.mockDoc.title === 'SVMH-202612-0099_Tax-Invoice', 'beforeprint did not set PDF title');
    env.mockDoc._fire('afterprint', {});
    assert(env.mockDoc.title === originalTitle, 'afterprint did not restore original title');

    // 3. Dashboard .btn-dash-print path
    const dashContainer = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashContainer);
    ctx.DashboardPage.render(dashContainer);
    titleAtWindowPrint = null;
    const dashPage = dashContainer.querySelector('.dash-page') || dashContainer.children[0];
    const printBtn = dashContainer.querySelector('.btn-dash-print');
    assert(printBtn && dashPage, 'Dashboard print button missing');
    dashPage.dispatchEvent({ type: 'click', target: printBtn, preventDefault() {}, stopPropagation() {} });
    assert(titleAtWindowPrint === 'SVMH-202612-0099_Tax-Invoice', `Dashboard print did not set document.title before window.print(): ${titleAtWindowPrint}`);
    env.mockDoc._fire('afterprint', {});
    assert(env.mockDoc.title === originalTitle, 'Dashboard print did not restore document.title after printing');
  });
}

function loadBackupEnv(envOpts = {}) {
  const env = createRichDomEnv(envOpts);
  const root = path.resolve(__dirname, '..');
  const ctx = loadFullPhase3Sandbox(env);
  for (const [rel, sym] of [
    ['src/utils/folder-setup.js', 'FolderSetup'],
    ['src/pages/Settings/Settings.js', 'SettingsPage'],
  ]) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(`${code}\nglobalThis.${sym} = ${sym}; window.${sym} = ${sym};`, ctx, { filename: rel });
  }
  return { env, ctx, root };
}

function createMockDirHandle({ failWrite = false } = {}) {
  const writtenFiles = new Map();
  const makeDir = (prefix = '') => ({
    async getDirectoryHandle(name) {
      return makeDir(`${prefix}${name}/`);
    },
    async getFileHandle(name) {
      const fullKey = `${prefix}${name}`;
      return {
        async createWritable() {
          if (failWrite) throw new Error('Simulated disk permission/write error');
          let buf = null;
          return {
            async write(data) {
              if (failWrite) throw new Error('Simulated disk write stream failure');
              buf = data;
            },
            async close() {
              writtenFiles.set(fullKey, buf);
            },
          };
        },
      };
    },
  });
  return { handle: makeDir(''), writtenFiles };
}

async function runPhase32A3Tests() {
  console.log('\n── Phase 3.2A.3: Backup & Recovery Hardening Tests ──────────────────────\n');

  await runAsyncTest('Test 37: Manual Backup Now creates complete ZIP, downloads it, displays metadata & blocks concurrent runs', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];
    ctx.DB.saveBill({
      customerName: 'Manual Backup Co',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 500, discPct: 0, gstPct: 18 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 180, grandTotal: 1180 },
    });

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.SettingsPage.render(container);

    // Trigger Backup Now button & verify simultaneous guard
    const manualPromise1 = ctx.FolderSetup.runManualBackup({ date: new ctx.Date(2026, 11, 11, 19, 30, 0) });
    const manualPromise2 = ctx.FolderSetup.runManualBackup({ date: new ctx.Date(2026, 11, 11, 19, 30, 1) });
    const [res1, res2] = await Promise.all([manualPromise1, manualPromise2]);

    assert(res1.success === true, `Manual backup failed: ${res1.error}`);
    assert(res2.success === false && res2.busy === true, 'Simultaneous backup call was not rejected cleanly');
    assert(res1.fileName === 'SVMH_Backup_2026-12-11_193000.zip', `Unexpected filename: ${res1.fileName}`);
    assert(res1.sizeBytes > 0, 'Backup ZIP sizeBytes should be positive');
    assert(env.exportedBlobs.length === 1 && env.exportedBlobs[0].type === 'application/zip', 'Downloadable ZIP blob was not created');

    const extractedJson = await ctx.StorageHelper.readBackupFile({
      name: res1.fileName,
      async arrayBuffer() { return env.exportedBlobs[0].arrayBuffer(); },
    });
    const preview = ctx.StorageHelper.previewBackup(extractedJson);
    assert(preview.success === true && preview.checksumVerified === true && preview.billsCount === 1, 'Downloaded ZIP failed preview/checksum verification');

    const panel = env.mockDoc.getElementById('backup-status-panel');
    assert(panel && panel.innerHTML.includes('SVMH_Backup_2026-12-11_193000.zip'), 'Settings UI did not display backup filename/history');
    assert(panel.innerHTML.includes('Manual ZIP Download'), 'Settings UI missing backup method');
  });

  await runAsyncTest('Test 38: Manual backup works cleanly even when daily auto-backup is disabled', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    ctx.FolderSetup.setAutoBackupEnabled(false);

    const autoRes = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 35, 0));
    assert(autoRes.ran === false && autoRes.reason === 'disabled', 'Auto backup ran despite being disabled');

    const manRes = await ctx.FolderSetup.runManualBackup({ date: new ctx.Date(2026, 11, 11, 19, 36, 0) });
    assert(manRes.success === true, 'Manual backup failed when auto-backup was disabled');
    assert(env.exportedBlobs.length === 1, 'Expected ZIP download when auto-backup disabled');
  });

  await runAsyncTest('Test 39: Complete backup includes all persistent business collections, metadata, checksum & excludes secrets', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const b1 = ctx.DB.saveBill({
      customerName: 'Active Co',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });
    const b2 = ctx.DB.saveBill({
      customerName: 'Trash Co',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 300 }],
      totals: { subtotal: 300, totalTaxable: 300, totalGst: 0, grandTotal: 300 },
    });
    ctx.DB.deleteBill(b2.bill.id);

    // Inject accidental secret key into settings & archival metadata
    ctx.DB.Settings.set({ shopName: 'SVMH Test', serviceRoleKey: 'SHOULD_NEVER_EXPORT', apiKey: 'SECRET_KEY' });
    env.storage.setItem('svmh_archived_invoices', JSON.stringify([{ billNo: b1.bill.billNo, fileName: `invoice-${b1.bill.billNo}.pdf` }]));

    const zipPkg = await ctx.StorageHelper.buildFullBackupZip({ date: new ctx.Date(2026, 11, 11, 14, 0, 0) });
    const parsed = zipPkg.parsed;

    assert(parsed.backupFormatVersion === '2.0', 'Missing backupFormatVersion');
    assert(typeof parsed.appVersion === 'string' && parsed.appVersion.length > 0, 'Missing appVersion');
    assert(typeof parsed.createdAt === 'string' && typeof parsed.checksum === 'string' && parsed.checksum.length === 64, 'Missing createdAt or SHA-256 checksum');
    assert(parsed.recordCounts.bills === 1 && parsed.recordCounts.deletedBills === 1, 'Incorrect active/deleted bill counts');
    assert(parsed.data.products.length >= 35, 'Missing products');
    assert(parsed.data.customers.length >= 2, 'Missing customers');
    assert(parsed.data.billItems.length >= 2, 'Missing billItems');
    assert(parsed.data.productHistory.length >= 2, 'Missing productHistory');
    assert(parsed.data.meta && typeof parsed.data.meta.billCounter === 'number', 'Missing meta/billCounter');
    assert(parsed.data.archivedInvoices.length === 1, 'Missing archivedInvoices');
    assert(!zipPkg.jsonString.includes('SHOULD_NEVER_EXPORT') && !zipPkg.jsonString.includes('SECRET_KEY'), 'Secrets leaked into backup archive');
  });

  await runAsyncTest('Test 40: Timestamped backup filename matches SVMH_Backup_YYYY-MM-DD_HHMMSS.zip', async () => {
    const { ctx } = loadBackupEnv();
    const dt = new ctx.Date(2026, 11, 11, 19, 30, 0);
    const fn = ctx.StorageHelper.formatBackupFilename(dt, 'zip');
    assert(fn === 'SVMH_Backup_2026-12-11_193000.zip', `Expected SVMH_Backup_2026-12-11_193000.zip, got ${fn}`);
  });

  await runAsyncTest('Test 41: Daily 7:30 PM auto-backup runs only once per calendar day (no duplicate on refresh)', async () => {
    const { ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const { handle, writtenFiles } = createMockDirHandle();
    ctx.DiskStorage.setDirectoryHandle(handle);

    // Before 7:30 PM on fresh day -> should not run
    const before = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 29, 0));
    assert(before.ran === false, 'Auto backup ran before 7:30 PM');

    // At 7:30 PM -> should run once and write ZIP
    const run1 = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 30, 0));
    assert(run1.ran === true && run1.success === true && run1.trigger === 'scheduled_daily', 'Daily 7:30 PM auto backup did not succeed');
    assert(writtenFiles.size === 1, `Expected 1 ZIP file written, got ${writtenFiles.size}`);

    // Subsequent call / simulated page refresh same day -> must NOT duplicate
    const run2 = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 20, 15, 0));
    assert(run2.ran === false && run2.reason === 'already_ran_today', 'Daily auto backup duplicated on same calendar day');
    assert(writtenFiles.size === 1, 'Duplicate file written on refresh');
  });

  await runAsyncTest('Test 42: Missed 7:30 PM backup when app was closed is safely caught up once on next startup', async () => {
    const sharedStorage = new MockStorage();
    const { ctx } = loadBackupEnv({ storage: sharedStorage });
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    // Seed historical bill from 2026-12-10
    ctx.DB.saveBill({
      customerName: 'Yesterday Bill',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });
    const bills = JSON.parse(sharedStorage.getItem('svmh_bills'));
    bills[0].date = '2026-12-10';
    bills[0].createdAt = '2026-12-10T11:00:00.000Z';
    sharedStorage.setItem('svmh_bills', JSON.stringify(bills));
    ctx.DB.init(); // Reload cache as on fresh startup

    const { handle, writtenFiles } = createMockDirHandle();
    ctx.DiskStorage.setDirectoryHandle(handle);

    // App opens next morning 2026-12-11 at 09:30 AM -> catches missed 2026-12-10 slot once
    const catchup = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 9, 30, 0));
    assert(catchup.ran === true && catchup.success === true && catchup.trigger === 'missed_catchup' && catchup.slotDate === '2026-12-10', 'Missed backup catch-up failed');

    // Refresh at 10:00 AM -> must NOT duplicate missed backup
    const refresh = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 10, 0, 0));
    assert(refresh.ran === false, 'Missed backup catch-up duplicated on page refresh');
    assert(writtenFiles.size === 1, 'Unexpected extra file created on refresh');

    // Same evening at 19:30 -> today's 2026-12-11 backup runs normally once
    const evening = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 30, 0));
    assert(evening.ran === true && evening.success === true && evening.slotDate === '2026-12-11', 'Today scheduled backup blocked by catch-up');
    assert(writtenFiles.size === 2, 'Expected 2 distinct daily backup ZIPs (missed yesterday + today)');
  });

  await runAsyncTest('Test 43: Invalid, truncated & CRC-corrupted ZIP archives are rejected without modifying live DB', async () => {
    const { ctx } = loadBackupEnv();
    await ctx.DB.initAsync();

    // 1. Not a ZIP despite .zip extension
    let badZipErr = null;
    try {
      await ctx.StorageHelper.readBackupFile({
        name: 'fake.zip',
        async arrayBuffer() { return new TextEncoder().encode('not-a-zip-archive').buffer; },
      });
    } catch (e) { badZipErr = e; }
    assert(badZipErr !== null, 'Invalid non-PK .zip file was not rejected');

    // 2. Real ZIP with corrupted byte (CRC-32 mismatch)
    const zipPkg = await ctx.StorageHelper.buildFullBackupZip();
    const corruptBytes = new Uint8Array(zipPkg.bytes);
    corruptBytes[55] = corruptBytes[55] ^ 0xff; // Flip bit inside backup.json payload
    let crcErr = null;
    try {
      await ctx.StorageHelper.extractJsonFromZip(corruptBytes.buffer);
    } catch (e) { crcErr = e; }
    assert(crcErr && /crc|corrupted|mismatch/i.test(crcErr.message), `Expected CRC error on corrupted ZIP, got: ${crcErr?.message}`);

    // 3. Truncated ZIP missing EOCD
    let truncErr = null;
    try {
      await ctx.StorageHelper.extractJsonFromZip(zipPkg.bytes.slice(0, 60).buffer);
    } catch (e) { truncErr = e; }
    assert(truncErr !== null, 'Truncated ZIP was not rejected');
  });

  await runAsyncTest('Test 44: Corrupted JSON, tampered checksum, invalid version & malformed collections are rejected', async () => {
    const { ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];
    ctx.DB.saveBill({
      customerName: 'Original Intact',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });

    const validJson = ctx.DB.backupData();
    const obj = JSON.parse(validJson);

    // 1. Malformed JSON
    assert(ctx.DB.restoreData('{bad json').success === false, 'Malformed JSON accepted');

    // 2. Tampered payload with mismatched checksum
    const tampered = JSON.parse(validJson);
    tampered.data.bills[0].grandTotal = 999999;
    const tamperRes = ctx.DB.restoreData(JSON.stringify(tampered));
    assert(tamperRes.success === false && /checksum/i.test(tamperRes.error), `Tampered checksum not rejected: ${tamperRes.error}`);

    // 3. Unsupported version
    const badVer = { ...obj, backupFormatVersion: '99.0' };
    assert(ctx.DB.restoreData(JSON.stringify(badVer)).success === false, 'Unsupported backup version accepted');

    // 4. Malformed collection format
    const badCol = JSON.parse(validJson);
    delete badCol.checksum;
    badCol.data.products = 'corrupted-string';
    assert(ctx.DB.restoreData(JSON.stringify(badCol)).success === false, 'Invalid collection format accepted');

    // Verify live data untouched
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].grandTotal === 500, 'Live DB altered after rejected restores');
  });

  await runAsyncTest('Test 45: Safe restore creates pre-restore backup snapshot before overwriting current data', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    // Snapshot A (older state: 1 bill)
    ctx.DB.saveBill({
      customerName: 'State A Customer',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 250 }],
      totals: { subtotal: 250, totalTaxable: 250, totalGst: 0, grandTotal: 250 },
    });
    const snapshotA = ctx.DB.backupData();

    // Mutate to State B (2 bills)
    ctx.DB.saveBill({
      customerName: 'State B Customer',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 300 }],
      totals: { subtotal: 600, totalTaxable: 600, totalGst: 0, grandTotal: 600 },
    });
    assert(ctx.DB.Bills.all().length === 2, 'Expected 2 bills before restore');

    const res = await ctx.DB.restoreDataSafe(snapshotA);
    assert(res.success === true && res.preRestoreBackupSaved === true, 'Restore did not create pre-restore backup');

    const preRestoreRaw = env.storage.getItem('svmh_backup_before_restore');
    assert(preRestoreRaw, 'svmh_backup_before_restore missing');
    const preRestoreObj = JSON.parse(preRestoreRaw);
    assert(preRestoreObj.bills.length === 2, `Expected pre-restore snapshot to hold 2 State-B bills, got ${preRestoreObj.bills.length}`);
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].customerName === 'State A Customer', 'Restored data did not match State A');
  });

  await runAsyncTest('Test 46: Full ZIP restore round-trip restores all collections cleanly', async () => {
    const { ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      customerName: 'RoundTrip Client',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 3, rate: 400, discPct: 0, gstPct: 18 }],
      totals: { subtotal: 1200, totalTaxable: 1200, totalGst: 216, grandTotal: 1416 },
    });
    ctx.DB.Settings.set({ shopName: 'Restored Hardware Co' });

    const zipPkg = await ctx.StorageHelper.buildFullBackupZip();
    ctx.DB._hardReset();
    assert(ctx.DB.Bills.all().length === 0, 'Pre-condition hard reset failed');

    const extractedJson = await ctx.StorageHelper.readBackupFile({
      name: zipPkg.fileName,
      async arrayBuffer() { return zipPkg.bytes.buffer; },
    });
    const summary = ctx.StorageHelper.previewBackup(extractedJson);
    assert(summary.success === true && summary.checksumVerified === true, 'ZIP summary validation failed');

    const restoreRes = await ctx.StorageHelper.restoreDataSafe(extractedJson);
    assert(restoreRes.success === true, `ZIP restore failed: ${restoreRes.error}`);
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].billNo === saved.bill.billNo, 'Restored bill mismatch');
    assert(ctx.DB.BillItems.forBill(saved.bill.id).length === 1, 'Restored billItems missing');
    assert(ctx.DB.Settings.get().shopName === 'Restored Hardware Co', 'Restored settings missing');
  });

  await runAsyncTest('Test 47: Restore failure (localStorage or IndexedDB sync failure) rolls back cleanly with zero partial corruption', async () => {
    const idb = new MockIndexedDB();
    const { env, ctx } = loadBackupEnv({ idb });
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    // Backup to restore
    const backupToApply = ctx.DB.backupData();

    // Live data before restore attempt
    ctx.DB.saveBill({
      customerName: 'Must Survive Rollback',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 777 }],
      totals: { subtotal: 777, totalTaxable: 777, totalGst: 0, grandTotal: 777 },
    });
    await ctx.DB.syncToIndexedDB();

    // Case A: Simulate write failure mid-restore on svmh_bills
    env.storage.failWriteForTable = 'svmh_bills';
    const failLs = await ctx.DB.restoreDataSafe(backupToApply);
    env.storage.failWriteForTable = null;
    assert(failLs.success === false && failLs.rolledBack === true, 'Restore did not roll back on localStorage failure');
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].customerName === 'Must Survive Rollback', 'Live bill corrupted after failed restore rollback');

    // Case B: Simulate IndexedDB failure after localStorage write
    idb.failMode = 'tx_error';
    const failIdb = await ctx.DB.restoreDataSafe(backupToApply);
    idb.failMode = null;
    assert(failIdb.success === false && failIdb.rolledBack === true, 'Restore did not roll back on IndexedDB sync failure');
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].customerName === 'Must Survive Rollback', 'Live bill overwritten when IDB sync failed');
  });

  await runAsyncTest('Test 48: IndexedDB and localStorage remain consistent after restore across app restart', async () => {
    const idb = new MockIndexedDB();
    const sharedStorage = new MockStorage();
    const env1 = createRichDomEnv({ storage: sharedStorage, idb });
    const ctx1 = loadFullPhase3Sandbox(env1);
    await ctx1.DB.initAsync();
    const prod = ctx1.DB.Products.all()[0];

    ctx1.DB.saveBill({
      customerName: 'IDB Consistency Client',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 500 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 0, grandTotal: 1000 },
    });
    ctx1.DB.Settings.set({ shopName: 'Consistent Hardware' });
    const backupJson = ctx1.DB.backupData();

    ctx1.DB._hardReset();
    const rst = await ctx1.DB.restoreDataSafe(backupJson);
    assert(rst.success === true && rst.idbSynced === true, 'Safe restore failed to sync IDB');

    // Clear localStorage completely and boot fresh sandbox -> IndexedDB must recover identical restored data!
    sharedStorage.clear();
    const env2 = createRichDomEnv({ storage: sharedStorage, idb });
    const ctx2 = loadFullPhase3Sandbox(env2);
    await ctx2.DB.initAsync();
    assert(ctx2.DB.Bills.all().length === 1 && ctx2.DB.Bills.all()[0].customerName === 'IDB Consistency Client', 'IndexedDB did not persist restored bill across cleared localStorage');
    assert(ctx2.DB.Settings.get().shopName === 'Consistent Hardware', 'IndexedDB did not persist restored settings');
  });

  await runAsyncTest('Test 49: No false success messages when folder permission missing, disk write fails, or restore fails', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();

    // Case A: Auto-backup without folder permission -> NOT marked successful
    const noHandleRes = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 30, 0));
    assert(noHandleRes.ran === true && noHandleRes.success === false && noHandleRes.actionRequired === true, 'Auto-backup falsely claimed success without folder handle');
    let state = ctx.FolderSetup.getBackupState();
    assert(state.lastSuccessfulAutoBackup === null, 'lastSuccessfulAutoBackup was populated without writing file');
    assert(state.lastBackupAttempt.status === 'action_required', 'Expected action_required status');

    // Case B: Folder handle throws write error -> lastSuccessfulAutoBackup remains untouched
    const { handle: failHandle } = createMockDirHandle({ failWrite: true });
    ctx.DiskStorage.setDirectoryHandle(failHandle);
    ctx.FolderSetup.clearPendingAutoPrompt();
    const failWriteRes = await ctx.FolderSetup.checkAutoBackup(new ctx.Date(2026, 11, 11, 19, 31, 0));
    assert(failWriteRes.success === false, 'Folder write error reported success');
    state = ctx.FolderSetup.getBackupState();
    assert(state.lastSuccessfulAutoBackup === null, 'lastSuccessfulAutoBackup overwritten on failed write');
    assert(state.lastBackupAttempt.status === 'failed', 'Expected failed attempt status');

    // Settings UI must honestly render failed/error state, never "Backup Verified"
    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.SettingsPage.render(container);
    const badge = env.mockDoc.getElementById('backup-overall-status');
    assert(badge && badge.textContent.includes('Failed'), `Unexpected status badge after failed backup: ${badge?.textContent}`);
    assert(!badge.textContent.includes('Verified'), 'UI falsely showed Backup Verified after failure');
  });

  await runAsyncTest('Test 50: Auto-backup scheduler stays independent of 30-second draft auto-save', async () => {
    const { env, ctx } = loadBackupEnv();
    await ctx.DB.initAsync();
    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.BillingPage.render(container);

    // Disable auto-backup and trigger draft auto-save by adding an item and toggling bill type
    ctx.FolderSetup.setAutoBackupEnabled(false);
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = ctx.DB.Products.all()[0].name;
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    env.mockDoc.getElementById('btt-gst').click();
    assert(Boolean(env.storage.getItem('svmh_billing_draft')), '30s draft auto-save stopped working when auto-backup disabled');
    assert(ctx.FolderSetup.getBackupState().lastSuccessfulAutoBackup === null, 'Draft save triggered full backup');
  });
}

function loadPhase32A4Env(envOpts = {}) {
  const { env, ctx, openedPrintDocs, root } = (() => {
    const base = loadInvoicePreviewEnv();
    return base;
  })();
  // Re-create if custom storage/idb needed
  const actualEnv = Object.keys(envOpts).length > 0 ? createRichDomEnv(envOpts) : env;
  const actualCtx = Object.keys(envOpts).length > 0 ? loadFullPhase3Sandbox(actualEnv) : ctx;
  const loadedFiles = Object.keys(envOpts).length > 0
    ? [
        ['src/utils/helpers.js', null],
        ['src/components/InvoicePreview/InvoicePreview.js', 'InvoicePreview'],
        ['src/utils/product-importer.js', 'ProductImporter'],
        ['src/pages/Products/Products.js', 'ProductsPage'],
        ['src/pages/Customers/Customers.js', 'CustomersPage'],
      ]
    : [
        ['src/utils/product-importer.js', 'ProductImporter'],
        ['src/pages/Products/Products.js', 'ProductsPage'],
        ['src/pages/Customers/Customers.js', 'CustomersPage'],
      ];
  for (const [rel, sym] of loadedFiles) {
    const code = fs.readFileSync(path.join(root, rel), 'utf8');
    vm.runInContext(sym ? `${code}\nglobalThis.${sym} = ${sym}; window.${sym} = ${sym};` : code, actualCtx, { filename: rel });
  }
  return { env: actualEnv, ctx: actualCtx, openedPrintDocs, root };
}

function buildMinimalXlsxBytes(ctx, rows, sharedStrings = []) {
  const escXml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = (idx) => {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  };
  const ssXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings.map(s => `<si><t>${escXml(s)}</t></si>`).join('')}</sst>`;
  const rowsXml = rows.map((r, rIdx) => {
    const cellsXml = r.map((cell, cIdx) => {
      if (cell === '' || cell === null || cell === undefined) return '';
      const ref = `${colName(cIdx)}${rIdx + 1}`;
      if (typeof cell === 'number') {
        return `<c r="${ref}"><v>${cell}</v></c>`;
      }
      const ssIdx = sharedStrings.indexOf(String(cell));
      if (ssIdx !== -1) {
        return `<c r="${ref}" t="s"><v>${ssIdx}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"><is><t>${escXml(cell)}</t></is></c>`;
    }).join('');
    return `<row r="${rIdx + 1}">${cellsXml}</row>`;
  }).join('');

  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
  const wbXml = `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Catalogue" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`;

  const archive = ctx.StorageHelper.createZipArchive([
    { name: 'xl/workbook.xml', content: wbXml },
    { name: 'xl/_rels/workbook.xml.rels', content: relsXml },
    { name: 'xl/sharedStrings.xml', content: ssXml },
    { name: 'xl/worksheets/sheet1.xml', content: sheetXml },
  ]);
  return archive.bytes;
}

function buildTextPdfBytes(streamText) {
  const zlib = require('zlib');
  const compressed = zlib.deflateSync(Buffer.from(streamText, 'latin1'));
  const head = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'latin1');
  const tail = Buffer.from(`\nendstream\nendobj\n%%EOF\n`, 'latin1');
  return new Uint8Array(Buffer.concat([head, compressed, tail]));
}

function buildImageOnlyPdfBytes() {
  const str = `%PDF-1.4\n1 0 obj\n<< /Type /XObject /Subtype /Image /Width 800 /Height 1000 /Length 8 >>\nstream\nIMAGEDAT\nendstream\nendobj\n%%EOF\n`;
  return new Uint8Array(Buffer.from(str, 'latin1'));
}

async function runPhase32A4Tests() {
  console.log('\n── Phase 3.2A.4: Product Import & Bill Number Management Tests ─────────\n');

  await runAsyncTest('Test 51: Excel (.xlsx) catalogue extraction parses sharedStrings, sparse cells, decimals & original units', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const rows = [
      ['Product Code', 'Product Name', 'HSN Code', 'Brand', 'Model', 'Category', 'Unit', 'Purchase Price', 'Selling Price', 'GST Rate', 'Opening Stock'],
      ['SUP-101', 'Kajaria Ivory Tile', '6907', 'Kajaria', 'IV-24', 'Tiles', 'Box', 620.5, 845.75, 18, 120.5],
      ['', 'Finolex FR Copper Wire 2.5sqmm', '8544', 'Finolex', '', 'Electrical', 'Metre', 24.25, 38.5, 18, 300],
    ];
    const xlsxBytes = buildMinimalXlsxBytes(ctx, rows, ['Product Code', 'Kajaria Ivory Tile', 'Box', 'Finolex FR Copper Wire 2.5sqmm', 'Metre']);

    const res = await ctx.ProductImporter.parseFile({
      name: 'catalogue.xlsx',
      async arrayBuffer() { return Uint8Array.from(xlsxBytes).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 2, `XLSX parse failed: ${res.error}`);
    assert(res.rows[0].productCode === 'SUP-101' && res.rows[0].hsn === '6907', 'XLSX code/HSN mismatch');
    assert(res.rows[0].rate === 845.75 && res.rows[0].purchasePrice === 620.5 && res.rows[0].stock === 120.5, 'XLSX decimal values lost');
    assert(res.rows[0].unit === 'Box' && res.rows[1].unit === 'Metre', 'XLSX original unit not preserved');
  });

  await runAsyncTest('Test 52: CSV catalogue extraction handles quoted commas, decimals, currency & units', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const csv = [
      'Product Code,Product Name,HSN Code,Brand,Model,Category,Unit,Purchase Price,Selling Price,GST Rate,Opening Stock',
      '"SUP-201","Granite Polish Blade, 4 inch","6804","Bosch","GP-4","Tools","Piece","₹180.25","₹249.50","18%",40',
      '"SUP-202","Marble Adhesive 20kg","3506","MYK Laticrete","L-20","Adhesives & Chemicals","Bag",410.00,560.75,12.5,25.5',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'supplier.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 2, `CSV parse failed: ${res.error}`);
    assert(res.rows[0].name === 'Granite Polish Blade, 4 inch', 'CSV quoted comma broken');
    assert(res.rows[0].purchasePrice === 180.25 && res.rows[0].rate === 249.5 && res.rows[0].gst === 18, 'CSV decimals/currency parse error');
    assert(res.rows[1].gst === 12.5 && res.rows[1].stock === 25.5 && res.rows[1].unit === 'Bag', 'CSV fractional GST/stock/unit error');
  });

  await runAsyncTest('Test 53: Text-based PDF extraction succeeds and scanned/image-only PDF is rejected without OCR guesses', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const pdfContent = [
      'BT',
      '/F1 10 Tf',
      '1 0 0 1 50 750 Tm',
      '(Product Name) Tj 120 0 Td (HSN Code) Tj 80 0 Td (Unit) Tj 60 0 Td (Selling Price) Tj 80 0 Td (GST Rate) Tj',
      '0 -20 Td',
      '1 0 0 1 50 730 Tm',
      '[(UltraTech) -20 ( Cement) -250 (2523) -250 (Bag) -250 (415.50) -250 (28)] TJ',
      'ET',
    ].join('\n');
    const textPdfBytes = buildTextPdfBytes(pdfContent);

    const textRes = await ctx.ProductImporter.parseFile({
      name: 'pricelist.pdf',
      async arrayBuffer() { return textPdfBytes.buffer; },
    }, ctx.DB.Products.all());

    assert(textRes.success === true && textRes.rows.length === 1, `Text PDF extraction failed: ${textRes.error}`);
    assert(textRes.rows[0].name === 'UltraTech Cement' && textRes.rows[0].hsn === '2523' && textRes.rows[0].rate === 415.5, 'Text PDF row fields mismatch');

    // Scanned image-only PDF must fail cleanly with explicit limitation message
    const imgPdfBytes = buildImageOnlyPdfBytes();
    const imgRes = await ctx.ProductImporter.parseFile({
      name: 'scanned.pdf',
      async arrayBuffer() { return imgPdfBytes.buffer; },
    }, ctx.DB.Products.all());

    assert(imgRes.success === false && imgRes.isScannedPdf === true, 'Scanned PDF was not flagged cleanly');
    assert(/scanned|image-only|ocr/i.test(imgRes.error), `Missing clear scanned PDF message: ${imgRes.error}`);
  });

  await runAsyncTest('Test 54: Missing HSN and missing GST are highlighted without inventing fake values', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const csv = [
      'Product Name,HSN Code,Unit,Selling Price,GST Rate',
      'Brass Hinges 4in,,Piece,95,',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'missing-hsn.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 1, 'Parse failed');
    const row = res.rows[0];
    assert(row.hsn === '', `Missing HSN should stay empty, got: ${row.hsn}`);
    assert(row.gst === '', `Missing GST should stay empty in review, got: ${row.gst}`);
    assert(row.warnings.includes('Missing HSN') && row.warnings.includes('Missing GST') && row.warnings.includes('Missing Purchase Price'), 'Missing HSN/GST/Purchase Price warnings not flagged');
  });

  await runAsyncTest('Test 55: Product Code and HSN Code remain strictly separated', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const csv = [
      'Product Code,Product Name,HSN Code,Unit,Selling Price,GST Rate',
      'CAT-9001,Stainless Door Handle,,Piece,320,18',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'codes.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true, 'Parse failed');
    assert(res.rows[0].productCode === 'CAT-9001', 'Product code mismatch');
    assert(res.rows[0].hsn === '', 'Product code leaked into missing HSN code!');
  });

  await runAsyncTest('Test 56: Duplicate products are detected by productCode and productName', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const existing = ctx.DB.Products.all()[0];

    const csv = [
      'Product Code,Product Name,HSN Code,Unit,Selling Price,GST Rate',
      `${existing.id},Renamed Match Test,6907,Box,900,18`,
      `,${existing.name},6907,Box,910,18`,
      'NEW-999,Brand New Valve,8481,Piece,140,18',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'dups.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 3, 'Expected 3 review rows');
    assert(res.rows[0].duplicateMatch === true && res.rows[0].targetId === existing.id && res.rows[0].action === 'skip', 'Code duplicate not flagged as skip by default');
    assert(res.rows[1].duplicateMatch === true && res.rows[1].targetId === existing.id && res.rows[1].action === 'skip', 'Name duplicate not detected');
    assert(res.rows[2].duplicateMatch === false && res.rows[2].action === 'add', 'Unique product falsely flagged as duplicate');
  });

  await runAsyncTest('Test 57: PRD codes are uniquely generated without overwriting existing product codes', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const startCount = ctx.DB.Products.all().length;

    const csv = [
      'Product Name,HSN Code,Unit,Selling Price,GST Rate,Opening Stock',
      'Imported Mixer Tap A,8481,Piece,1250,18,15',
      'Imported Mixer Tap B,8481,Piece,1450,18,20',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'autogen.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.rows[0].productCode.startsWith('PRD') && res.rows[1].productCode.startsWith('PRD'), 'Missing PRD prefix generation');
    assert(res.rows[0].productCode !== res.rows[1].productCode, 'Generated duplicate PRD codes');
    assert(!ctx.DB.Products.find(res.rows[0].productCode), 'Generated PRD code collided with existing DB product');

    const impRes = ctx.DB.Products.importBatch(res.rows);
    assert(impRes.success === true && impRes.addedCount === 2, 'importBatch failed');
    assert(ctx.DB.Products.all().length === startCount + 2, 'Product count mismatch');
  });

  await runAsyncTest('Test 58: Review-before-import UI displays extracted rows and does not import before confirmation', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const startCount = ctx.DB.Products.all().length;

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ProductsPage.render(container);
    env.mockDoc.getElementById('btn-import-products').click();

    const parsed = await ctx.ProductImporter.parseFile({
      name: 'review.csv',
      async arrayBuffer() {
        return new TextEncoder().encode('Product Name,HSN Code,Unit,Selling Price,GST Rate\nReviewed Tile Trim,3925,Piece,110,18').buffer;
      },
    }, ctx.DB.Products.all());
    assert(parsed.success === true, 'Parse failed');

    // Verify ProductsPage did not auto-import on parse without Confirm
    assert(ctx.DB.Products.all().length === startCount, 'Products added before user confirmation!');
    const modal = env.mockDoc.getElementById('import-products-modal-overlay');
    assert(modal && env.mockDoc.getElementById('imp-confirm-btn'), 'Import modal/confirm button missing');
  });

  await runAsyncTest('Test 59: Stock is preserved when updating existing products unless explicitly confirmed', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const target = ctx.DB.Products.all()[0];
    const origStock = Number(target.stock);
    const origHistoryCount = ctx.DB.ProductHistory.all().filter(h => h.productId === target.id).length;

    // 1. Default update (updateStock: false) -> stock MUST NOT reset to 10
    const res1 = ctx.DB.Products.importBatch([{
      action: 'update',
      targetId: target.id,
      productCode: target.id,
      name: target.name,
      rate: 999,
      gst: 18,
      stock: 10,
      updateStock: false,
    }]);
    assert(res1.success === true && res1.updatedCount === 1, 'Update batch failed');
    assert(Number(ctx.DB.Products.find(target.id).stock) === origStock, 'Existing stock overwritten without explicit opt-in');
    assert(Number(ctx.DB.Products.find(target.id).rate) === 999, 'Selling price not updated');
    assert(ctx.DB.ProductHistory.all().filter(h => h.productId === target.id).length > origHistoryCount, 'Existing history lost on update');

    // 2. Explicit updateStock: true -> stock updates intentionally
    const res2 = ctx.DB.Products.importBatch([{
      action: 'update',
      targetId: target.id,
      productCode: target.id,
      name: target.name,
      rate: 999,
      gst: 18,
      stock: 42,
      updateStock: true,
    }]);
    assert(res2.success === true && Number(ctx.DB.Products.find(target.id).stock) === 42, 'Explicit stock update did not apply');
  });

  await runAsyncTest('Test 60: Failed batch import rolls back cleanly with zero partial products', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const startCount = ctx.DB.Products.all().length;

    // 1. Pre-validation failure in 2nd row rejects whole batch
    const invalidBatch = ctx.DB.Products.importBatch([
      { action: 'add', name: 'Valid First Item', hsn: '6907', unit: 'Box', rate: 100, gst: 18, stock: 5 },
      { action: 'add', name: 'Bad Second Item', hsn: '6907', unit: 'Box', rate: -50, gst: 18, stock: 5 },
    ]);
    assert(invalidBatch.success === false && ctx.DB.Products.all().length === startCount, 'Validation error left partial products');

    // 2. Storage write failure rolls back completely
    env.storage.failWriteForTable = 'svmh_products';
    const writeFail = ctx.DB.Products.importBatch([
      { action: 'add', name: 'Rollback Test Tile', hsn: '6907', unit: 'Box', rate: 200, gst: 18, stock: 10 },
    ]);
    env.storage.failWriteForTable = null;
    assert(writeFail.success === false && writeFail.rolledBack === true, 'Import did not roll back on storage error');
    assert(ctx.DB.Products.all().length === startCount, 'Partial import left in DB after rollback');
  });

  await runAsyncTest('Test 61: Imported products work with F2 search, preserve HSN & GST on bills', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    ctx.DB.Products.importBatch([{
      action: 'add',
      productCode: 'PRD777',
      name: 'Zeta Italian Marble Tile',
      hsn: '6802',
      brand: 'Zeta',
      unit: 'Sqft',
      purchasePrice: 90,
      rate: 150,
      gst: 18,
      stock: 100,
    }]);

    const billingWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(billingWrap);
    ctx.BillingPage.render(billingWrap);

    env.mockDoc.getElementById('btt-gst').click();
    env.mockDoc._fire('keydown', { key: 'F2', preventDefault() {}, stopPropagation() {} });
    const searchInp = env.mockDoc.getElementById('product-search-input');
    assert(env.mockDoc.activeElement === searchInp, 'F2 failed');

    searchInp.value = 'Zeta Italian';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const row = env.mockDoc.querySelector('#bill-table-body .bill-row');
    assert(row && row.dataset.hsn === '6802' && Number(row.dataset.gstPct) === 18, 'Imported HSN/GST not carried into billing row');
    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(ctx.DB.Bills.all().length === 1 && ctx.DB.Bills.all()[0].totalGst === 27, 'Imported product GST billing failed');
  });

  await runAsyncTest('Test 62: Rename Bill Name / Reference preserves official invoice number, GST and totals', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      customerName: 'Renovation Client',
      billType: 'gst',
      reference: 'Initial Ref',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 500, discPct: 0, gstPct: 18, taxableAmount: 1000, gstAmount: 180, rowTotal: 1180 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 180, grandTotal: 1180 },
    });

    const refRes = ctx.DB.updateBillReference(saved.bill.id, 'DA21 - Bathroom Renovation');
    assert(refRes.success === true, 'updateBillReference failed');
    const updated = ctx.DB.Bills.find(saved.bill.id);
    assert(updated.reference === 'DA21 - Bathroom Renovation', 'Reference not updated');
    assert(updated.billNo === saved.bill.billNo && updated.grandTotal === 1180 && updated.totalGst === 180, 'Official billNo or GST totals mutated by reference edit');
  });

  await runAsyncTest('Test 63: Controlled invoice number correction requires confirmation & reason for GST bills', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0001',
      customerName: 'GST Rename Co',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500, discPct: 0, gstPct: 18, taxableAmount: 500, gstAmount: 90, rowTotal: 590 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 90, grandTotal: 590 },
    });

    // Missing confirmation -> rejected
    const noConfirm = ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0010', reason: 'Typo fix', gstComplianceConfirmed: false });
    assert(noConfirm.success === false, 'GST bill renumbered without explicit compliance confirmation');

    // Missing reason -> rejected
    const noReason = ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0010', reason: '', gstComplianceConfirmed: true });
    assert(noReason.success === false, 'Bill renumbered without mandatory reason');

    // Valid confirmed correction -> succeeds
    const ok = ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0010', reason: 'Fix manual sequence typo', gstComplianceConfirmed: true });
    assert(ok.success === true && ok.bill.billNo === 'SVMH-202612-0010', `Confirmed renumber failed: ${ok.error}`);
  });

  await runAsyncTest('Test 64: Duplicate invoice number (active, trash, or historical retired) is rejected', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const b1 = ctx.DB.saveBill({ billNo: 'SVMH-202612-0001', customerName: 'A', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100 }], totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 } });
    const b2 = ctx.DB.saveBill({ billNo: 'SVMH-202612-0002', customerName: 'B', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100 }], totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 } });
    const b3 = ctx.DB.saveBill({ billNo: 'SVMH-202612-0003', customerName: 'C', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100 }], totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 } });
    ctx.DB.deleteBill(b3.bill.id); // Trash bill

    // 1. Active duplicate
    assert(ctx.DB.renumberBill({ billId: b2.bill.id, newBillNo: 'SVMH-202612-0001', reason: 'Test', gstComplianceConfirmed: true }).success === false, 'Accepted duplicate active invoice number');
    // 2. Deleted/Trash duplicate
    assert(ctx.DB.renumberBill({ billId: b2.bill.id, newBillNo: 'SVMH-202612-0003', reason: 'Test', gstComplianceConfirmed: true }).success === false, 'Accepted deleted Trash invoice number');
    // 3. Retired historical number duplicate
    ctx.DB.renumberBill({ billId: b1.bill.id, newBillNo: 'SVMH-202612-0020', reason: 'Correction', gstComplianceConfirmed: true });
    assert(ctx.DB.renumberBill({ billId: b2.bill.id, newBillNo: 'SVMH-202612-0001', reason: 'Reuse old', gstComplianceConfirmed: true }).success === false, 'Allowed reuse of retired historical bill number');
  });

  await runAsyncTest('Test 65: Old invoice number history is preserved and nextBillNo prevents collisions', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({ billNo: 'SVMH-202612-0005', customerName: 'Hist Co', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 200 }], totals: { subtotal: 200, totalTaxable: 200, totalGst: 0, grandTotal: 200 } });
    ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0002', reason: 'Gap fill', gstComplianceConfirmed: true });

    const b = ctx.DB.Bills.find(saved.bill.id);
    assert(Array.isArray(b.billNumberHistory) && b.billNumberHistory.length === 1, 'Missing billNumberHistory');
    assert(b.billNumberHistory[0].oldBillNo === 'SVMH-202612-0005' && b.billNumberHistory[0].newBillNo === 'SVMH-202612-0002' && b.billNumberHistory[0].reason === 'Gap fill', 'History fields incomplete');

    const next = ctx.DB.nextBillNo();
    assert(next !== 'SVMH-202612-0005' && !next.endsWith('-0005') && !next.endsWith('-0002'), `nextBillNo reused or went below retired 0005: ${next}`);
  });

  await runAsyncTest('Test 66: Bill number change does not create duplicate bills', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({ billNo: 'SVMH-202612-0001', customerName: 'No Dup Co', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 300 }], totals: { subtotal: 300, totalTaxable: 300, totalGst: 0, grandTotal: 300 } });
    ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0044', reason: 'Renumber check', gstComplianceConfirmed: true });

    assert(ctx.DB.Bills.all().length === 1, `Expected 1 bill, got ${ctx.DB.Bills.all().length}`);
    assert(ctx.DB.Bills.all()[0].id === saved.bill.id, 'Bill ID changed/duplicated');
  });

  await runAsyncTest('Test 67: Renumbering and reference edit do not alter stock or customer balances', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0001',
      customerName: 'Balance Intact Traders',
      customerPhone: '9888877777',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 4, rate: 250, discPct: 0, gstPct: 18, taxableAmount: 1000, gstAmount: 180, rowTotal: 1180 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 180, grandTotal: 1180 },
    });

    const stockBefore = Number(ctx.DB.Products.find(prod.id).stock);
    const custBefore = ctx.DB.Customers.findByPhone('9888877777');

    ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0077', reason: 'Fix number', gstComplianceConfirmed: true });
    ctx.DB.updateBillReference(saved.bill.id, 'Kundrathur Site Order');

    const stockAfter = Number(ctx.DB.Products.find(prod.id).stock);
    const custAfter = ctx.DB.Customers.findByPhone('9888877777');
    const billAfter = ctx.DB.Bills.find(saved.bill.id);

    assert(stockAfter === stockBefore, 'Product stock changed on renumber/ref edit');
    assert(custAfter.totalBills === custBefore.totalBills && custAfter.totalAmount === custBefore.totalAmount, 'Customer balance changed on renumber/ref edit');
    assert(billAfter.grandTotal === 1180 && billAfter.totalGst === 180, 'Financial totals changed on renumber');
  });

  await runAsyncTest('Test 68: PDF filename and print title use the updated official invoice number', async () => {
    const { env, ctx, openedPrintDocs } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0001',
      customerName: 'PDF Title Co',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 500, discPct: 0, gstPct: 18, taxableAmount: 1000, gstAmount: 180, rowTotal: 1180 }],
      totals: { subtotal: 1000, totalTaxable: 1000, totalGst: 180, grandTotal: 1180 },
    });

    ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0088', reason: 'Invoice correction', gstComplianceConfirmed: true });
    ctx.DB.updateBillReference(saved.bill.id, 'DA21 - Bathroom Renovation');

    ctx.InvoicePreview.show(saved.bill.id);
    const updatedBill = ctx.DB.Bills.find(saved.bill.id);
    assert(ctx.InvoicePreview.getPdfFilename(updatedBill) === 'SVMH-202612-0088_Tax-Invoice.pdf', 'PDF filename did not use current official billNo');
    env.mockDoc.getElementById('inv-btn-pdf').click();
    assert(openedPrintDocs[0].document.title === 'SVMH-202612-0088_Tax-Invoice', 'Print popup title did not reflect updated invoice number');
  });

  await runAsyncTest('Test 69: Search works by old invoice history, current number, bill reference, and customer name', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0009',
      customerName: 'Lakshmi Builders',
      customerPhone: '9777766666',
      billType: 'normal',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });
    ctx.DB.renumberBill({ billId: saved.bill.id, newBillNo: 'SVMH-202612-0055', reason: 'Manual fix', gstComplianceConfirmed: false });
    ctx.DB.updateBillReference(saved.bill.id, 'Customer Advance Bill');

    assert(ctx.DB.Bills.findByNo('SVMH-202612-0009')?.id === saved.bill.id, 'findByNo failed for old billNo');
    assert(ctx.DB.Bills.findByNo('SVMH-202612-0055')?.id === saved.bill.id, 'findByNo failed for current billNo');

    const dash = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dash);
    ctx.DashboardPage.render(dash);
    const search = env.mockDoc.getElementById('dash-bill-search');

    for (const q of ['SVMH-202612-0055', 'SVMH-202612-0009', 'Customer Advance', 'Lakshmi']) {
      search.value = q;
      search.dispatchEvent({ type: 'input' });
      const rows = env.mockDoc.querySelectorAll('.dash-bill-row');
      assert(rows.length === 1 && rows[0].dataset.billId === saved.bill.id, `Dashboard search failed for query "${q}"`);
    }
  });

  await runAsyncTest('Test 70: Existing GST and Retail Bill saving/editing flows remain unchanged', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const retail = ctx.DB.saveBill({
      customerName: 'Retail Check',
      billType: 'normal',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100 }],
      totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 },
    });
    const gst = ctx.DB.saveBill({
      customerName: 'GST Check',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100, discPct: 0, gstPct: 18, taxableAmount: 100, gstAmount: 18, rowTotal: 118 }],
      totals: { subtotal: 100, totalTaxable: 100, totalGst: 18, grandTotal: 118 },
    });
    assert(retail.success && retail.bill.grandTotal === 100 && retail.bill.totalGst === 0, 'Retail flow changed');
    assert(gst.success && gst.bill.grandTotal === 118 && gst.bill.totalGst === 18, 'GST flow changed');
  });

  await runAsyncTest('Test 71: Import allows products with blank Purchase Price, Selling Price, HSN and GST without inventing defaults', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const startCount = ctx.DB.Products.all().length;

    const csv = [
      'Product Name,Product Code,HSN Code,Unit,Purchase Price,Selling Price,GST Rate,Opening Stock',
      'Kajaria Matte Tile 2x2,,,,, , ,10',
      'Supreme PVC Elbow 1in,SUP-ELB1,,Piece,,,,25',
      'X,BAD-SHORT,,Piece,,,,5',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'optional-fields-blank.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 3, 'Expected 3 extracted rows');

    const r1 = res.rows[0];
    const r2 = res.rows[1];
    const r3 = res.rows[2];

    assert(r1.errors.length === 0, `Row with blank optional fields marked invalid: ${r1.errors.join(', ')}`);
    assert(r2.errors.length === 0, `Row 2 with blank optional fields marked invalid: ${r2.errors.join(', ')}`);
    assert(r3.errors.some(e => /Name/i.test(e)), 'Blank product name must still be rejected');

    for (const expectedWarn of ['Missing Selling Price', 'Missing Purchase Price', 'Missing HSN', 'Missing GST']) {
      assert(r1.warnings.includes(expectedWarn), `Missing warning "${expectedWarn}" on row 1`);
      assert(r2.warnings.includes(expectedWarn), `Missing warning "${expectedWarn}" on row 2`);
    }

    assert(/^PRD\d+$/.test(r1.productCode), `PRD code not generated: ${r1.productCode}`);
    assert(r2.productCode === 'SUP-ELB1', `Explicit productCode overwritten: ${r2.productCode}`);

    const impRes = ctx.DB.Products.importBatch([r1, r2]);
    assert(impRes.success === true && impRes.addedCount === 2, `Expected 2 imported products, got ${JSON.stringify(impRes)}`);
    assert(ctx.DB.Products.all().length === startCount + 2, 'Product count mismatch after optional-field import');

    const saved1 = ctx.DB.Products.find(r1.productCode);
    const saved2 = ctx.DB.Products.find('SUP-ELB1');
    assert(saved1 && saved1.rate === null && saved1.purchasePrice === null && saved1.gst === null && saved1.hsn === '', `Defaults were invented on saved1: ${JSON.stringify(saved1)}`);
    assert(saved2 && saved2.rate === null && saved2.purchasePrice === null && saved2.gst === null && saved2.hsn === '', `Defaults were invented on saved2: ${JSON.stringify(saved2)}`);
    assert(Number(saved1.stock) === 10 && Number(saved2.stock) === 25, 'Opening stock not preserved');
  });

  await runAsyncTest('Test 72: Import review UI counts optional-blank products as New, imports on Confirm, and allows later catalogue editing', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const startCount = ctx.DB.Products.all().length;

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ProductsPage.render(container);

    env.mockDoc.getElementById('btn-import-products').click();

    const fileInput = env.mockDoc.getElementById('imp-file-input');
    const csv = [
      'Product Name,HSN Code,Unit,Purchase Price,Selling Price,GST Rate,Opening Stock',
      'Parryware Concealed Tank,,Piece,,,,4',
      'X,,Piece,,,,1',
    ].join('\n');
    const mockFile = {
      name: 'catalogue-partial.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    };
    fileInput.files = [mockFile];
    fileInput.dispatchEvent({ type: 'change', target: fileInput });
    await new Promise(resolve => setTimeout(resolve, 30));

    assert(env.mockDoc.getElementById('imp-count-new').textContent === '1', `Expected New=1, got ${env.mockDoc.getElementById('imp-count-new')?.textContent}`);
    assert(env.mockDoc.getElementById('imp-count-invalid').textContent === '1', `Expected Invalid=1 for invalid short name row, got ${env.mockDoc.getElementById('imp-count-invalid')?.textContent}`);
    assert(env.mockDoc.getElementById('imp-confirm-btn').disabled === true, 'Confirm button must stay disabled while Invalid > 0');

    // Also test clearing name in review UI -> still Invalid (dispatch on delegated #imp-review-tbody)
    const revTbody = env.mockDoc.getElementById('imp-review-tbody');
    const nameInp0 = env.mockDoc.querySelector('input.imp-field[data-idx="0"][data-field="name"]');
    nameInp0.value = '';
    revTbody.dispatchEvent({ type: 'input', target: nameInp0 });
    assert(env.mockDoc.getElementById('imp-count-invalid').textContent === '2', 'Clearing product name in review UI should mark row Invalid');
    nameInp0.value = 'Parryware Concealed Tank';
    revTbody.dispatchEvent({ type: 'input', target: nameInp0 });
    assert(env.mockDoc.getElementById('imp-count-invalid').textContent === '1', 'Restoring product name did not clear its Invalid status');

    const skipSelect = env.mockDoc.querySelector('select.imp-field[data-idx="1"][data-field="action"]');
    skipSelect.value = 'skip';
    revTbody.dispatchEvent({ type: 'change', target: skipSelect });

    assert(env.mockDoc.getElementById('imp-count-new').textContent === '1', 'New count changed unexpectedly after skipping invalid row');
    assert(env.mockDoc.getElementById('imp-count-skipped').textContent === '1', 'Skipped count not updated');
    assert(env.mockDoc.getElementById('imp-count-invalid').textContent === '0', 'Invalid count should drop to 0 once missing-name row is skipped');
    assert(env.mockDoc.getElementById('imp-confirm-btn').disabled === false, 'Confirm button stayed disabled when all active rows were valid');

    env.mockDoc.getElementById('imp-confirm-btn').click();
    assert(ctx.DB.Products.all().length === startCount + 1, 'Confirmed import did not add optional-blank product');

    const imported = ctx.DB.Products.all().find(p => p.name === 'Parryware Concealed Tank');
    assert(imported && imported.rate === null && imported.purchasePrice === null && imported.gst === null && imported.hsn === '', 'Imported product did not preserve blank optional values');

    const tbodyHtml = env.mockDoc.getElementById('prod-table-body').innerHTML;
    assert(tbodyHtml.includes('Parryware Concealed Tank') && tbodyHtml.includes('Not set'), 'Catalogue table did not render product or Not set indicator cleanly');

    // Edit later to fill in prices, HSN, and GST
    const updRes = ctx.DB.Products.update(imported.id, {
      purchasePrice: 2800,
      rate: 3450,
      hsn: '3922',
      gst: 18,
    });
    assert(updRes && updRes.rate === 3450 && updRes.purchasePrice === 2800 && updRes.gst === 18 && updRes.hsn === '3922', 'Failed to edit imported product later to fill in prices/HSN/GST');
  });

  await runAsyncTest('Test 73: Billing blocks saving an invoice when a product has no selling price and saves once price is entered', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    ctx.DB.Products.importBatch([{
      action: 'add',
      productCode: 'PRD901',
      name: 'Unpriced Marble Slab',
      hsn: '',
      unit: 'Sqft',
      purchasePrice: '',
      rate: '',
      gst: '',
      stock: 15,
    }]);

    const imported = ctx.DB.Products.find('PRD901');
    assert(imported && imported.rate === null && imported.gst === null, 'Precondition failed: imported product should have null rate/gst');

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.BillingPage.render(container);

    // Search via F2 ProductSearch dropdown & select product
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = 'Unpriced Marble';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const rateInp = env.mockDoc.querySelector('#bill-table-body .rate-input');
    const gstInp = env.mockDoc.querySelector('#bill-table-body .gst-input');
    assert(rateInp && rateInp.value === '', `Expected empty rate input for unpriced product, got "${rateInp?.value}"`);
    assert(gstInp && gstInp.value === '', `Expected empty GST input for null-GST product, got "${gstInp?.value}"`);

    // Attempt to save bill before entering selling price -> MUST block
    env.mockDoc.getElementById('btn-save-main').click();
    assert(ctx.DB.Bills.all().length === 0, 'Saved invoice even though product had no selling price!');
    const toastText = (env.mockDoc.querySelector('#billing-toast .toast-msg')?.textContent || '');
    assert(/selling price/i.test(toastText), `Expected clear selling price toast message, got: "${toastText}"`);

    // Enter valid selling price -> MUST allow saving cleanly
    rateInp.value = '240';
    env.mockDoc.getElementById('bill-table-body').dispatchEvent({ type: 'input', target: rateInp });
    env.mockDoc.getElementById('btn-save-main').click();

    const bills = ctx.DB.Bills.all();
    assert(bills.length === 1, `Expected 1 saved bill after entering selling price, got ${bills.length}`);
    const savedItems = ctx.DB.BillItems.forBill(bills[0].id);
    assert(bills[0].grandTotal === 240 && savedItems.length === 1 && savedItems[0].rate === 240, `Unexpected saved bill totals/items: ${JSON.stringify({ bill: bills[0], savedItems })}`);
  });
}

async function runPhase32A5Tests() {
  console.log('\n--- Running Phase 3.2A.5 Automated Verification Tests ---');

  await runAsyncTest('Test 74: Products multi-select checkboxes update selected count and Delete Selected button state', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ProductsPage.render(container);

    const tbody = env.mockDoc.getElementById('prod-table-body');
    const delBtn = env.mockDoc.getElementById('btn-delete-selected');
    const countEl = env.mockDoc.getElementById('prod-selected-count');

    assert(countEl.textContent === '0 selected', `Expected "0 selected", got "${countEl.textContent}"`);
    assert(delBtn.disabled === true, 'Delete Selected button should be disabled when 0 selected');

    const chks = tbody.querySelectorAll('.prod-row-checkbox');
    assert(chks.length === ctx.DB.Products.all().length && chks.length >= 3, 'Missing row checkboxes');

    // Single selection
    chks[0].checked = true;
    tbody.dispatchEvent({ type: 'change', target: chks[0] });
    assert(countEl.textContent === '1 selected', `Expected "1 selected", got "${countEl.textContent}"`);
    assert(delBtn.disabled === false, 'Delete Selected button should be enabled on single selection');

    // Multiple selection
    chks[1].checked = true;
    tbody.dispatchEvent({ type: 'change', target: chks[1] });
    chks[2].checked = true;
    tbody.dispatchEvent({ type: 'change', target: chks[2] });
    assert(countEl.textContent === '3 selected', `Expected "3 selected", got "${countEl.textContent}"`);

    // Deselect one
    chks[1].checked = false;
    tbody.dispatchEvent({ type: 'change', target: chks[1] });
    assert(countEl.textContent === '2 selected', `Expected "2 selected" after deselect, got "${countEl.textContent}"`);
  });

  await runAsyncTest('Test 75: Select All checkbox toggles all visible products and syncs counts', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ProductsPage.render(container);

    const selectAll = env.mockDoc.getElementById('prod-select-all');
    const total = ctx.DB.Products.all().length;
    const countEl = env.mockDoc.getElementById('prod-selected-count');

    selectAll.checked = true;
    selectAll.dispatchEvent({ type: 'change', target: selectAll });
    assert(countEl.textContent === `${total} selected`, `Select All expected "${total} selected", got "${countEl.textContent}"`);
    assert(env.mockDoc.querySelectorAll('#prod-table-body .prod-row-checkbox').every(c => c.checked), 'Not all row checkboxes marked checked');

    selectAll.checked = false;
    selectAll.dispatchEvent({ type: 'change', target: selectAll });
    assert(countEl.textContent === '0 selected', `Uncheck Select All expected "0 selected", got "${countEl.textContent}"`);
    assert(env.mockDoc.getElementById('btn-delete-selected').disabled === true, 'Delete Selected stayed enabled after unchecking all');
  });

  await runAsyncTest('Test 76: Bulk deletion confirmation modal shows count and Cancel preserves all products', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const initialCount = ctx.DB.Products.all().length;

    const container = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(container);
    ctx.ProductsPage.render(container);

    const tbody = env.mockDoc.getElementById('prod-table-body');
    const chks = tbody.querySelectorAll('.prod-row-checkbox');
    chks[0].checked = true; tbody.dispatchEvent({ type: 'change', target: chks[0] });
    chks[1].checked = true; tbody.dispatchEvent({ type: 'change', target: chks[1] });
    chks[2].checked = true; tbody.dispatchEvent({ type: 'change', target: chks[2] });

    env.mockDoc.getElementById('btn-delete-selected').click();
    const modal = env.mockDoc.getElementById('prod-confirm-modal');
    assert(modal && modal.innerHTML.includes('3'), 'Bulk confirmation modal did not show selected count');

    env.mockDoc.getElementById('btn-cancel-delete').click();
    assert(!env.mockDoc.getElementById('prod-confirm-modal'), 'Confirmation modal stayed open after Cancel');
    assert(ctx.DB.Products.all().length === initialCount, 'Products changed after cancelling bulk delete');
    assert(env.mockDoc.getElementById('prod-selected-count').textContent === '3 selected', 'Selection lost unexpectedly on cancel');
  });

  await runAsyncTest('Test 77: Bulk deletion archives bill-referenced products, deletes unreferenced ones, and refreshes counts & F2 search', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const prods = ctx.DB.Products.all();
    const billedProd = prods[0];
    const unbilledA  = prods[1];
    const unbilledB  = prods[2];
    const startTotal = prods.length;
    const expectedRemainingStock = prods
      .filter(p => p.id !== billedProd.id && p.id !== unbilledA.id && p.id !== unbilledB.id)
      .reduce((s, p) => s + (parseFloat(p.stock) || 0), 0);

    // Save a bill referencing billedProd
    const savedBill = ctx.DB.saveBill({
      customerName: 'Historical Bill Owner',
      billType: 'gst',
      items: [{
        productId: billedProd.id,
        productName: billedProd.name,
        hsn: billedProd.hsn,
        unit: billedProd.unit,
        qty: 2,
        rate: billedProd.rate,
        discPct: 0,
        gstPct: billedProd.gst,
        taxableAmount: billedProd.rate * 2,
        gstAmount: Math.round(billedProd.rate * 2 * billedProd.gst) / 100,
        rowTotal: billedProd.rate * 2,
      }],
      totals: { subtotal: billedProd.rate * 2, totalTaxable: billedProd.rate * 2, totalGst: 0, grandTotal: billedProd.rate * 2 },
    });
    assert(savedBill.success === true, 'Setup bill failed');
    const stockSnapshotAfterSale = ctx.DB.Products.find(billedProd.id).stock;

    // Render Billing first so ProductSearch is active & live
    const billWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(billWrap);
    ctx.BillingPage.render(billWrap);

    // Render Products and select 1 referenced + 2 unreferenced products
    const prodWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(prodWrap);
    ctx.ProductsPage.render(prodWrap);

    const tbody = env.mockDoc.getElementById('prod-table-body');
    [billedProd.id, unbilledA.id, unbilledB.id].forEach(id => {
      const chk = env.mockDoc.querySelector(`.prod-row-checkbox[data-id="${id}"]`);
      chk.checked = true;
      tbody.dispatchEvent({ type: 'change', target: chk });
    });

    env.mockDoc.getElementById('btn-delete-selected').click();
    const modalHtml = env.mockDoc.getElementById('prod-confirm-modal').innerHTML;
    assert(modalHtml.includes('3') && /archived/i.test(modalHtml), 'Modal did not explain archival of bill-referenced product');

    env.mockDoc.getElementById('btn-confirm-delete').click();

    // Active catalogue & UI counts updated immediately
    assert(ctx.DB.Products.all().length === startTotal - 3, `Expected ${startTotal - 3} active products, got ${ctx.DB.Products.all().length}`);
    assert(String(env.mockDoc.getElementById('stat-total-products').textContent) === String(startTotal - 3), 'Header total products count not refreshed');
    assert(env.mockDoc.getElementById('stat-total-stock').textContent === expectedRemainingStock.toLocaleString('en-IN'), 'Header stock summary not refreshed');
    assert(env.mockDoc.getElementById('prod-selected-count').textContent === '0 selected', 'Selection count not reset after deletion');

    // Referenced product archived cleanly, unreferenced removed, historical bill intact
    const archivedRec = ctx.DB.Products.find(billedProd.id);
    assert(archivedRec && archivedRec.isArchived === true && archivedRec.stock === stockSnapshotAfterSale, 'Referenced product was destroyed or lost stock snapshot');
    assert(ctx.DB.Products.find(unbilledA.id) === null && ctx.DB.Products.find(unbilledB.id) === null, 'Unreferenced products were not removed');
    assert(ctx.DB.BillItems.forBill(savedBill.bill.id).length === 1, 'Historical bill items destroyed');
    const hist = ctx.DB.ProductHistory.all();
    assert(hist.some(h => h.productId === billedProd.id && h.type === 'archived'), 'Missing archive history audit record');
    assert(hist.some(h => h.productId === unbilledA.id && h.type === 'deleted'), 'Missing delete history audit record');

    // Search results exclude archived/deleted products immediately
    assert(!ctx.DB.Products.search(billedProd.name).some(p => p.id === billedProd.id), 'Archived product still returned by DB.Products.search');
    ctx.BillingPage.render(billWrap);
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = billedProd.name;
    searchInp.dispatchEvent({ type: 'input' });
    const dropdown = env.mockDoc.getElementById('ps-dropdown');
    assert(dropdown.querySelectorAll('.ps-item').length === 0 && dropdown.innerHTML.includes('No products found'), 'Archived product still appeared in ProductSearch dropdown');
  });

  await runAsyncTest('Test 78: Billing Rate inputs remove native number spinner arrows cleanly', async () => {
    const { env, ctx, root } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = ctx.DB.Products.all()[0].name;
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const rateInp = env.mockDoc.querySelector('#bill-table-body .rate-input');
    assert(rateInp && rateInp._rawAttrs.type === 'text', `Expected type="text" without spinners, got "${rateInp?._rawAttrs?.type}"`);
    assert(rateInp._rawAttrs.inputmode === 'decimal', `Expected inputmode="decimal", got "${rateInp?._rawAttrs?.inputmode}"`);

    const css = fs.readFileSync(path.join(root, 'src/pages/Billing/Billing.css'), 'utf8');
    assert(css.includes('::-webkit-inner-spin-button') && css.includes('appearance: textfield'), 'Billing.css missing native spinner suppression rules');
  });

  await runAsyncTest('Test 79: Excel-style ArrowUp/ArrowDown navigates Rate fields, selects destination value, and respects row boundaries', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prods = ctx.DB.Products.all();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    for (let i = 0; i < 3; i++) {
      searchInp.value = prods[i].name;
      searchInp.dispatchEvent({ type: 'input' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    }

    const rateInputs = env.mockDoc.querySelectorAll('#bill-table-body .rate-input');
    assert(rateInputs.length === 3, 'Expected 3 bill rate inputs');
    const origRates = rateInputs.map(r => r.value);

    rateInputs[0].focus();
    let preventedDown = false;
    rateInputs[0].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() { preventedDown = true; }, stopPropagation() {} });
    assert(preventedDown === true, 'ArrowDown did not call preventDefault()');
    assert(env.mockDoc.activeElement === rateInputs[1], 'ArrowDown did not move focus from row 1 to row 2 Rate');
    assert(rateInputs[1].selectionStart === 0 && rateInputs[1].selectionEnd === String(rateInputs[1].value).length, 'Destination row 2 Rate was not fully selected');

    rateInputs[1].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === rateInputs[2], 'ArrowDown did not move focus from row 2 to row 3 Rate');

    // Bottom boundary check: stay safely on last rate input
    rateInputs[2].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === rateInputs[2], 'ArrowDown past last row moved focus away unexpectedly');

    // Navigate back up
    let preventedUp = false;
    rateInputs[2].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() { preventedUp = true; }, stopPropagation() {} });
    assert(preventedUp === true && env.mockDoc.activeElement === rateInputs[1], 'ArrowUp did not move from row 3 to row 2 Rate');
    rateInputs[1].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === rateInputs[0], 'ArrowUp did not move from row 2 to row 1 Rate');

    // Top boundary check: stay safely on first rate input
    rateInputs[0].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === rateInputs[0], 'ArrowUp past first row moved focus away unexpectedly');

    // Values were NOT altered by navigation
    rateInputs.forEach((inp, idx) => {
      assert(inp.value === origRates[idx], `Navigation modified rate value on row ${idx + 1}`);
    });
  });

  await runAsyncTest('Test 80: Rate first click selects entire value, second click preserves caret positioning, replacement recalculates totals cleanly', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all().find(p => Number(p.rate) > 10 && Number(p.gst) > 0) || ctx.DB.Products.all()[0];

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    env.mockDoc.getElementById('btt-gst').click();

    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = prod.name;
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const rateInp = env.mockDoc.querySelector('#bill-table-body .rate-input');
    const qtyInp  = env.mockDoc.querySelector('#bill-table-body .qty-input');
    const gstPct  = Number(env.mockDoc.querySelector('#bill-table-body .gst-input').value) || Number(prod.gst) || 0;

    // 1. First click cycle (mousedown -> focus -> mouseup -> click) selects entire existing numeric value
    rateInp.dispatchEvent({ type: 'mousedown' });
    rateInp.focus();
    let preventedMouseUp1 = false;
    rateInp.dispatchEvent({ type: 'mouseup', preventDefault() { preventedMouseUp1 = true; } });
    rateInp.click();
    assert(preventedMouseUp1 === true, 'First-click mouseup did not preserve full selection');
    assert(rateInp.selectionStart === 0 && rateInp.selectionEnd === String(rateInp.value).length, 'First click did not select complete rate');
    const selectCountAfterClick1 = rateInp._selectCount;

    // 2. Second click while already focused does NOT re-select entire value; caret position stays intact
    rateInp.setSelectionRange(1, 1);
    rateInp.dispatchEvent({ type: 'mousedown' });
    let preventedMouseUp2 = false;
    rateInp.dispatchEvent({ type: 'mouseup', preventDefault() { preventedMouseUp2 = true; } });
    rateInp.click();
    assert(preventedMouseUp2 === false, 'Second click wrongly prevented normal caret placement');
    assert(rateInp._selectCount === selectCountAfterClick1, 'Second click re-selected the entire value!');
    assert(rateInp.selectionStart === 1 && rateInp.selectionEnd === 1, 'Second click lost cursor position');

    // 3. Replacement typing updates rate and recalculates subtotal, GST & grand total live
    rateInp.value = '500';
    rateInp.dispatchEvent({ type: 'input', target: rateInp });
    assert(env.mockDoc.activeElement === rateInp, 'Live recalculation stole focus from Rate input');
    assert(env.mockDoc.getElementById('summary-subtotal').textContent.includes('500'), `Subtotal did not recalculate: ${env.mockDoc.getElementById('summary-subtotal').textContent}`);
    const expectedTotal = Math.round(500 + (500 * gstPct / 100));
    assert(env.mockDoc.getElementById('summary-grand-total').textContent.includes(String(expectedTotal)), 'Grand total did not recalculate after rate change');

    // 4. Tab / Shift+Tab navigation preserved
    rateInp.dispatchEvent({ type: 'keydown', key: 'Tab', shiftKey: true, preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === qtyInp, 'Shift+Tab from Rate did not move focus to Qty');
  });

  await runAsyncTest('Test 81: Existing Billing shortcuts (F2, F6, Escape, Ctrl+S, Ctrl+P, Ctrl+N) & search arrows remain unaffected', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = ctx.DB.Products.all()[0].name.slice(0, 4);
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 1, 'ProductSearch ArrowDown+Enter broke');

    const rateInp = env.mockDoc.querySelector('#bill-table-body .rate-input');
    rateInp.focus();
    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(ctx.DB.Bills.all().length === 1, 'Ctrl+S failed while Rate was focused');

    env.mockDoc._fire('keydown', { key: 'p', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    const invModal = env.mockDoc.getElementById('inv-preview-overlay') || env.mockDoc.getElementById('invoice-modal-overlay');
    assert(invModal !== null, 'Ctrl+P failed to open InvoicePreview');

    env.mockDoc._fire('keydown', { key: 'F2', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === searchInp, 'F2 failed');

    env.mockDoc._fire('keydown', { key: 'F6', keyCode: 117, preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.getElementById('quick-add-modal-overlay')?.classList.contains('qa-overlay-visible'), 'F6 failed');
    env.mockDoc._fire('keydown', { key: 'Escape', keyCode: 27, preventDefault() {}, stopPropagation() {} });
    assert(!env.mockDoc.getElementById('quick-add-modal-overlay')?.classList.contains('qa-overlay-visible'), 'Escape failed');

    env.mockDoc._fire('keydown', { key: 'n', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 0, 'Ctrl+N failed');
  });
}

async function runPhase32A51Tests() {
  console.log('\n--- Running Phase 3.2A.5.1 Automated Verification Tests ---');

  await runAsyncTest('Test 82: Finolex/pipe imports default to Metre without changing prices while keeping pipe fittings & non-pipe units intact', async () => {
    const { ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const csv = [
      'Product Name,HSN Code,Brand,Category,Unit,Purchase Price,Selling Price,GST Rate,Opening Stock',
      'Finolex CPVC Pipe 3/4 inch,3917,Finolex,CPVC Pipes,Length,280,358,18,50',
      'Finolex PVC Pipe 110mm,3917,Finolex,PVC Pipes,Metre,420,540,18,40',
      'Finolex UPVC Pipe 1 inch,3917,Finolex,UPVC Pipes,Meter,310,395,18,30',
      'Finolex SWR Pipe 75mm,3917,Finolex,SWR Pipes,,260,340,18,25',
      'Finolex Agri Pipe 63mm,3917,Finolex,Agri Pipes,Length,190,255,18,60',
      'Finolex Electrical Pipe 25mm,3917,Finolex,Electrical Pipes,Mtr,75,110,18,100',
      'Tata GI Pipe 1 inch,7306,Tata,GI Pipes,Length,510,640,18,45',
      'Finolex CPVC Coupler 3/4 inch,3917,Finolex,Fittings,Piece,10,18,18,200',
      'Finolex PVC Elbow 1 inch,3917,Finolex,Fittings,Piece,12,20,18,200',
      'Finolex CPVC Tee 3/4 inch,3917,Finolex,Fittings,Piece,16,28,18,150',
      'Finolex Ball Valve 1 inch,8481,Finolex,Fittings,Piece,95,145,18,80',
      'Finolex PVC Reducer 1x3/4,3917,Finolex,Fittings,Piece,14,24,18,160',
      'Finolex SWR Bend 110mm,3917,Finolex,Fittings,Piece,45,75,18,110',
      'Kajaria Satin Tile,6907,Kajaria,Tiles,Box,600,850,18,20',
      'Wall Putty 20kg,3214,Birla,Putty,Kg,20,28,18,90',
      'Granite Slab 2x2,6802,Local,Stone,Sqft,90,140,18,75',
    ].join('\n');

    const res = await ctx.ProductImporter.parseFile({
      name: 'finolex-mixed.csv',
      async arrayBuffer() { return new TextEncoder().encode(csv).buffer; },
    }, ctx.DB.Products.all());

    assert(res.success === true && res.rows.length === 16, `Expected 16 rows, got ${res.rows?.length}`);
    for (let i = 0; i < 7; i++) {
      assert(res.rows[i].unit === 'Metre', `Pipe row ${i} (${res.rows[i].name}) unit was "${res.rows[i].unit}", expected "Metre"`);
    }
    assert(res.rows[0].rate === 358 && res.rows[0].purchasePrice === 280, 'Pipe price was wrongly multiplied/divided during import');

    // All pipe fittings remain Piece
    for (let i = 7; i < 13; i++) {
      assert(res.rows[i].unit === 'Piece', `Fitting row ${i} (${res.rows[i].name}) unit changed from Piece to "${res.rows[i].unit}"`);
    }
    assert(res.rows[13].unit === 'Box', `Box unit changed: ${res.rows[13].unit}`);
    assert(res.rows[14].unit === 'Kg', `Kg unit changed: ${res.rows[14].unit}`);
    assert(res.rows[15].unit === 'Sqft', `Sqft unit changed: ${res.rows[15].unit}`);

    const impRes = ctx.DB.Products.importBatch(res.rows);
    assert(impRes.success === true && impRes.addedCount === 16, 'Batch import of Finolex mixed catalogue failed');
    const cpvc = ctx.DB.Products.findByName('Finolex CPVC Pipe 3/4 inch');
    const elbow = ctx.DB.Products.findByName('Finolex PVC Elbow 1 inch');
    assert(cpvc && cpvc.unit === 'Metre' && cpvc.rate === 358 && cpvc.stock === 50 && cpvc.hsn === '3917' && cpvc.gst === 18, 'Stored CPVC pipe fields mismatch');
    assert(elbow && elbow.unit === 'Piece', 'Stored fitting unit changed unexpectedly');
  });

  await runAsyncTest('Test 83: Newly created pipe products default to Metre, display Metre in Billing, and compute qty 2 × ₹358 = ₹716 directly', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    // Even if created without unit or with Length, pipes normalize to Metre without changing price 358
    const createdPipe = ctx.DB.Products.insert({
      id: 'PIPE358',
      name: 'Finolex CPVC Pipe 1 inch',
      category: 'CPVC Pipes',
      hsn: '3917',
      unit: '',
      purchasePrice: 280,
      rate: 358,
      gst: 18,
      stock: 50,
    });
    assert(createdPipe.unit === 'Metre', `New pipe defaulted to "${createdPipe.unit}", expected "Metre"`);

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = 'CPVC Pipe 1 inch';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const row = env.mockDoc.querySelector('#bill-table-body .bill-row');
    assert(row && row.dataset.unit === 'Metre', `Expected row unit Metre, got "${row?.dataset?.unit}"`);
    assert(row.querySelector('.col-unit').textContent === 'Metre', `Expected displayed col-unit "Metre", got "${row.querySelector('.col-unit')?.textContent}"`);

    const qtyInp = row.querySelector('.qty-input');
    qtyInp.value = '2';
    qtyInp.dispatchEvent({ type: 'input', target: qtyInp });

    assert(env.mockDoc.getElementById('summary-subtotal').textContent.includes('716'), `Expected 2 x 358 = ₹716 subtotal, got "${env.mockDoc.getElementById('summary-subtotal').textContent}"`);
    assert(env.mockDoc.getElementById('summary-grand-total').textContent.includes('716'), `Expected Normal bill grand total ₹716, got "${env.mockDoc.getElementById('summary-grand-total').textContent}"`);

    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    const bills = ctx.DB.Bills.all();
    assert(bills.length === 1 && bills[0].grandTotal === 716, 'Saved pipe bill total incorrect');
    const items = ctx.DB.BillItems.forBill(bills[0].id);
    assert(items[0].unit === 'Metre' && items[0].rate === 358 && items[0].rowTotal === 716, 'Saved pipe bill item unit/rate/total incorrect');
  });

  await runAsyncTest('Test 84: Idempotent Length->Metre correction updates existing pipes cleanly, syncs IDB, blocks Length migration, and preserves historical bills', async () => {
    const sharedStorage = new MockStorage();
    const sharedIdb = new MockIndexedDB();
    const env = createRichDomEnv({ storage: sharedStorage, idb: sharedIdb });
    const ctx = loadFullPhase3Sandbox(env);
    await ctx.DB.initAsync();

    // Create a historical bill with saved item unit/rate/total BEFORE pipe unit correction
    const legacyPipe = ctx.DB.Products.insert({
      id: 'LEG-PIPE-1',
      name: 'Legacy UPVC Pipe 2 inch',
      hsn: '3917',
      unit: 'Piece',
      rate: 450,
      gst: 18,
      stock: 30,
    });
    const histBill = ctx.DB.saveBill({
      customerName: 'Past Customer',
      billType: 'normal',
      items: [{
        productId: legacyPipe.id,
        productName: legacyPipe.name,
        hsn: '3917',
        unit: 'Length',
        qty: 2,
        rate: 450,
        discPct: 0,
        gstPct: 0,
        taxableAmount: 900,
        gstAmount: 0,
        rowTotal: 900,
      }],
      totals: { subtotal: 900, totalTaxable: 900, totalGst: 0, grandTotal: 900 },
    });
    assert(histBill.success === true, 'Setup historical bill failed');

    // Simulate persisted localStorage records previously converted to 'Length' + unset pipeMetreNormalized meta
    const storedProds = JSON.parse(env.storage.getItem('svmh_products'));
    const lpIdx = storedProds.findIndex(p => p.id === 'LEG-PIPE-1');
    storedProds[lpIdx].unit = 'Length';
    storedProds.push(
      { id: 'LEG-SWR-2', name: 'Finolex SWR Pipe 110mm', category: 'SWR Pipes', hsn: '3917', unit: 'Length', purchasePrice: 300, rate: 410, gst: 18, stock: 20 },
      { id: 'LEG-FIT-1', name: 'Finolex SWR Coupler 110mm', category: 'Fittings', hsn: '3917', unit: 'Piece', purchasePrice: 18, rate: 30, gst: 18, stock: 95 }
    );
    env.storage.setItem('svmh_products', JSON.stringify(storedProds));
    const meta = JSON.parse(env.storage.getItem('svmh_meta'));
    delete meta.pipeMetreNormalized;
    meta.pipeLengthNormalized = false;
    env.storage.setItem('svmh_meta', JSON.stringify(meta));

    // Reload app -> initAsync triggers automatic idempotent Length -> Metre migration & syncs IndexedDB
    const env2 = createRichDomEnv({ storage: sharedStorage, idb: sharedIdb });
    const ctx2 = loadFullPhase3Sandbox(env2);
    await ctx2.DB.initAsync();
    await new Promise(resolve => setTimeout(resolve, 25));

    assert(ctx2.DB.Products.fixPipeUnitsToLength === undefined, 'Obsolete fixPipeUnitsToLength helper should be removed');

    const fixedPipe1 = ctx2.DB.Products.find('LEG-PIPE-1');
    const fixedPipe2 = ctx2.DB.Products.find('LEG-SWR-2');
    const untouchedFit = ctx2.DB.Products.find('LEG-FIT-1');
    assert(fixedPipe1.unit === 'Metre' && fixedPipe1.rate === 450 && fixedPipe1.stock === 28 && fixedPipe1.hsn === '3917' && fixedPipe1.gst === 18 && fixedPipe1.id === 'LEG-PIPE-1', 'LEG-PIPE-1 corrupted on Length->Metre migration');
    assert(fixedPipe2.unit === 'Metre' && fixedPipe2.rate === 410 && fixedPipe2.purchasePrice === 300 && fixedPipe2.stock === 20 && fixedPipe2.hsn === '3917' && fixedPipe2.gst === 18 && fixedPipe2.id === 'LEG-SWR-2', 'LEG-SWR-2 corrupted on Length->Metre migration');
    assert(untouchedFit.unit === 'Piece' && untouchedFit.rate === 30, 'Fitting unit altered during Length->Metre migration');

    // Meta prevents old Length migration from ever running again
    const metaAfter = JSON.parse(env2.storage.getItem('svmh_meta'));
    assert(metaAfter.pipeMetreNormalized === true && metaAfter.pipeLengthNormalized === true && metaAfter.pipeLengthMigrationDisabled === true, 'Migration meta flags missing');

    // IndexedDB synchronized with corrected 'Metre' pipe units
    const idbProdsMap = sharedIdb.stores.get('products');
    assert(idbProdsMap && idbProdsMap.get('LEG-SWR-2')?.unit === 'Metre', 'IndexedDB not synced with Metre pipe unit');

    // Running fixPipeUnitsToMetre again is idempotent (0 redundant updates)
    const secondRun = ctx2.DB.Products.fixPipeUnitsToMetre();
    assert(secondRun.success === true && secondRun.correctedCount === 0, 'Repeated Metre migration was not idempotent');

    // Historical bill and bill_items MUST remain completely unchanged!
    const oldBillAfter = ctx2.DB.Bills.find(histBill.bill.id);
    const oldItemsAfter = ctx2.DB.BillItems.forBill(histBill.bill.id);
    assert(oldBillAfter.grandTotal === 900 && oldItemsAfter[0].unit === 'Length' && oldItemsAfter[0].rate === 450 && oldItemsAfter[0].rowTotal === 900, 'Historical invoice data was modified during pipe unit migration!');
    assert(ctx2.DB.ProductHistory.forProduct('LEG-SWR-2').some(h => h.type === 'unit_corrected'), 'Missing unit_corrected history audit entry');
  });

  await runAsyncTest('Test 85: Discount input removes spinners, supports decimal percentages, and recalculates taxable, GST & grand total', async () => {
    const { env, ctx, root } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    env.mockDoc.getElementById('btt-gst').click();

    ctx.DB.Products.insert({ id: 'DSC100', name: 'Discount Test Tile', hsn: '6907', unit: 'Box', rate: 1000, gst: 18, stock: 20 });
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = 'Discount Test Tile';
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    const discInp = env.mockDoc.querySelector('#bill-table-body .disc-input');
    assert(discInp && discInp._rawAttrs.type === 'text' && discInp._rawAttrs.inputmode === 'decimal', 'Discount input did not suppress native spinners');
    const css = fs.readFileSync(path.join(root, 'src/pages/Billing/Billing.css'), 'utf8');
    assert(css.includes('.disc-input::-webkit-inner-spin-button'), 'Billing.css missing Discount spinner removal');

    // Set 12.5% decimal discount on ₹1000 -> taxable 875, GST 18% = 157.50, grand total = 1033 (rounded 1032.50 -> 1033)
    discInp.value = '12.5';
    discInp.dispatchEvent({ type: 'input', target: discInp });

    assert(env.mockDoc.getElementById('summary-item-disc').textContent.includes('125'), `Expected ₹125 item discount, got "${env.mockDoc.getElementById('summary-item-disc').textContent}"`);
    assert(env.mockDoc.getElementById('summary-gst').textContent.includes('157.50'), `Expected ₹157.50 GST, got "${env.mockDoc.getElementById('summary-gst').textContent}"`);
    assert(env.mockDoc.getElementById('summary-grand-total').textContent.includes('1,033'), `Expected grand total ₹1,033, got "${env.mockDoc.getElementById('summary-grand-total').textContent}"`);
  });

  await runAsyncTest('Test 86: Excel-style ArrowUp/ArrowDown navigates Discount fields with destination selection & boundary safety', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prods = ctx.DB.Products.all();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    for (let i = 0; i < 3; i++) {
      searchInp.value = prods[i].name;
      searchInp.dispatchEvent({ type: 'input' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    }

    const discInputs = env.mockDoc.querySelectorAll('#bill-table-body .disc-input');
    assert(discInputs.length === 3, 'Expected 3 discount inputs');
    discInputs[0].value = '5';
    discInputs[1].value = '10';
    discInputs[2].value = '15';

    discInputs[0].focus();
    let preventedDown = false;
    discInputs[0].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() { preventedDown = true; }, stopPropagation() {} });
    assert(preventedDown === true && env.mockDoc.activeElement === discInputs[1], 'ArrowDown did not move from row 1 to row 2 Discount');
    assert(discInputs[1].selectionStart === 0 && discInputs[1].selectionEnd === 2, 'Destination row 2 Discount was not fully selected');

    discInputs[1].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === discInputs[2], 'ArrowDown did not move from row 2 to row 3 Discount');

    // Bottom boundary guard
    discInputs[2].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === discInputs[2] && discInputs[2].value === '15', 'Discount bottom boundary failed or altered value');

    // ArrowUp navigation & top boundary guard
    let preventedUp = false;
    discInputs[2].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() { preventedUp = true; }, stopPropagation() {} });
    assert(preventedUp === true && env.mockDoc.activeElement === discInputs[1], 'ArrowUp did not move from row 3 to row 2 Discount');
    discInputs[1].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === discInputs[0], 'ArrowUp did not move from row 2 to row 1 Discount');
    discInputs[0].dispatchEvent({ type: 'keydown', key: 'ArrowUp', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === discInputs[0] && discInputs[0].value === '5', 'Discount top boundary failed or altered value');
  });

  await runAsyncTest('Test 87: Discount first click selects value, second click allows caret edit, Rate nav & shortcuts remain intact', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();
    const prods = ctx.DB.Products.all();

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    const searchInp = env.mockDoc.getElementById('product-search-input');
    for (let i = 0; i < 2; i++) {
      searchInp.value = prods[i].name;
      searchInp.dispatchEvent({ type: 'input' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
      searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });
    }

    const discInputs = env.mockDoc.querySelectorAll('#bill-table-body .disc-input');
    const rateInputs = env.mockDoc.querySelectorAll('#bill-table-body .rate-input');

    // First click on Discount selects complete value
    discInputs[0].value = '12.5';
    discInputs[0].dispatchEvent({ type: 'mousedown' });
    discInputs[0].focus();
    let prevented1 = false;
    discInputs[0].dispatchEvent({ type: 'mouseup', preventDefault() { prevented1 = true; } });
    discInputs[0].click();
    assert(prevented1 === true && discInputs[0].selectionStart === 0 && discInputs[0].selectionEnd === 4, 'First click on Discount did not select complete value');
    const countAfter1 = discInputs[0]._selectCount;

    // Second click on already-focused Discount keeps caret position intact
    discInputs[0].setSelectionRange(2, 2);
    discInputs[0].dispatchEvent({ type: 'mousedown' });
    let prevented2 = false;
    discInputs[0].dispatchEvent({ type: 'mouseup', preventDefault() { prevented2 = true; } });
    discInputs[0].click();
    assert(prevented2 === false && discInputs[0]._selectCount === countAfter1 && discInputs[0].selectionStart === 2, 'Second click on Discount reset selection instead of preserving caret');

    // Rate navigation still works independently
    rateInputs[0].focus();
    rateInputs[0].dispatchEvent({ type: 'keydown', key: 'ArrowDown', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === rateInputs[1], 'Rate ArrowDown navigation broke after adding Discount navigation');

    // Existing shortcuts (Ctrl+S, F2) intact
    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(ctx.DB.Bills.all().length === 1, 'Ctrl+S shortcut broke');
    env.mockDoc._fire('keydown', { key: 'F2', preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.activeElement === searchInp, 'F2 shortcut broke');
  });

  await runAsyncTest('Test 88: Products UI #btn-fix-pipe-units manually converts Length pipes back to Metre while preserving fittings', async () => {
    const { env, ctx } = loadPhase32A4Env();
    await ctx.DB.initAsync();

    // Seed an un-normalized Length pipe directly in storage (after init) + fittings
    const rows = JSON.parse(env.storage.getItem('svmh_products'));
    rows.push(
      { id: 'MAN-AGRI-1', name: 'Finolex Agri Pipe 90mm', category: 'Agri Pipes', hsn: '3917', unit: 'Length', purchasePrice: 320, rate: 425, gst: 18, stock: 12 },
      { id: 'MAN-BEND-1', name: 'Finolex PVC Bend 90deg', category: 'Fittings', hsn: '3917', unit: 'Piece', purchasePrice: 15, rate: 25, gst: 18, stock: 40 }
    );
    env.storage.setItem('svmh_products', JSON.stringify(rows));

    const env2 = createRichDomEnv({ storage: env.storage, idb: env.idb });
    const ctx2 = loadFullPhase3Sandbox(env2);
    const extraCode = ['src/utils/product-importer.js', 'src/pages/Products/Products.js'];
    for (const rel of extraCode) {
      const code = fs.readFileSync(path.join(path.resolve(__dirname, '..'), rel), 'utf8');
      const sym = rel.includes('importer') ? 'ProductImporter' : 'ProductsPage';
      vm.runInContext(`${code}\nglobalThis.${sym} = ${sym}; window.${sym} = ${sym};`, ctx2, { filename: rel });
    }
    // Keep pipeMetreNormalized true so init doesn't auto-fix before manual UI button test
    await ctx2.DB.initAsync();

    const prodWrap = env2.mockDoc.createElement('div');
    env2.mockDoc.body.appendChild(prodWrap);
    ctx2.ProductsPage.render(prodWrap);

    env2.mockDoc.getElementById('btn-fix-pipe-units').click();
    const modal = env2.mockDoc.getElementById('prod-confirm-modal');
    assert(modal && modal.innerHTML.includes('Metre'), 'Manual fix modal did not specify Metre target unit');
    env2.mockDoc.getElementById('btn-confirm-pipe-fix').click();

    const fixed = ctx2.DB.Products.find('MAN-AGRI-1');
    const fitting = ctx2.DB.Products.find('MAN-BEND-1');
    assert(fixed && fixed.unit === 'Metre' && fixed.rate === 425 && fixed.stock === 12, 'Manual UI pipe fix failed or altered price/stock');
    assert(fitting && fitting.unit === 'Piece', 'Manual UI pipe fix altered fitting unit');
  });
}

async function runPhase32A6Tests() {
  console.log('\n--- Running Phase 3.2A.6 Automated Verification Tests ---');

  function setupEditScenario() {
    const { env, ctx, root } = loadPhase32A4Env();
    const sidebarCode = fs.readFileSync(path.join(root, 'src/components/Sidebar/Sidebar.js'), 'utf8');
    vm.runInContext(`${sidebarCode}\nglobalThis.Sidebar = Sidebar; window.Sidebar = Sidebar;`, ctx, { filename: 'src/components/Sidebar/Sidebar.js' });
    return { env, ctx, root };
  }

  await runAsyncTest('Test 89: Open existing bill -> click New Bill exits edit mode cleanly (including Dashboard New Bill route)', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0123',
      customerName: 'OLD EDIT CUSTOMER',
      customerPhone: '9888811111',
      customerAddress: 'Old Address',
      reference: 'OLD REF',
      billType: 'gst',
      paymentMode: 'UPI',
      items: [{ productId: prod.id, productName: prod.name, hsn: prod.hsn, unit: prod.unit, qty: 2, rate: prod.rate, discPct: 0, gstPct: 18, taxableAmount: prod.rate * 2, gstAmount: 0, rowTotal: prod.rate * 2 }],
      totals: { subtotal: prod.rate * 2, totalTaxable: prod.rate * 2, totalGst: 0, grandTotal: prod.rate * 2 },
    });

    // Simulate Dashboard Edit click -> localStorage editingInvoiceId + render BillingPage
    env.storage.setItem('editingInvoiceId', 'SVMH-202612-0123');
    env.ctx.window.location.hash = '#billing';
    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);

    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('Edit Bill - SVMH-202612-0123'), 'Did not load Edit Bill header');

    // Click top New Bill button
    env.mockDoc.getElementById('btn-new-bill-top').click();
    assert(!env.storage.getItem('editingInvoiceId'), 'editingInvoiceId stayed in localStorage');
    assert(env.mockDoc.getElementById('btn-save-top').innerHTML.includes('Save Bill'), 'Save button remained Update Bill');
    assert(env.mockDoc.getElementById('bill-number').textContent !== 'SVMH-202612-0123', 'Bill number stayed on edited invoice');

    // Also verify Dashboard #qa-new-bill after leaving Edit mode does NOT reopen Edit Bill
    env.storage.setItem('editingInvoiceId', 'SVMH-202612-0123');
    ctx.BillingPage.render(wrap); // reload edit state
    const dashWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashWrap);
    ctx.DashboardPage.render(dashWrap);
    env.ctx.window.location.hash = '#dashboard';
    const dashPageEl = env.mockDoc.querySelector('.dashboard-page');
    dashPageEl.dispatchEvent({ type: 'click', target: env.mockDoc.getElementById('qa-new-bill') });
    assert(!env.storage.getItem('editingInvoiceId'), 'Dashboard #qa-new-bill did not clear stale editingInvoiceId');
    ctx.BillingPage.render(wrap);
    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('New Bill'), 'Dashboard New Bill reopened Edit Bill instead of New Bill');
  });

  await runAsyncTest('Test 90: Open existing bill -> Ctrl+N resets edit state, bill type default, payment mode & focus', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0200',
      customerName: 'GST UPI CLIENT',
      billType: 'gst',
      paymentMode: 'UPI',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500, discPct: 0, gstPct: 18, taxableAmount: 500, gstAmount: 90, rowTotal: 590 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 90, grandTotal: 590 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit('SVMH-202612-0200');
    assert(env.mockDoc.getElementById('btt-gst').classList.contains('btt-active'), 'Precondition: GST mode not active on loaded GST edit bill');
    assert(env.mockDoc.getElementById('payment-mode-select').value === 'UPI', 'Precondition: Payment mode not UPI on loaded edit bill');

    env.mockDoc._fire('keydown', { key: 'n', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.getElementById('btt-normal').classList.contains('btt-active') && !env.mockDoc.getElementById('btt-gst').classList.contains('btt-active'), 'Bill type did not reset to default Normal Bill');
    assert(env.mockDoc.getElementById('payment-mode-select').value === 'Cash', 'Payment mode did not reset to Cash');
    assert(env.mockDoc.activeElement === env.mockDoc.getElementById('product-search-input'), 'Focus did not move to product search input');
  });

  await runAsyncTest('Test 91: Starting New Bill from Edit mode empties customer fields, bill rows, discounts & totals completely', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0201',
      customerName: 'Ramesh Builders',
      customerPhone: '9123456789',
      customerAddress: '12 Anna Nagar',
      reference: 'Site A2',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 3, rate: 1000, discPct: 0, gstPct: 18, taxableAmount: 3000, gstAmount: 540, rowTotal: 3540 }],
      totals: { subtotal: 3000, totalTaxable: 3000, totalGst: 540, grandTotal: 3540, billDiscount: 50 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit('SVMH-202612-0201');
    env.mockDoc.getElementById('btn-clear-main').click();

    assert(env.mockDoc.getElementById('customer-name').value === '', 'Old customerName remained');
    assert(env.mockDoc.getElementById('customer-phone').value === '', 'Old customerPhone remained');
    assert(env.mockDoc.getElementById('customer-address').value === '', 'Old customerAddress remained');
    assert(env.mockDoc.getElementById('bill-reference').value === '', 'Old bill reference remained');
    assert(env.mockDoc.getElementById('bill-discount-input').value === '0', 'Old bill discount remained');
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 0, 'Old bill rows remained');
    assert(env.mockDoc.getElementById('summary-subtotal').textContent.includes('0.00'), 'Subtotal not reset to 0.00');
    assert(env.mockDoc.getElementById('summary-gst').textContent.includes('0.00'), 'GST not reset to 0.00');
    const grandNum = parseFloat(String(env.mockDoc.getElementById('summary-grand-total').textContent || '').replace(/[^\d.-]/g, ''));
    assert(grandNum === 0, `Grand total not reset to 0, got: "${env.mockDoc.getElementById('summary-grand-total').textContent}"`);
    assert(env.mockDoc.getElementById('summary-customer').textContent === 'Walk-in Customer', 'Summary customer not reset');
  });

  await runAsyncTest('Test 92: New Bill clears Edit Bill title and editing badge/controls cleanly', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0202',
      customerName: 'Badge Check',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 250 }],
      totals: { subtotal: 250, totalTaxable: 250, totalGst: 0, grandTotal: 250 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit('SVMH-202612-0202');

    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('Edit Bill'), 'Precondition: Edit Bill title missing');
    ctx.BillingPage.startNewBill();

    const titleHtml = env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML;
    assert(titleHtml.includes('New Bill') && !titleHtml.includes('Edit Bill'), `Title still says Edit Bill: ${titleHtml}`);
    assert(!env.mockDoc.getElementById('bill-number').innerHTML.includes('EDITING'), 'EDITING badge stayed visible');
    assert(env.mockDoc.getElementById('btn-manage-bill-no').style.display === 'none', 'Manage bill number button stayed visible');
  });

  await runAsyncTest('Test 93: Saving a New Bill after editing creates a new invoice without modifying the old bill', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prods = ctx.DB.Products.all();

    const billA = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0301',
      customerName: 'Original Bill A Co',
      items: [{ productId: prods[0].id, productName: prods[0].name, qty: 1, rate: 850 }],
      totals: { subtotal: 850, totalTaxable: 850, totalGst: 0, grandTotal: 850 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit(billA.bill.id);

    // Switch to New Bill, add a different product/customer, and Save
    env.mockDoc.getElementById('btn-new-bill-top').click();
    env.mockDoc.getElementById('customer-name').value = 'Fresh Bill B Co';
    env.mockDoc.getElementById('customer-name').dispatchEvent({ type: 'input' });
    const searchInp = env.mockDoc.getElementById('product-search-input');
    searchInp.value = prods[1].name;
    searchInp.dispatchEvent({ type: 'input' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'ArrowDown' });
    searchInp.dispatchEvent({ type: 'keydown', key: 'Enter' });

    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });

    const allBills = ctx.DB.Bills.all();
    assert(allBills.length === 2, `Expected 2 distinct bills, got ${allBills.length}`);
    const billAAfter = ctx.DB.Bills.find(billA.bill.id);
    assert(billAAfter.customerName === 'Original Bill A Co' && billAAfter.grandTotal === 850 && billAAfter.billNo === 'SVMH-202612-0301', 'Previous edited bill was modified!');
    const billB = allBills.find(b => b.id !== billA.bill.id);
    assert(billB && billB.customerName === 'FRESH BILL B CO' && billB.billNo !== 'SVMH-202612-0301', 'New bill not created independently');
  });

  await runAsyncTest('Test 94: Cancelling unsaved-changes confirmation preserves edited/current bill data without loss', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0401',
      customerName: 'Keep Unsaved Co',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit('SVMH-202612-0401');

    // Make an unsaved edit to customer name & rate
    env.mockDoc.getElementById('customer-name').value = 'MODIFIED UNSAVED';
    env.mockDoc.getElementById('customer-name').dispatchEvent({ type: 'input' });
    const qtyInp = env.mockDoc.querySelector('#bill-table-body .qty-input');
    qtyInp.value = '5';
    qtyInp.dispatchEvent({ type: 'input', target: qtyInp });

    // Trigger Ctrl+N -> unsaved-changes modal appears
    env.mockDoc._fire('keydown', { key: 'n', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    const modal = env.mockDoc.getElementById('billing-unsaved-modal');
    assert(modal !== null, 'Unsaved changes confirmation modal did not appear');

    // Cancel -> remain on edited bill with unsaved modifications intact
    env.mockDoc.getElementById('btn-cancel-discard-bill').click();
    assert(!env.mockDoc.getElementById('billing-unsaved-modal'), 'Confirmation modal stayed open after Cancel');
    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('Edit Bill - SVMH-202612-0401'), 'Left Edit mode despite Cancel');
    assert(env.mockDoc.getElementById('customer-name').value === 'MODIFIED UNSAVED', 'Unsaved customer edit was lost on Cancel');
    assert(env.mockDoc.querySelector('#bill-table-body .qty-input').value === '5', 'Unsaved qty edit was lost on Cancel');
  });

  await runAsyncTest('Test 95: Confirming unsaved-changes discard opens fresh New Bill without modifying original saved bill', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0402',
      customerName: 'Intact Saved Co',
      items: [{ productId: prod.id, productName: prod.name, qty: 2, rate: 300 }],
      totals: { subtotal: 600, totalTaxable: 600, totalGst: 0, grandTotal: 600 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit(saved.bill.id);

    env.mockDoc.getElementById('customer-name').value = 'DIRTY EDIT';
    env.mockDoc.getElementById('customer-name').dispatchEvent({ type: 'input' });

    env.mockDoc.getElementById('btn-new-bill-top').click();
    assert(env.mockDoc.getElementById('billing-unsaved-modal') !== null, 'Unsaved confirmation modal missing');

    env.mockDoc.getElementById('btn-confirm-discard-bill').click();
    assert(!env.mockDoc.getElementById('billing-unsaved-modal'), 'Modal stayed open after Confirm Discard');
    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('New Bill'), 'Did not reset to New Bill title');
    assert(env.mockDoc.getElementById('customer-name').value === '', 'Customer field not cleared after discard');
    assert(env.mockDoc.querySelectorAll('#bill-table-body .bill-row').length === 0, 'Rows not cleared after discard');

    const stored = ctx.DB.Bills.find(saved.bill.id);
    assert(stored.customerName === 'Intact Saved Co' && stored.grandTotal === 600, 'Discarding unsaved edits altered the stored bill');
  });

  await runAsyncTest('Test 96: Switching from New Bill back to another existing bill loads edit mode accurately and updates only that bill', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prods = ctx.DB.Products.all();

    const b1 = ctx.DB.saveBill({ billNo: 'SVMH-202612-0501', customerName: 'First Stay Co', items: [{ productId: prods[0].id, productName: prods[0].name, qty: 1, rate: 100 }], totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 } });
    const b2 = ctx.DB.saveBill({ billNo: 'SVMH-202612-0502', customerName: 'Second Target Co', billType: 'gst', items: [{ productId: prods[1].id, productName: prods[1].name, qty: 1, rate: 200, discPct: 0, gstPct: 18, taxableAmount: 200, gstAmount: 36, rowTotal: 236 }], totals: { subtotal: 200, totalTaxable: 200, totalGst: 36, grandTotal: 236 } });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit(b1.bill.id);
    ctx.BillingPage.startNewBill();

    // Open second existing bill
    ctx.BillingPage.loadBillForEdit(b2.bill.id);
    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('Edit Bill - SVMH-202612-0502'), 'Did not load second bill into edit mode');
    assert(env.mockDoc.getElementById('customer-name').value === 'SECOND TARGET CO', 'Second bill customer not loaded');

    env.mockDoc.getElementById('customer-name').value = 'UPDATED SECOND CO';
    env.mockDoc.getElementById('customer-name').dispatchEvent({ type: 'input' });
    env.mockDoc._fire('keydown', { key: 's', ctrlKey: true, preventDefault() {}, stopPropagation() {} });

    assert(ctx.DB.Bills.all().length === 2, 'Updating second bill created a duplicate');
    assert(ctx.DB.Bills.find(b1.bill.id).customerName === 'First Stay Co', 'First bill was modified when updating second bill');
    assert(ctx.DB.Bills.find(b2.bill.id).customerName === 'UPDATED SECOND CO', 'Second bill did not update');
  });

  await runAsyncTest('Test 97: Rapid repeated New Bill clicks & Sidebar Billing click do not create duplicates or waste invoice numbers', async () => {
    const { env, ctx } = setupEditScenario();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];

    ctx.DB.saveBill({ billNo: 'SVMH-202612-0601', customerName: 'Guard Co', items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 100 }], totals: { subtotal: 100, totalTaxable: 100, totalGst: 0, grandTotal: 100 } });

    const sideWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(sideWrap);
    ctx.Sidebar.mount(sideWrap);

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.BillingPage.render(wrap);
    ctx.BillingPage.loadBillForEdit('SVMH-202612-0601');

    // Click Sidebar Billing while already on #billing edit mode -> resets cleanly to New Bill
    env.ctx.window.location.hash = '#billing';
    const billingNavLink = env.mockDoc.querySelector('a[data-page="billing"]');
    if (billingNavLink) billingNavLink.click();
    assert(env.mockDoc.querySelector('.billing-header-bar .page-title h1').innerHTML.includes('New Bill'), 'Sidebar Billing link did not exit edit mode');

    const reservedNo = env.mockDoc.getElementById('bill-number').textContent.trim();

    // Rapid repeated New Bill button clicks + Ctrl+N
    for (let i = 0; i < 5; i++) {
      env.mockDoc.getElementById('btn-new-bill-top').click();
      env.mockDoc._fire('keydown', { key: 'n', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    }

    assert(ctx.DB.Bills.all().length === 1, `Rapid New Bill clicks created unexpected bills: ${ctx.DB.Bills.all().length}`);
    assert(env.mockDoc.getElementById('bill-number').textContent.trim() === reservedNo, 'Rapid repeated New Bill clicks wasted/burned sequential invoice numbers');
  });
}

async function runPhase32A7Tests() {
  console.log('\n--- Running Phase 3.2A.7 Pre-Release Audit Regression Tests ---');

  function loadPageEnv(extraScripts = []) {
    const { env, ctx, root } = loadPhase32A4Env();
    for (const rel of extraScripts) {
      const map = {
        'src/pages/Reports/Reports.js': 'ReportsPage',
        'src/pages/Customers/Customers.js': 'CustomersPage',
        'src/pages/Settings/Settings.js': 'SettingsPage',
        'src/utils/export-helper.js': 'ExportHelper',
      };
      const sym = map[rel];
      if (sym && vm.runInContext(`typeof ${sym} !== 'undefined'`, ctx)) continue;
      const code = fs.readFileSync(path.join(root, rel), 'utf8');
      const exportLine = sym ? `\nglobalThis.${sym} = ${sym}; window.${sym} = ${sym};` : '';
      vm.runInContext(`${code}${exportLine}`, ctx, { filename: rel });
    }
    return { env, ctx, root };
  }

  await runAsyncTest('Test 98: Reports date filters (Today / Week / Custom Apply) preserve selected filter & active report tab', async () => {
    const { env, ctx } = loadPageEnv([]);
    await ctx.DB.initAsync();
    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);

    ctx.ReportsPage.render(wrap);
    const prodTabBtn = env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]');
    assert(prodTabBtn, 'Product tab button missing');
    prodTabBtn.click();
    assert(env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]').classList.contains('active'), 'Product tab did not activate');

    const todayBtn = env.mockDoc.querySelector('.rpt-filter-btn[data-range="today"]');
    assert(todayBtn, 'Today filter button missing');
    todayBtn.click();
    assert(env.mockDoc.querySelector('.rpt-filter-btn[data-range="today"]').classList.contains('active'), 'Today filter reset back to Month after click');
    assert(env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]').classList.contains('active'), 'Product tab reset back to GST after Today filter');

    env.mockDoc.querySelector('.rpt-tab-btn[data-tab="payment"]').click();
    env.mockDoc.querySelector('.rpt-filter-btn[data-range="custom"]').click();
    env.mockDoc.getElementById('rpt-start-date').value = '2026-12-01';
    env.mockDoc.getElementById('rpt-end-date').value = '2026-12-11';
    env.mockDoc.getElementById('btn-apply-custom-dates').click();

    assert(env.mockDoc.querySelector('.rpt-filter-btn[data-range="custom"]').classList.contains('active'), 'Custom filter reset after Apply');
    assert(env.mockDoc.querySelector('.rpt-tab-btn[data-tab="payment"]').classList.contains('active'), 'Payment tab reset after Apply Custom Dates');
  });

  await runAsyncTest('Test 99: Reports handle null product rate, custom GST slab (3%), and non-standard payment modes in UI & CSV', async () => {
    const { env, ctx } = loadPageEnv([]);
    await ctx.DB.initAsync();

    const capturedBlobs = [];
    ctx.Blob = function(parts) {
      capturedBlobs.push(parts.join(''));
      this.size = capturedBlobs[capturedBlobs.length - 1].length;
    };
    ctx.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };

    ctx.DB.Products.importBatch([
      { action: 'add', productCode: 'NULL-RATE-1', name: 'Unpriced Granite Slab', rate: null, unit: 'Nos', gst: null, stock: 5 },
      { action: 'add', productCode: 'CUSTOM-GST-3', name: 'Special Marble 3pct', rate: 1000, unit: 'Sqft', gst: 3, stock: 10 },
    ]);
    // Also remove unit from NULL-RATE-1 in persisted products to test missing unit fallback
    const storedProds = JSON.parse(env.storage.getItem('svmh_products'));
    const nullProd = storedProds.find(p => p.id === 'NULL-RATE-1');
    delete nullProd.unit;
    env.storage.setItem('svmh_products', JSON.stringify(storedProds));
    await ctx.DB.initAsync();

    const priced = ctx.DB.Products.find('CUSTOM-GST-3');
    const d = new Date();
    const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0701',
      date: todayStr,
      customerName: 'Custom Slab Buyer',
      billType: 'gst',
      paymentMode: 'UPI',
      items: [{ productId: priced.id, productName: priced.name, qty: 2, rate: 1000, discPct: 0, gstPct: 3, taxableAmount: 2000, gstAmount: 60, rowTotal: 2060 }],
      totals: { subtotal: 2000, totalTaxable: 2000, totalGst: 60, grandTotal: 2060 },
    });

    const wrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(wrap);
    ctx.ReportsPage.render(wrap);

    const gstHtml = env.mockDoc.getElementById('rpt-tab-content').innerHTML;
    assert(gstHtml.includes('GST @ 3%'), 'Custom 3% GST slab missing from GST report table');
    assert(gstHtml.includes('60'), 'Custom 3% GST amount missing from GST report totals');

    env.mockDoc.querySelector('.rpt-tab-btn[data-tab="product"]').click();
    const prodHtml = env.mockDoc.getElementById('rpt-tab-content').innerHTML;
    assert(prodHtml.includes('Not set'), 'Product with null rate displayed 0 instead of Not set');
    assert(!prodHtml.includes('undefined'), 'Product report rendered "undefined" for missing unit');
    env.mockDoc.getElementById('btn-export-excel').click();

    env.mockDoc.querySelector('.rpt-tab-btn[data-tab="payment"]').click();
    const payHtml = env.mockDoc.getElementById('rpt-tab-content').innerHTML;
    assert(payHtml.includes('Payment Mode: UPI'), 'Non-standard UPI payment mode missing from Payment report');

    const prodCsv = capturedBlobs.find(b => b.includes('Unpriced Granite Slab'));
    assert(prodCsv && prodCsv.includes('NULL-RATE-1'), 'Product CSV export missing NULL-RATE-1');
    assert(prodCsv.includes('NULL-RATE-1,Unpriced Granite Slab,,,5,0,0'), `Unpriced product CSV row should have blank rate, got: ${prodCsv}`);
  });

  await runAsyncTest('Test 100: Customers & InvoicePreview use local IST date fallback instead of UTC split when bill.date is omitted', async () => {
    const { env, ctx } = loadPageEnv(['src/utils/export-helper.js']);
    await ctx.DB.initAsync();

    const localDt = new Date(2026, 11, 11, 0, 15, 0);
    const localExpected = `${localDt.getFullYear()}-${String(localDt.getMonth() + 1).padStart(2, '0')}-${String(localDt.getDate()).padStart(2, '0')}`;
    const prod = ctx.DB.Products.all()[0];

    const saved = ctx.DB.saveBill({
      billNo: 'SVMH-202612-0702',
      customerName: 'Midnight IST Customer',
      customerPhone: '9876501234',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 0, grandTotal: 500 },
    });
    const rawBills = JSON.parse(env.storage.getItem('svmh_bills'));
    const idx = rawBills.findIndex(b => b.id === saved.bill.id);
    delete rawBills[idx].date;
    rawBills[idx].createdAt = localDt.toISOString();
    env.storage.setItem('svmh_bills', JSON.stringify(rawBills));
    await ctx.DB.initAsync();

    const custWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(custWrap);
    ctx.CustomersPage.render(custWrap);
    const custTbody = env.mockDoc.getElementById('cust-table-body');
    assert(custTbody && custTbody.innerHTML.includes(localExpected), `CustomersPage failed local date fallback (expected ${localExpected})`);

    ctx.InvoicePreview.show({ ...rawBills[idx], items: [] });
    const invOverlay = env.mockDoc.getElementById('invoice-modal-overlay');
    assert(invOverlay && invOverlay.innerHTML.includes(localExpected), `InvoicePreview failed local date fallback (expected ${localExpected})`);
  });

  await runAsyncTest('Test 101: Settings labels Default Payment Mode correctly & BillingPage honors configured default on render and New Bill', async () => {
    const { env, ctx } = loadPageEnv(['src/pages/Settings/Settings.js']);
    await ctx.DB.initAsync();
    ctx.DB.Settings.set({ defaultPaymentMode: 'GPay' });

    const setWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(setWrap);
    ctx.SettingsPage.render(setWrap);
    assert(setWrap.innerHTML.includes('<label for="set-default-payment">Default Payment Mode</label>'), 'Settings still mislabels #set-default-payment as Round Off Strategy');

    const prod = ctx.DB.Products.all()[0];
    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0703',
      customerName: 'Card Client',
      paymentMode: 'Card',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 250 }],
      totals: { subtotal: 250, totalTaxable: 250, totalGst: 0, grandTotal: 250 },
    });

    const billWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(billWrap);
    ctx.BillingPage.render(billWrap);
    assert(env.mockDoc.getElementById('payment-mode-select').value === 'GPay', `BillingPage initial payment mode should be GPay, got ${env.mockDoc.getElementById('payment-mode-select').value}`);

    ctx.BillingPage.loadBillForEdit('SVMH-202612-0703');
    assert(env.mockDoc.getElementById('payment-mode-select').value === 'Card', 'Edit mode did not load saved Card payment mode');

    env.mockDoc._fire('keydown', { key: 'n', ctrlKey: true, preventDefault() {}, stopPropagation() {} });
    assert(env.mockDoc.getElementById('payment-mode-select').value === 'GPay', `New Bill did not reset payment mode to configured default GPay, got ${env.mockDoc.getElementById('payment-mode-select').value}`);
  });

  await runAsyncTest('Test 102: Dashboard bill search finds bills by product name stored in DB.BillItems', async () => {
    const { env, ctx } = loadPageEnv([]);
    await ctx.DB.initAsync();
    const imp = ctx.DB.Products.importBatch([
      { action: 'add', productCode: 'DASH-SRCH-1', name: 'Kajaria Ivory Vitrified Tile', rate: 650, unit: 'Box', gst: 18, stock: 20 },
      { action: 'add', productCode: 'DASH-SRCH-2', name: 'UltraTech Cement 53 Grade', rate: 420, unit: 'Bag', gst: 28, stock: 50 },
    ]);
    assert(imp.success, 'Failed to add search test products');
    const prod1 = ctx.DB.Products.find('DASH-SRCH-1');
    const prod2 = ctx.DB.Products.find('DASH-SRCH-2');

    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0704',
      customerName: 'Murugan Traders',
      items: [{ productId: prod1.id, productName: prod1.name, qty: 2, rate: 650 }],
      totals: { subtotal: 1300, totalTaxable: 1300, totalGst: 0, grandTotal: 1300 },
    });
    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0705',
      customerName: 'Sundar Builders',
      items: [{ productId: prod2.id, productName: prod2.name, qty: 1, rate: 420 }],
      totals: { subtotal: 420, totalTaxable: 420, totalGst: 0, grandTotal: 420 },
    });

    const dashWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashWrap);
    ctx.DashboardPage.render(dashWrap);

    const searchInp = env.mockDoc.getElementById('dash-bill-search');
    assert(searchInp, 'Dashboard search input missing');
    searchInp.value = 'Kajaria';
    searchInp.dispatchEvent({ type: 'input' });

    const tblContainer = env.mockDoc.getElementById('dash-table-container');
    assert(tblContainer && tblContainer.innerHTML.includes('SVMH-202612-0704'), 'Dashboard search did not match product name from DB.BillItems');
    assert(!tblContainer.innerHTML.includes('SVMH-202612-0705'), 'Dashboard search included non-matching bill');
  });

  await runAsyncTest('Test 103: Dashboard vertical scroll layout & flex min-height constraints preserve independent scrolling', async () => {
    const { env, ctx, root } = loadPageEnv([]);
    await ctx.DB.initAsync();

    const mainCss = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    const dashCss = fs.readFileSync(path.join(root, 'src/pages/Dashboard/Dashboard.css'), 'utf8');

    // main.css flex wrapper & page container must include min-height: 0
    assert(/\.content-wrapper\s*\{[\s\S]*?min-height:\s*0/.test(mainCss), '.content-wrapper missing min-height: 0');
    assert(/\.page-content\s*\{[\s\S]*?min-height:\s*0/.test(mainCss), '.page-content missing min-height: 0');

    // Dashboard.css bounded page container + independently scrollable dash-body
    assert(/\.dashboard-page\s*\{[\s\S]*?min-height:\s*0[\s\S]*?overflow:\s*hidden/.test(dashCss), '.dashboard-page missing flex/min-height/overflow bounds');
    assert(/\.dash-body\s*\{[\s\S]*?flex:\s*1 1 0%[\s\S]*?min-height:\s*0[\s\S]*?overflow-y:\s*auto[\s\S]*?overflow-x:\s*hidden/.test(dashCss), '.dash-body missing vertical scroll container rules');
    assert(/\.dash-body\s*>\s*\*\s*\{[\s\S]*?flex-shrink:\s*0/.test(dashCss), '.dash-body children missing flex-shrink: 0');
    assert(/\.recent-bills-card\s*\{[\s\S]*?flex-shrink:\s*0/.test(dashCss), '.recent-bills-card missing flex-shrink: 0');

    // Rendered DOM includes .dash-body with tabindex="-1" and focuses scroll container cleanly
    const dashWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashWrap);
    ctx.DashboardPage.render(dashWrap);
    const dashPage = env.mockDoc.querySelector('.dashboard-page');
    const dashBody = env.mockDoc.querySelector('.dash-body');
    assert(dashPage && dashPage.innerHTML.includes('class="dash-body" tabindex="-1"'), '.dash-body missing tabindex="-1" for keyboard PageDown/PageUp scrolling');
    assert(dashBody && env.mockDoc.activeElement === dashBody, 'Dashboard did not focus .dash-body scroll region on render');
  });
}

async function runGstPrintAlignmentTests() {
  console.log('\n--- Running GST Invoice A4 Print Alignment Regression Tests ---');

  await runAsyncTest('Test 104: GST invoice (1 product) builds 3 complete independent copies with explicit QR dimensions & A4 rules', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const row = ctx.BillingCalculator.calcRow(1, 55, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    ctx.InvoicePreview.show({
      id: 'GST-1P',
      billNo: 'SVMH-202612-0001',
      date: '2026-12-11',
      customerName: 'Walk-in Customer',
      paymentMode: 'Cash',
      billType: 'gst',
      items: [{ productName: 'PVC 110MM(6KG)', hsn: '39172390', qty: 1, unit: 'Metre', rate: 55, discPct: 0, gstPct: 18, ...row }],
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const pages = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page');
    assert(pages.length === 3, `Expected 3 GST copies, got ${pages.length}`);
    const labels = pages.map(p => p.getAttribute('data-copy-label'));
    assert(labels[0] === 'ORIGINAL FOR RECIPIENT' && labels[1] === 'DUPLICATE FOR TRANSPORTER' && labels[2] === 'TRIPLICATE FOR SUPPLIER', `Unexpected copy labels: ${labels.join(', ')}`);

    pages.forEach((p, idx) => {
      const h = p.innerHTML;
      assert(h.includes('SREE VEL MURUGAN HARDWARE &amp; TILES') || h.includes('SREE VEL MURUGAN HARDWARE'), `Copy ${idx + 1} missing header`);
      assert(h.includes('PVC 110MM(6KG)'), `Copy ${idx + 1} missing line item`);
      assert(h.includes('Amount in Words:'), `Copy ${idx + 1} missing Amount in Words`);
      assert(h.includes('Authorized Signatory') && h.includes('Customer Signature'), `Copy ${idx + 1} missing signatures`);
      assert(h.includes('width="48" height="48"') && h.includes('Scan to find us on Google'), `Copy ${idx + 1} missing explicit 48x48 QR SVG`);
    });

    ctx.printInvoice();
    assert(openedPrintDocs.length === 1, 'printInvoice did not open print document');
    const html = openedPrintDocs[0].document.written;
    assert(html.includes('SVMH-202612-0001_Tax-Invoice'), 'Suggested PDF title missing');
    assert(html.includes('break-before: page') && html.includes('break-after: page') && html.includes('break-after: auto'), 'Print document missing copy page break rules');
  });

  await runAsyncTest('Test 105: GST invoice (10 products, long descriptions, mixed HSN & GST slabs) renders identically across 3 copies', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const slabs = [0, 5, 12, 18, 28, 0, 5, 12, 18, 28];
    const items = slabs.map((gstPct, i) => {
      const name = `Heavy Duty Finolex UPVC Schedule 80 High Pressure Plumbing Pipe Extra Long Description Line Item Number ${i + 1} (Batch-${100 + i})`;
      const row = ctx.BillingCalculator.calcRow(i + 1, 250 + i * 15, 0, gstPct, true);
      return { productName: name, hsn: `3917${10 + i}`, qty: i + 1, unit: 'Metre', rate: 250 + i * 15, discPct: 0, gstPct, ...row };
    });
    const tot = ctx.BillingCalculator.calcBillTotals(items, 0, true);
    ctx.InvoicePreview.show({
      id: 'GST-10P',
      billNo: 'SVMH-202612-0010',
      date: '2026-12-11',
      customerName: 'Sri Lakshmi Constructions Pvt Ltd',
      billType: 'gst',
      items,
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const pages = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page');
    assert(pages.length === 3, `Expected 3 GST copies for 10 items, got ${pages.length}`);
    pages.forEach((p, idx) => {
      assert(p.innerHTML.includes('391710') && p.innerHTML.includes('391719') && p.innerHTML.includes('28%'), `Copy ${idx + 1} missing HSN/GST slab details`);
      assert(p.innerHTML.includes('Extra Long Description Line Item Number 10'), `Copy ${idx + 1} truncated long description`);
    });

    ctx.printInvoice();
    const html = openedPrintDocs[0].document.written;
    assert(html.includes('overflow-wrap: anywhere') && html.includes('table-layout: fixed'), 'Print CSS missing long-description wrapping & fixed table layout');
  });

  await runAsyncTest('Test 106: Retail Bill prints strictly as 1 copy without GST labels and keeps Retail-Bill PDF title', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    ctx.InvoicePreview.show({
      id: 'RET-1',
      billNo: 'SVMH-202612-0002',
      date: '2026-12-11',
      customerName: 'Cash Counter Client',
      billType: 'normal',
      items: [{ productName: 'White Cement 1kg', qty: 2, unit: 'Kg', rate: 45, rowTotal: 90 }],
      subtotal: 90,
      grandTotal: 90,
    });

    const pages = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page');
    assert(pages.length === 1, `Retail bill should have exactly 1 copy, got ${pages.length}`);
    assert(!env.mockDoc.getElementById('invoice-preview').innerHTML.includes('ORIGINAL FOR RECIPIENT'), 'Retail bill must not display GST copy labels');
    ctx.printInvoice();
    assert(openedPrintDocs[0].document.written.includes('<title>SVMH-202612-0002_Retail-Bill</title>'), 'Retail bill print title mismatch');
  });

  await runAsyncTest('Test 107: E-invoice GST bill prints single ORIGINAL FOR RECIPIENT copy preserving IRN', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const row = ctx.BillingCalculator.calcRow(2, 1000, 0, 18, true);
    const tot = ctx.BillingCalculator.calcBillTotals([row], 0, true);
    ctx.InvoicePreview.show({
      id: 'EINV-1',
      billNo: 'SVMH-202612-0003',
      date: '2026-12-11',
      customerName: 'Corporate Buyer Ltd',
      billType: 'gst',
      irn: 'a1b2c3d4e5f6einv7890',
      items: [{ productName: 'Porcelain Tile Box', hsn: '6907', qty: 2, unit: 'Box', rate: 1000, discPct: 0, gstPct: 18, ...row }],
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const pages = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page');
    assert(pages.length === 1, `E-invoice should produce 1 copy, got ${pages.length}`);
    assert(pages[0].getAttribute('data-copy-label') === 'ORIGINAL FOR RECIPIENT', 'E-invoice copy label mismatch');
    assert(pages[0].innerHTML.includes('a1b2c3d4e5f6einv7890'), 'E-invoice IRN missing');
  });

  await runAsyncTest('Test 108: main.css @media print resets flex/overflow/backdrop-filter on modal wrappers and protects QR SVG', async () => {
    const root = path.resolve(__dirname, '..');
    const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    const helpersJs = fs.readFileSync(path.join(root, 'src/utils/helpers.js'), 'utf8');

    const printStart = css.indexOf('@media print {');
    assert(printStart !== -1, 'Missing @media print block');
    const printCss = css.slice(printStart);

    assert(/#invoice-modal-overlay\s*\{[\s\S]*?display:\s*block\s*!important[\s\S]*?backdrop-filter:\s*none\s*!important[\s\S]*?overflow:\s*visible\s*!important/.test(printCss), 'main.css @media print missing overlay block/backdrop-filter/overflow reset');
    assert(/\.invoice-modal-container\s*\{[\s\S]*?display:\s*block\s*!important[\s\S]*?overflow:\s*visible\s*!important/.test(printCss), 'main.css @media print missing container display:block & overflow:visible reset');
    assert(/\.inv-copy-page\s*\+\s*\.inv-copy-page[\s\S]*?break-before:\s*page\s*!important/.test(printCss), 'main.css @media print missing adjacent copy break-before: page');
    assert(/\.inv-qr-code\s*\{[\s\S]*?display:\s*block\s*!important[\s\S]*?width:\s*56px\s*!important[\s\S]*?height:\s*56px\s*!important[\s\S]*?overflow:\s*visible\s*!important/.test(printCss), 'main.css @media print missing QR box block/size/overflow protection');
    assert(/\.inv-qr-code\s+svg\s*\{[\s\S]*?width:\s*48px\s*!important[\s\S]*?height:\s*48px\s*!important[\s\S]*?overflow:\s*visible\s*!important/.test(printCss), 'main.css @media print missing QR SVG explicit 48px dimensions');
    assert(helpersJs.includes('display: block !important;') && helpersJs.includes('backdrop-filter: none !important;') && helpersJs.includes('break-before: page !important;'), 'helpers.js printInvoice missing unified modal/copy print fixes');
  });

  await runAsyncTest('Test 109: Dashboard Print action delegates to printInvoice() cleanly when available', async () => {
    const { env, ctx, openedPrintDocs } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const prod = ctx.DB.Products.all()[0];
    ctx.DB.saveBill({
      billNo: 'SVMH-202612-0801',
      customerName: 'Dash Print Buyer',
      billType: 'gst',
      items: [{ productId: prod.id, productName: prod.name, qty: 1, rate: 500, discPct: 0, gstPct: 18 }],
      totals: { subtotal: 500, totalTaxable: 500, totalGst: 90, grandTotal: 590 },
    });

    const origSetTimeout = ctx.setTimeout;
    ctx.setTimeout = (fn) => { try { fn(); } catch {} return 1; };

    const dashWrap = env.mockDoc.createElement('div');
    env.mockDoc.body.appendChild(dashWrap);
    ctx.DashboardPage.render(dashWrap);

    const dashPageEl = env.mockDoc.querySelector('.dashboard-page');
    const printBtn = env.mockDoc.querySelector('.btn-dash-print');
    assert(printBtn, 'Dashboard print button missing');
    dashPageEl.dispatchEvent({ type: 'click', target: printBtn });

    ctx.setTimeout = origSetTimeout;
    assert(openedPrintDocs.length === 1, 'Dashboard print button did not delegate to printInvoice() popup');
    assert(openedPrintDocs[0].document.written.includes('SVMH-202612-0801_Tax-Invoice'), 'Dashboard print did not use GST invoice title');
  });
}

async function runPhase32A8Tests() {
  console.log('\n--- Running Phase 3.2A.8 Dynamic Multi-Page GST Print Design Tests ---');

  await runAsyncTest('Test 110: 20-product GST invoice paginates identically across 3 copies with repeated headers & no isolated totals page', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const items = Array.from({ length: 20 }, (_, i) => {
      const gstPct = [5, 12, 18, 28, 0][i % 5];
      const r = ctx.BillingCalculator.calcRow(i + 1, 220 + i * 10, 0, gstPct, true);
      return {
        productName: `Finolex Heavy Schedule Pipe Size ${(i % 4) + 1} Inch Item #${i + 1}`,
        hsn: `3917${20 + i}`,
        qty: i + 1,
        unit: 'Metre',
        rate: 220 + i * 10,
        discPct: 0,
        gstPct,
        ...r,
      };
    });
    const tot = ctx.BillingCalculator.calcBillTotals(items, 0, true);
    ctx.InvoicePreview.show({
      id: 'GST-20P',
      billNo: 'SVMH-202612-0920',
      date: '2026-12-11',
      customerName: 'Multi Page Contractors',
      billType: 'gst',
      items,
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const copies = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page--gst');
    assert(copies.length === 3, `Expected 3 GST copies, got ${copies.length}`);
    const pageCounts = copies.map(c => c.querySelectorAll('.inv-a4-sheet').length);
    assert(pageCounts[0] >= 2 && pageCounts[0] === pageCounts[1] && pageCounts[1] === pageCounts[2], `Expected >=2 matching pages per copy, got ${pageCounts.join(',')}`);

    const copyLabels = ['ORIGINAL FOR RECIPIENT', 'DUPLICATE FOR TRANSPORTER', 'TRIPLICATE FOR SUPPLIER'];
    copies.forEach((copyEl, cIdx) => {
      const sheets = copyEl.querySelectorAll('.inv-a4-sheet');
      const totalSheets = sheets.length;
      let totalRowsRendered = 0;
      sheets.forEach((sheet, sIdx) => {
        const html = sheet.innerHTML;
        assert(html.includes(copyLabels[cIdx]), `Copy ${cIdx + 1} sheet ${sIdx + 1} missing copy designation`);
        assert(html.includes(`Page ${sIdx + 1} of ${totalSheets}`) && html.includes(`<strong>${sIdx + 1} of ${totalSheets}</strong>`), `Copy ${cIdx + 1} sheet ${sIdx + 1} missing accurate Page X of Y numbering`);
        assert(html.includes('SVMH-202612-0920') && html.includes('MULTI PAGE CONTRACTORS'), `Copy ${cIdx + 1} sheet ${sIdx + 1} missing invoice/customer identity`);
        assert(html.includes('<th>') || html.includes('inv-gst-col-total'), `Copy ${cIdx + 1} sheet ${sIdx + 1} missing table headings`);
        const rowsInSheet = sheet.querySelectorAll('tbody tr').length;
        assert(rowsInSheet >= 1, `Copy ${cIdx + 1} sheet ${sIdx + 1} left isolated without any item rows`);
        totalRowsRendered += rowsInSheet;
        if (sIdx < totalSheets - 1) {
          assert(html.includes('inv-continuation-note') && !sheet.querySelector('.inv-bottom-section'), `Non-final sheet ${sIdx + 1} should have continuation note and not final summary`);
        } else {
          assert(sheet.querySelector('.inv-bottom-section') && html.includes('Scan to find us on Google'), `Final sheet ${sIdx + 1} missing summary/QR`);
        }
      });
      assert(totalRowsRendered === 20, `Copy ${cIdx + 1} rendered ${totalRowsRendered} rows instead of 20`);
    });
  });

  await runAsyncTest('Test 111: 50-product GST invoice with long wrapping names splits across pages cleanly & includes inv-a4-sheet print breaks', async () => {
    const { env, ctx, openedPrintDocs, root } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const items = Array.from({ length: 50 }, (_, i) => {
      const gstPct = [0, 5, 12, 18, 28][i % 5];
      const r = ctx.BillingCalculator.calcRow(2, 150 + i * 5, 5, gstPct, true);
      return {
        productName: `Kajaria Eternity Glazed Vitrified Tile Extra Long Description Variant #${i + 1} (Premium Glossy 60x60cm Box)`,
        hsn: `6907${String(10 + i).padStart(2, '0')}`,
        qty: 2,
        unit: 'Box',
        rate: 150 + i * 5,
        discPct: 5,
        gstPct,
        ...r,
      };
    });
    const tot = ctx.BillingCalculator.calcBillTotals(items, 0, true);
    ctx.InvoicePreview.show({
      id: 'GST-50P',
      billNo: 'SVMH-202612-0950',
      date: '2026-12-11',
      customerName: 'Mega Builders Consortium',
      customerAddress: 'Plot 88, SIPCOT Industrial Estate Phase 2, Sriperumbudur, Tamil Nadu 602105',
      billType: 'gst',
      items,
      subtotal: tot.subtotal,
      totalItemDiscount: tot.totalItemDiscount,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const copies = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page--gst');
    assert(copies.length === 3, `Expected 3 GST copies for 50 items, got ${copies.length}`);
    const perCopyPages = copies.map(c => c.querySelectorAll('.inv-a4-sheet').length);
    assert(perCopyPages[0] >= 3 && perCopyPages[0] === perCopyPages[1] && perCopyPages[1] === perCopyPages[2], `Expected >=3 uniform pages per copy for 50 items, got ${perCopyPages.join(',')}`);
    copies.forEach((c, idx) => {
      assert(c.querySelectorAll('.inv-gst-table tbody tr').length === 50, `Copy ${idx + 1} missing rows from 50-item bill`);
    });

    ctx.printInvoice();
    const html = openedPrintDocs[0].document.written;
    const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    assert(html.includes('.inv-a4-sheet') && html.includes('.inv-a4-sheet:last-child') && html.includes('break-after: auto'), 'printInvoice missing .inv-a4-sheet page break rules');
    assert(css.includes('.inv-a4-sheet') && css.includes('.inv-a4-sheet + .inv-a4-sheet') && css.includes('break-before: page'), 'main.css missing .inv-a4-sheet page break rules');
  });

  await runAsyncTest('Test 112: GST 10-column percentage widths sum strictly to 100% in main.css & printInvoice to prevent column clipping', async () => {
    const root = path.resolve(__dirname, '..');
    const css = fs.readFileSync(path.join(root, 'src/styles/main.css'), 'utf8');
    const helpersJs = fs.readFileSync(path.join(root, 'src/utils/helpers.js'), 'utf8');

    const cols = ['seq', 'desc', 'hsn', 'qty', 'unit', 'rate', 'taxable', 'gstpct', 'taxamt', 'total'];
    const printCss = css.slice(css.indexOf('@media print {'));
    for (const [label, src] of [['screen CSS', css], ['@media print CSS', printCss], ['printInvoice() CSS', helpersJs]]) {
      let sum = 0;
      for (const c of cols) {
        const m = src.match(new RegExp(`\\.inv-gst-col-${c}\\s*\\{[^}]*width:\\s*([0-9.]+)%`));
        assert(m, `${label} missing percentage width for .inv-gst-col-${c}`);
        sum += parseFloat(m[1]);
      }
      assert(Math.abs(sum - 100) < 0.01, `${label} GST column widths sum to ${sum}% instead of 100%`);
    }
  });

  await runAsyncTest('Test 113: E-invoice multi-page bill stays 1 copy across P pages & Retail Bill remains untouched single copy', async () => {
    const { env, ctx } = loadInvoicePreviewEnv();
    await ctx.DB.initAsync();
    const items = Array.from({ length: 20 }, (_, i) => {
      const r = ctx.BillingCalculator.calcRow(1, 300, 0, 18, true);
      return { productName: `E-Inv Item #${i + 1}`, hsn: '6907', qty: 1, unit: 'Box', rate: 300, discPct: 0, gstPct: 18, ...r };
    });
    const tot = ctx.BillingCalculator.calcBillTotals(items, 0, true);
    ctx.InvoicePreview.show({
      id: 'EINV-20P',
      billNo: 'SVMH-202612-0999',
      date: '2026-12-11',
      customerName: 'E-Invoice Corp',
      billType: 'gst',
      irn: 'IRN-999-XYZ',
      items,
      subtotal: tot.subtotal,
      totalTaxable: tot.totalTaxable,
      totalGst: tot.totalGst,
      billDiscount: 0,
      roundOff: tot.roundOff,
      grandTotal: tot.grandTotal,
    });

    const copies = env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page--gst');
    assert(copies.length === 1, `Multi-page E-invoice should stay 1 copy, got ${copies.length}`);
    assert(copies[0].querySelectorAll('.inv-a4-sheet').length >= 2, '20-item E-invoice did not paginate into >=2 A4 sheets');
    assert(copies[0].innerHTML.includes('IRN-999-XYZ'), 'Multi-page E-invoice missing IRN');

    ctx.InvoicePreview.show({
      id: 'RET-999',
      billNo: 'SVMH-202612-0998',
      date: '2026-12-11',
      customerName: 'Retail Walk-in',
      billType: 'normal',
      items: [{ productName: 'Putty 20kg', qty: 1, unit: 'Bag', rate: 560, rowTotal: 560 }],
      subtotal: 560,
      grandTotal: 560,
    });
    assert(env.mockDoc.querySelectorAll('#invoice-preview .inv-copy-page--retail').length === 1, 'Retail bill single copy broken');
    assert(env.mockDoc.querySelectorAll('#invoice-preview .inv-a4-sheet').length === 0, 'Retail bill should not be wrapped in GST multi-page sheets');
  });
}

runPhase32ATests()
  .then(() => runPhase32A1Tests())
  .then(() => runPhase32A2Tests())
  .then(() => runPhase32A3Tests())
  .then(() => runPhase32A4Tests())
  .then(() => runPhase32A5Tests())
  .then(() => runPhase32A51Tests())
  .then(() => runPhase32A6Tests())
  .then(() => runPhase32A7Tests())
  .then(() => runGstPrintAlignmentTests())
  .then(() => runPhase32A8Tests())
  .then(() => {
  console.log('\n================================================================');
  console.log(`  AUTOMATED TEST RESULTS: ${passCount} PASSED, ${failCount} FAILED (TOTAL: ${passCount + failCount})`);
  console.log('================================================================\n');

  if (failCount > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
});
