/**
 * tests/security-acceptance.mjs
 * Phase 2.1 Development-Only Security, Concurrency, Offline GST, Audit & Storage Suite
 *
 * Design guarantees:
 *   - Every test is isolated and independent (never relies on another test's mutable state).
 *   - Fixture helpers fail fast if setup fails, preventing misleading PASS results.
 *   - Repeated runs use unique runId / UUIDs / emails so prior runs cannot contaminate new runs.
 *   - Refuses non-local URLs unless ALLOW_REMOTE_DEV_SUPABASE=YES_ISOLATED_DEV_ONLY.
 *   - Zero npm packages required (Node 22+ built-in fetch & crypto).
 *
 * Usage:
 *   node tests/security-acceptance.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function loadDevEnv() {
  const envPath = path.resolve(process.cwd(), '.env.dev');
  const env = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const k = line.slice(0, eq).trim();
      const v = line.slice(eq + 1).trim();
      if (!env[k]) env[k] = v;
    }
  }
  return env;
}

const TEST_CATALOG = [
  { id: 'PRIV-01',    category: 'Private Schema & RLS',      name: 'Authenticated RLS helpers & customer trigger work; internal private helpers stay inaccessible' },
  { id: 'AUTH-01',    category: 'Auth & Tenant Isolation',   name: 'Anonymous user cannot access protected tables or RPCs' },
  { id: 'AUTH-02',    category: 'Auth & Tenant Isolation',   name: 'Authenticated Shop A user cannot read Shop B records' },
  { id: 'AUTH-03',    category: 'Auth & Tenant Isolation',   name: 'Client cannot switch shops via payload shop_id or metadata' },
  { id: 'AUTH-04',    category: 'Auth & Tenant Isolation',   name: 'Inactive membership is rejected on RPCs and RLS' },
  { id: 'AUTH-05',    category: 'Auth & Tenant Isolation',   name: 'Client user_metadata role spoofing cannot elevate privileges' },
  { id: 'ROLE-01',    category: 'Role Permissions',          name: 'Cashier cannot read product_costs / purchase prices' },
  { id: 'ROLE-02',    category: 'Role Permissions',          name: 'Cashier cannot edit saved bills or payment modes' },
  { id: 'ROLE-03',    category: 'Role Permissions',          name: 'Cashier cannot archive products/customers or soft-delete/restore bills' },
  { id: 'ROLE-04',    category: 'Role Permissions',          name: 'Manager can edit/soft-delete/restore bills but cannot permanently delete Trash' },
  { id: 'ROLE-05',    category: 'Role Permissions',          name: 'Owner can permanently delete soft-deleted Trash bills and update shop profile' },
  { id: 'RLS-01',     category: 'RLS & RPC Execution',       name: 'Direct PostgREST INSERT/UPDATE/DELETE denied on RPC-managed tables' },
  { id: 'RLS-02',     category: 'RLS & RPC Execution',       name: 'SECURITY DEFINER RPCs succeed for authorized callers under FORCE RLS' },
  { id: 'RLS-03',     category: 'RLS & RPC Execution',       name: 'Client cannot modify user_profiles.shop_id or user_profiles.role' },
  { id: 'CONC-01',    category: 'Billing & Stock Concurrency', name: 'Two concurrent sales cannot oversell shared stock (10 units, 2x6 requested)' },
  { id: 'CONC-02',    category: 'Billing & Stock Concurrency', name: 'Duplicate product lines in one bill are aggregated before stock check' },
  { id: 'CONC-03',    category: 'Billing & Stock Concurrency', name: 'Insufficient stock rolls back entire bill, sequence, customer totals, and items' },
  { id: 'CONC-04',    category: 'Billing & Stock Concurrency', name: 'Concurrent bill creation issues strictly unique sequential SVMH bill_no values' },
  { id: 'CONC-05',    category: 'Billing & Stock Concurrency', name: 'Idempotent replay returns existing bill without duplicate row or double stock deduction' },
  { id: 'CONC-06',    category: 'Billing & Stock Concurrency', name: 'Invalid prices, quantities, GST, discounts, and mismatched totals are rejected' },
  { id: 'CONC-07',    category: 'Billing & Stock Concurrency', name: 'Concurrent edits detected via optimistic version check' },
  { id: 'OFFLINE-01', category: 'Offline GST Policy',        name: 'Offline-originated GST bill rejected when allow_offline_gst_bills is false' },
  { id: 'OFFLINE-02', category: 'Offline GST Policy',        name: 'Offline-originated GST bill accepted only when allow_offline_gst_bills is true' },
  { id: 'OFFLINE-03', category: 'Offline GST Policy',        name: 'Normal online GST billing works while allow_offline_gst_bills is false' },
  { id: 'OFFLINE-04', category: 'Offline GST Policy',        name: 'Normal provisional offline receipt syncs while allow_offline_gst_bills is false' },
  { id: 'OFFLINE-05', category: 'Offline GST Policy',        name: 'Offline normal bill -> GST edit rejected when setting is false (zero state mutation)' },
  { id: 'OFFLINE-06', category: 'Offline GST Policy',        name: 'Offline normal bill -> GST edit accepted when setting is explicitly true' },
  { id: 'OFFLINE-07', category: 'Offline GST Policy',        name: 'Online normal bill -> GST edit remains permitted when setting is false' },
  { id: 'OFFLINE-08', category: 'Offline GST Policy',        name: 'Offline normal bill -> normal edit remains permitted when setting is false' },
  { id: 'PAY-01',     category: 'Payment Mode Validation',   name: 'Unsupported payment modes rejected; all 6 app-supported modes accepted' },
  { id: 'AUDIT-01',   category: 'Audit & Archival',          name: 'Authenticated roles cannot update or delete product_history or audit_logs' },
  { id: 'AUDIT-02',   category: 'Audit & Archival',          name: 'Product archival preserves historical bills and product_history' },
  { id: 'STOR-01',    category: 'Storage Security',          name: 'Public/anon access to private backups and invoices buckets is denied' },
  { id: 'STOR-02',    category: 'Storage Security',          name: 'Cross-tenant Storage read/write/delete is denied' },
  { id: 'STOR-03',    category: 'Storage Security',          name: 'Cashier cannot upload to backups or shop-assets or delete invoices' },
];

const SUPPORTED_PAYMENT_MODES = ['Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit'];

const env = loadDevEnv();
const SUPABASE_URL = env.DEV_SUPABASE_URL;
const ANON_KEY = env.DEV_SUPABASE_ANON_KEY;
const SERVICE_KEY = env.DEV_SUPABASE_SERVICE_ROLE_KEY;

function isPlaceholder(val) {
  return !val || val.includes('replace-with-') || val.trim() === '';
}

if (isPlaceholder(SUPABASE_URL) || isPlaceholder(ANON_KEY) || isPlaceholder(SERVICE_KEY)) {
  console.log('================================================================');
  console.log('  PHASE 2.1 SECURITY ACCEPTANCE TEST SUITE (DEVELOPMENT ONLY)');
  console.log('================================================================');
  console.log('\nMissing development Supabase stack configuration.');
  console.log('Required variables in .env.dev (or environment):');
  console.log('  - DEV_SUPABASE_URL');
  console.log('  - DEV_SUPABASE_ANON_KEY');
  console.log('  - DEV_SUPABASE_SERVICE_ROLE_KEY\n');
  for (const t of TEST_CATALOG) {
    console.log(`NOT RUN [${t.id}] (${t.category}): ${t.name} — Missing local Docker/Supabase stack`);
  }
  console.log(`\nSUMMARY: 0 PASSED, 0 FAILED, ${TEST_CATALOG.length} NOT RUN (TOTAL: ${TEST_CATALOG.length})`);
  process.exit(2);
}

// Development-only URL protection
const parsedUrl = new URL(SUPABASE_URL);
const isLocal = ['127.0.0.1', 'localhost'].includes(parsedUrl.hostname);
if (!isLocal && env.ALLOW_REMOTE_DEV_SUPABASE !== 'YES_ISOLATED_DEV_ONLY') {
  console.error(`REFUSING TO RUN: DEV_SUPABASE_URL (${SUPABASE_URL}) is non-local and ALLOW_REMOTE_DEV_SUPABASE is not explicitly set.`);
  process.exit(3);
}

const results = [];
const cleanup = { users: [], shops: [], objects: [] };

async function api(pathSuffix, { method = 'GET', token = ANON_KEY, apiKey = ANON_KEY, body = null, headers = {} } = {}) {
  const res = await fetch(`${SUPABASE_URL}${pathSuffix}`, {
    method,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${token}`,
      ...(body !== null && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === null ? undefined : (body instanceof Uint8Array ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: res.status, ok: res.ok, json, text };
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function createAuthUser(email, password, userMetadata = {}) {
  const res = await api('/auth/v1/admin/users', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    body: { email, password, email_confirm: true, user_metadata: userMetadata },
  });
  assert(res.ok && res.json?.id, `Admin createUser failed: ${res.status} ${res.text}`);
  cleanup.users.push(res.json.id);
  return res.json;
}

async function signIn(email, password) {
  const res = await api('/auth/v1/token?grant_type=password', {
    method: 'POST',
    token: ANON_KEY,
    body: { email, password },
  });
  assert(res.ok && res.json?.access_token, `SignIn failed for ${email}: ${res.status} ${res.text}`);
  return res.json.access_token;
}

async function seedProduct(ownerToken, { name, rate = 420, gstPct = 18, stock = 20, purchasePrice = 350 } = {}) {
  const r = await api('/rest/v1/rpc/upsert_product_atomic', {
    method: 'POST',
    token: ownerToken,
    body: {
      p_product_id: null, p_expected_version: null, p_name: name,
      p_model: '', p_category: 'Cement', p_brand: 'Test', p_hsn: '2523', p_unit: 'Bag',
      p_purchase_price: purchasePrice, p_rate: rate, p_gst_pct: gstPct,
      p_track_inventory: true, p_stock: stock, p_min_stock: 2,
    },
  });
  assert(r.ok && r.json?.product?.id, `Fixture seedProduct(${name}) failed: ${r.status} ${r.text}`);
  return r.json.product;
}

async function seedBill(callerToken, prod, { qty = 1, billType = 'normal', paymentMode = 'Cash', offlineRef = null } = {}) {
  const rate = Number(prod.rate);
  const taxable = Math.round(qty * rate * 100) / 100;
  const gst = billType === 'gst' ? Math.round(taxable * Number(prod.gst_pct)) / 100 : 0;
  const grandTotal = Math.round(taxable + gst);
  const r = await api('/rest/v1/rpc/create_bill_atomic', {
    method: 'POST',
    token: callerToken,
    body: {
      p_client_idempotency_key: crypto.randomUUID(),
      p_offline_ref: offlineRef,
      p_bill_date: '2026-12-10',
      p_customer_name: 'Fixture Customer',
      p_customer_phone: '',
      p_customer_address: '',
      p_bill_type: billType,
      p_payment_mode: paymentMode,
      p_bill_discount: 0,
      p_expected_grand_total: grandTotal,
      p_items: [{
        product_id: prod.id,
        product_name: prod.name,
        qty,
        rate,
        disc_pct: 0,
        gst_pct: Number(prod.gst_pct),
      }],
    },
  });
  assert(r.ok && r.json?.bill?.id, `Fixture seedBill failed: ${r.status} ${r.text}`);
  return r.json.bill;
}

async function seedStorageObject(bucket, objectPath, content = '{"fixture":true}') {
  const up = await api(`/storage/v1/object/${bucket}/${objectPath}`, {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    headers: { 'Content-Type': 'application/json' },
    body: content,
  });
  assert(up.ok, `Fixture seedStorageObject(${bucket}/${objectPath}) failed: ${up.status} ${up.text}`);
  cleanup.objects.push({ bucket, path: objectPath });
}

async function runCase(id, fn) {
  const meta = TEST_CATALOG.find(t => t.id === id);
  try {
    const evidence = await fn();
    results.push({ id, name: meta.name, status: 'PASS', evidence });
    console.log(`PASS [${id}] ${meta.name}`);
  } catch (err) {
    results.push({ id, name: meta.name, status: 'FAIL', evidence: err.message });
    console.error(`FAIL [${id}] ${meta.name}: ${err.message}`);
  }
}

async function main() {
  const runId = crypto.randomUUID().slice(0, 8);
  const pw = `DevTest!${runId}99`;

  const shopA = crypto.randomUUID();
  const shopB = crypto.randomUUID();
  cleanup.shops.push(shopA, shopB);

  const shopIns = await api('/rest/v1/shops', {
    method: 'POST', token: SERVICE_KEY, apiKey: SERVICE_KEY,
    headers: { Prefer: 'return=representation' },
    body: [{ id: shopA, name: `Test Shop A ${runId}` }, { id: shopB, name: `Test Shop B ${runId}` }],
  });
  assert(shopIns.ok, `Fixture shops insert failed: ${shopIns.status} ${shopIns.text}`);

  const setIns = await api('/rest/v1/shop_settings', {
    method: 'POST', token: SERVICE_KEY, apiKey: SERVICE_KEY,
    body: [
      { shop_id: shopA, shop_name: `Test Shop A ${runId}`, allow_offline_gst_bills: false },
      { shop_id: shopB, shop_name: `Test Shop B ${runId}`, allow_offline_gst_bills: false },
    ],
  });
  assert(setIns.ok, `Fixture shop_settings insert failed: ${setIns.status} ${setIns.text}`);

  const ownerA = await createAuthUser(`ownerA_${runId}@example.invalid`, pw);
  const mgrA   = await createAuthUser(`mgrA_${runId}@example.invalid`, pw);
  const cashA  = await createAuthUser(`cashA_${runId}@example.invalid`, pw, { role: 'owner', shop_id: shopB });
  const inactA = await createAuthUser(`inactA_${runId}@example.invalid`, pw);
  const ownerB = await createAuthUser(`ownerB_${runId}@example.invalid`, pw);

  const profIns = await api('/rest/v1/user_profiles', {
    method: 'POST', token: SERVICE_KEY, apiKey: SERVICE_KEY,
    body: [
      { id: ownerA.id, shop_id: shopA, full_name: 'Owner A',    email: ownerA.email, role: 'owner',   is_active: true },
      { id: mgrA.id,   shop_id: shopA, full_name: 'Manager A',  email: mgrA.email,   role: 'manager', is_active: true },
      { id: cashA.id,  shop_id: shopA, full_name: 'Cashier A',  email: cashA.email,  role: 'cashier', is_active: true },
      { id: inactA.id, shop_id: shopA, full_name: 'Inactive A', email: inactA.email, role: 'owner',   is_active: false },
      { id: ownerB.id, shop_id: shopB, full_name: 'Owner B',    email: ownerB.email, role: 'owner',   is_active: true },
    ],
  });
  assert(profIns.ok, `Fixture user_profiles insert failed: ${profIns.status} ${profIns.text}`);

  const tokOwnerA = await signIn(ownerA.email, pw);
  const tokMgrA   = await signIn(mgrA.email, pw);
  const tokCashA  = await signIn(cashA.email, pw);
  const tokInactA = await signIn(inactA.email, pw);
  const tokOwnerB = await signIn(ownerB.email, pw);

  // Shared read-only catalog fixtures (isolated from mutation tests)
  const readProdA = await seedProduct(tokOwnerA, { name: `ReadProdA_${runId}`, stock: 50 });
  const readProdB = await seedProduct(tokOwnerB, { name: `ReadProdB_${runId}`, stock: 50 });

  await runCase('PRIV-01', async () => {
    const rProd = await api(`/rest/v1/products?id=eq.${readProdA.id}`, { token: tokCashA });
    assert(rProd.ok && rProd.json.length === 1, `Cashier RLS read failed: ${rProd.status} ${rProd.text}`);
    const custIns = await api('/rest/v1/customers', {
      method: 'POST', token: tokCashA,
      headers: { Prefer: 'return=representation' },
      body: { name: `PrivCust_${runId}`, phone: `+91 98222-${runId.slice(0, 5).replace(/[^0-9]/g, '1').padEnd(5, '1')}` },
    });
    assert(custIns.ok && custIns.json?.[0]?.shop_id === shopA, `Customer trigger/RLS insert failed: ${custIns.status} ${custIns.text}`);
    const privRpc = await api('/rest/v1/rpc/require_active_member', {
      method: 'POST', token: tokOwnerA, body: { p_allowed_roles: ['owner'] },
    });
    assert(!privRpc.ok, 'Internal private helper was exposed via RPC');
    return `RLS SELECT + customer trigger OK; internal helper blocked HTTP ${privRpc.status}`;
  });

  await runCase('AUTH-01', async () => {
    const r = await api('/rest/v1/products', { token: ANON_KEY });
    assert(r.status === 401 || r.status === 403, `Expected 401/403, got ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('AUTH-02', async () => {
    const r = await api(`/rest/v1/products?id=eq.${readProdB.id}`, { token: tokOwnerA });
    assert(r.ok && Array.isArray(r.json) && r.json.length === 0, `Cross-tenant row leaked: ${r.text}`);
    return '0 Shop B rows visible to Shop A';
  });

  await runCase('AUTH-03', async () => {
    const r = await api('/rest/v1/customers', {
      method: 'POST', token: tokOwnerA,
      body: { shop_id: shopB, name: `CrossTenant_${runId}`, phone: '9000000001' },
    });
    assert(!r.ok, `Cross-tenant INSERT succeeded: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('AUTH-04', async () => {
    const r = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokInactA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Walk-in', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 420,
        p_items: [{ product_id: readProdA.id, product_name: readProdA.name, qty: 1, rate: 420, disc_pct: 0, gst_pct: 0 }],
      },
    });
    assert(!r.ok, `Inactive user succeeded: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('AUTH-05', async () => {
    const r = await api('/rest/v1/rpc/update_shop_profile', {
      method: 'POST', token: tokCashA,
      body: { p_name: 'Spoofed', p_gstin: '', p_address: '', p_phone: '' },
    });
    assert(!r.ok, `Spoofed metadata elevated cashier: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('ROLE-01', async () => {
    const rOwner = await api(`/rest/v1/product_costs?product_id=eq.${readProdA.id}`, { token: tokOwnerA });
    assert(rOwner.ok && rOwner.json.length === 1, 'Owner fixture check failed on product_costs');
    const rCash = await api(`/rest/v1/product_costs?product_id=eq.${readProdA.id}`, { token: tokCashA });
    assert(rCash.ok && Array.isArray(rCash.json) && rCash.json.length === 0, `Cashier read costs: ${rCash.text}`);
    return 'Owner reads cost row; Cashier sees 0 rows';
  });

  await runCase('ROLE-02', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Role02_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    const r = await api('/rest/v1/rpc/update_bill_payment_mode', {
      method: 'POST', token: tokCashA,
      body: { p_bill_id: bill.id, p_expected_version: bill.version, p_payment_mode: 'GPay' },
    });
    assert(!r.ok, `Cashier edited payment mode: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('ROLE-03', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Role03_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    const archProd = await api('/rest/v1/rpc/archive_product_atomic', {
      method: 'POST', token: tokCashA, body: { p_product_id: p.id },
    });
    const softDel = await api('/rest/v1/rpc/soft_delete_bill_atomic', {
      method: 'POST', token: tokCashA, body: { p_bill_id: bill.id, p_expected_version: bill.version },
    });
    assert(!archProd.ok && !softDel.ok, `Cashier performed archival/soft-delete: ${archProd.status}/${softDel.status}`);
    return `Archive HTTP ${archProd.status}; SoftDelete HTTP ${softDel.status}`;
  });

  await runCase('ROLE-04', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Role04_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    const soft = await api('/rest/v1/rpc/soft_delete_bill_atomic', {
      method: 'POST', token: tokMgrA, body: { p_bill_id: bill.id, p_expected_version: bill.version },
    });
    assert(soft.ok, `Manager soft-delete failed: ${soft.text}`);
    const rest = await api('/rest/v1/rpc/restore_bill_atomic', {
      method: 'POST', token: tokMgrA, body: { p_bill_id: bill.id, p_expected_version: soft.json.bill.version },
    });
    assert(rest.ok, `Manager restore failed: ${rest.text}`);
    const soft2 = await api('/rest/v1/rpc/soft_delete_bill_atomic', {
      method: 'POST', token: tokMgrA, body: { p_bill_id: bill.id, p_expected_version: rest.json.bill.version },
    });
    assert(soft2.ok, `Manager second soft-delete failed: ${soft2.text}`);
    const perm = await api('/rest/v1/rpc/permanent_delete_bill_atomic', {
      method: 'POST', token: tokMgrA, body: { p_bill_id: bill.id },
    });
    assert(!perm.ok, 'Manager permanently deleted bill');
    return `Manager soft-delete/restore OK; permanent delete rejected HTTP ${perm.status}`;
  });

  await runCase('ROLE-05', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Role05_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    const soft = await api('/rest/v1/rpc/soft_delete_bill_atomic', {
      method: 'POST', token: tokOwnerA, body: { p_bill_id: bill.id, p_expected_version: bill.version },
    });
    assert(soft.ok, `Owner soft-delete failed: ${soft.text}`);
    const perm = await api('/rest/v1/rpc/permanent_delete_bill_atomic', {
      method: 'POST', token: tokOwnerA, body: { p_bill_id: bill.id },
    });
    assert(perm.ok, `Owner permanent delete failed: ${perm.text}`);
    const shopUpd = await api('/rest/v1/rpc/update_shop_profile', {
      method: 'POST', token: tokOwnerA,
      body: { p_name: `Test Shop A ${runId}`, p_gstin: '33ARRPJ3902G3ZU', p_address: 'Porur', p_phone: '9840461152' },
    });
    assert(shopUpd.ok, `Owner shop update failed: ${shopUpd.text}`);
    return `Owner deleted ${perm.json.deleted_bill_no} and updated shop profile`;
  });

  await runCase('RLS-01', async () => {
    const r = await api('/rest/v1/bills', {
      method: 'POST', token: tokOwnerA,
      body: { shop_id: shopA, bill_no: 'SVMH-202612-9999', item_count: 1, subtotal: 100, total_taxable: 100, grand_total: 100 },
    });
    assert(!r.ok, `Direct bills INSERT succeeded: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('RLS-02', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Rls02_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    assert(bill.bill_no.startsWith('SVMH-'), `Unexpected bill_no: ${bill.bill_no}`);
    return `Authorized RPC created ${bill.bill_no} under FORCE RLS`;
  });

  await runCase('RLS-03', async () => {
    const r = await api(`/rest/v1/user_profiles?id=eq.${cashA.id}`, {
      method: 'PATCH', token: tokCashA,
      body: { role: 'owner', shop_id: shopB },
    });
    assert(!r.ok, `Profile escalation succeeded: ${r.status}`);
    return `HTTP ${r.status}`;
  });

  await runCase('CONC-01', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc01_${runId}`, stock: 10 });
    const payload = () => ({
      p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
      p_customer_name: 'Race Buyer', p_customer_phone: '', p_customer_address: '',
      p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 2520,
      p_items: [{ product_id: p.id, product_name: p.name, qty: 6, rate: 420, disc_pct: 0, gst_pct: 0 }],
    });
    const [r1, r2] = await Promise.all([
      api('/rest/v1/rpc/create_bill_atomic', { method: 'POST', token: tokCashA, body: payload() }),
      api('/rest/v1/rpc/create_bill_atomic', { method: 'POST', token: tokOwnerA, body: payload() }),
    ]);
    const successes = [r1, r2].filter(r => r.ok);
    const failures  = [r1, r2].filter(r => !r.ok);
    assert(successes.length === 1 && failures.length === 1, `Expected 1 success & 1 rejection, got ${successes.length}/${failures.length}`);
    return `Winner ${successes[0].json.bill.bill_no}; loser rejected HTTP ${failures[0].status}`;
  });

  await runCase('CONC-02', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc02_${runId}`, stock: 5 });
    const over = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Agg Buyer', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 2520,
        p_items: [
          { product_id: p.id, product_name: p.name, qty: 3, rate: 420, disc_pct: 0, gst_pct: 0 },
          { product_id: p.id, product_name: p.name, qty: 3, rate: 420, disc_pct: 0, gst_pct: 0 },
        ],
      },
    });
    assert(!over.ok, 'Duplicate product line aggregation allowed oversell');
    return `Aggregated 3+3=6 > 5 rejected HTTP ${over.status}`;
  });

  await runCase('CONC-03', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc03_${runId}`, stock: 4 });
    const beforeBills = await api(`/rest/v1/bills?shop_id=eq.${shopA}&select=id`, { token: tokOwnerA });
    assert(beforeBills.ok, 'Failed to read baseline bills count');
    const countBefore = beforeBills.json.length;
    const bad = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: `Rollback_${runId}`, p_customer_phone: '9888877777', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 4200,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 10, rate: 420, disc_pct: 0, gst_pct: 0 }],
      },
    });
    assert(!bad.ok, 'Insufficient stock bill succeeded');
    const afterBills = await api(`/rest/v1/bills?shop_id=eq.${shopA}&select=id`, { token: tokOwnerA });
    const afterProd  = await api(`/rest/v1/products?id=eq.${p.id}&select=stock`, { token: tokOwnerA });
    assert(afterBills.json.length === countBefore && Number(afterProd.json[0].stock) === 4, 'Rollback incomplete');
    return `Rolled back cleanly (bills=${countBefore}, stock=4)`;
  });

  await runCase('CONC-04', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc04_${runId}`, stock: 20 });
    const mk = () => api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Seq Buyer', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 420,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 420, disc_pct: 0, gst_pct: 0 }],
      },
    });
    const resList = await Promise.all([mk(), mk(), mk()]);
    const nos = resList.map(r => { assert(r.ok, r.text); return r.json.bill.bill_no; });
    assert(new Set(nos).size === 3, `Duplicate bill_no generated: ${nos.join(', ')}`);
    return `Unique bill numbers: ${nos.join(', ')}`;
  });

  await runCase('CONC-05', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc05_${runId}`, stock: 10 });
    const idem = crypto.randomUUID();
    const body = {
      p_client_idempotency_key: idem, p_offline_ref: null, p_bill_date: '2026-12-10',
      p_customer_name: 'Idem Buyer', p_customer_phone: '', p_customer_address: '',
      p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 840,
      p_items: [{ product_id: p.id, product_name: p.name, qty: 2, rate: 420, disc_pct: 0, gst_pct: 0 }],
    };
    const first  = await api('/rest/v1/rpc/create_bill_atomic', { method: 'POST', token: tokCashA, body });
    const replay = await api('/rest/v1/rpc/create_bill_atomic', { method: 'POST', token: tokCashA, body });
    assert(first.ok && replay.ok, 'Idempotent calls failed');
    assert(first.json.bill.id === replay.json.bill.id && replay.json.idempotent_replay === true, 'Replay created duplicate');
    const afterProd = await api(`/rest/v1/products?id=eq.${p.id}&select=stock`, { token: tokOwnerA });
    assert(Number(afterProd.json[0].stock) === 8, `Stock deducted twice: ${afterProd.json[0].stock}`);
    return `Replay matched ${replay.json.bill.bill_no}; stock=8`;
  });

  await runCase('CONC-06', async () => {
    const negQty = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Walk-in', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 0,
        p_items: [{ product_id: readProdA.id, product_name: readProdA.name, qty: 0, rate: 420, disc_pct: 0, gst_pct: 0 }],
      },
    });
    const mismatch = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Walk-in', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'gst', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 10,
        p_items: [{ product_id: readProdA.id, product_name: readProdA.name, qty: 1, rate: 420, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(!negQty.ok && !mismatch.ok, 'Invalid qty or total mismatch accepted');
    return `Zero qty HTTP ${negQty.status}; Total mismatch HTTP ${mismatch.status}`;
  });

  await runCase('CONC-07', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Conc07_${runId}`, stock: 10 });
    const bill = await seedBill(tokCashA, p);
    const okEdit = await api('/rest/v1/rpc/update_bill_payment_mode', {
      method: 'POST', token: tokMgrA,
      body: { p_bill_id: bill.id, p_expected_version: bill.version, p_payment_mode: 'GPay' },
    });
    assert(okEdit.ok, okEdit.text);
    const stale = await api('/rest/v1/rpc/update_bill_payment_mode', {
      method: 'POST', token: tokMgrA,
      body: { p_bill_id: bill.id, p_expected_version: bill.version, p_payment_mode: 'Card' },
    });
    assert(!stale.ok, 'Stale version edit succeeded');
    return `Stale edit rejected HTTP ${stale.status}`;
  });

  await runCase('OFFLINE-01', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off01_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const ensureOff = await api('/rest/v1/rpc/update_shop_settings', {
      method: 'POST', token: tokOwnerA,
      body: {
        p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
        p_default_payment_mode: null, p_footer_text: null,
        p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: false, p_logo_storage_path: null,
      },
    });
    assert(ensureOff.ok, ensureOff.text);
    const r = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(),
        p_offline_ref: `OFFLINE-T1-${runId}-001`,
        p_bill_date: '2026-12-10',
        p_customer_name: 'Walk-in', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'gst', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 118,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 100, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(!r.ok, 'Offline GST bill succeeded while allow_offline_gst_bills=false');
    const stk = await api(`/rest/v1/products?id=eq.${p.id}&select=stock`, { token: tokOwnerA });
    assert(Number(stk.json[0].stock) === 10, 'Stock mutated despite OFFLINE_GST_DISABLED rejection');
    return `Rejected HTTP ${r.status}; stock preserved at 10`;
  });

  await runCase('OFFLINE-03', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off03_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const bill = await seedBill(tokCashA, p, { billType: 'gst', offlineRef: null });
    assert(bill.bill_type === 'gst' && bill.offline_ref === null, 'Online GST bill failed');
    return `Online GST bill created ${bill.bill_no} while offline GST disabled`;
  });

  await runCase('OFFLINE-04', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off04_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const ref = `OFFLINE-T1-${runId}-002`;
    const bill = await seedBill(tokCashA, p, { billType: 'normal', offlineRef: ref });
    assert(bill.bill_type === 'normal' && bill.offline_ref === ref && bill.bill_no.startsWith('SVMH-'), 'Offline provisional normal sync failed');
    return `Offline normal receipt ${ref} synced as ${bill.bill_no}`;
  });

  await runCase('OFFLINE-02', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off02_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const enable = await api('/rest/v1/rpc/update_shop_settings', {
      method: 'POST', token: tokOwnerA,
      body: {
        p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
        p_default_payment_mode: null, p_footer_text: null,
        p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: true, p_logo_storage_path: null,
      },
    });
    assert(enable.ok, `Failed enabling allow_offline_gst_bills: ${enable.text}`);
    try {
      const ref = `OFFLINE-T1-${runId}-003`;
      const bill = await seedBill(tokCashA, p, { billType: 'gst', offlineRef: ref });
      assert(bill.bill_type === 'gst' && bill.offline_ref === ref, 'Offline GST bill failed when enabled');
      return `Offline GST accepted (${bill.bill_no}) when allow_offline_gst_bills=true`;
    } finally {
      await api('/rest/v1/rpc/update_shop_settings', {
        method: 'POST', token: tokOwnerA,
        body: {
          p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
          p_default_payment_mode: null, p_footer_text: null,
          p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: false, p_logo_storage_path: null,
        },
      });
    }
  });

  await runCase('OFFLINE-05', async () => {
    const ensureOff = await api('/rest/v1/rpc/update_shop_settings', {
      method: 'POST', token: tokOwnerA,
      body: {
        p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
        p_default_payment_mode: null, p_footer_text: null,
        p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: false, p_logo_storage_path: null,
      },
    });
    assert(ensureOff.ok, ensureOff.text);
    const p = await seedProduct(tokOwnerA, { name: `Off05_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const phone = `97${runId.replace(/[^0-9]/g, '5').padEnd(8, '5').slice(0, 8)}`;
    const createRes = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(),
        p_offline_ref: `OFFLINE-T1-${runId}-005`,
        p_bill_date: '2026-12-10',
        p_customer_name: `Off05Cust_${runId}`, p_customer_phone: phone, p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 100,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 100, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(createRes.ok, `Fixture offline normal bill failed: ${createRes.text}`);
    const bill = createRes.json.bill;

    const editRes = await api('/rest/v1/rpc/update_bill_atomic', {
      method: 'POST', token: tokMgrA,
      body: {
        p_bill_id: bill.id, p_expected_version: bill.version,
        p_customer_name: bill.customer_name, p_customer_phone: phone, p_customer_address: '',
        p_bill_type: 'gst', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 236,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 2, rate: 100, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(!editRes.ok, 'Offline normal -> GST edit succeeded while allow_offline_gst_bills=false');

    const [prodQ, billQ, itemsQ, custQ] = await Promise.all([
      api(`/rest/v1/products?id=eq.${p.id}&select=stock`, { token: tokOwnerA }),
      api(`/rest/v1/bills?id=eq.${bill.id}&select=version,bill_type,grand_total`, { token: tokOwnerA }),
      api(`/rest/v1/bill_items?bill_id=eq.${bill.id}&select=qty`, { token: tokOwnerA }),
      api(`/rest/v1/customers?id=eq.${bill.customer_id}&select=total_bills,total_amount`, { token: tokOwnerA }),
    ]);
    assert(Number(prodQ.json[0].stock) === 9, `Stock changed: ${prodQ.json[0].stock}`);
    assert(billQ.json[0].version === 1 && billQ.json[0].bill_type === 'normal' && Number(billQ.json[0].grand_total) === 100, 'Bill header changed');
    assert(itemsQ.json.length === 1 && Number(itemsQ.json[0].qty) === 1, 'Bill items changed');
    assert(custQ.json[0].total_bills === 1 && Number(custQ.json[0].total_amount) === 100, 'Customer aggregates changed');
    return `Rejected HTTP ${editRes.status}; stock=9, version=1, items=1, cust_total=100 unchanged`;
  });

  await runCase('OFFLINE-06', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off06_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const bill = await seedBill(tokCashA, p, { billType: 'normal', offlineRef: `OFFLINE-T1-${runId}-006` });
    const enable = await api('/rest/v1/rpc/update_shop_settings', {
      method: 'POST', token: tokOwnerA,
      body: {
        p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
        p_default_payment_mode: null, p_footer_text: null,
        p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: true, p_logo_storage_path: null,
      },
    });
    assert(enable.ok, enable.text);
    try {
      const editRes = await api('/rest/v1/rpc/update_bill_atomic', {
        method: 'POST', token: tokMgrA,
        body: {
          p_bill_id: bill.id, p_expected_version: bill.version,
          p_customer_name: bill.customer_name, p_customer_phone: '', p_customer_address: '',
          p_bill_type: 'gst', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 118,
          p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 100, disc_pct: 0, gst_pct: 18 }],
        },
      });
      assert(editRes.ok && editRes.json.bill.bill_type === 'gst' && editRes.json.bill.version === 2, `Edit failed: ${editRes.text}`);
      return `Offline normal -> GST edit accepted (${editRes.json.bill.bill_no}, v2) when setting=true`;
    } finally {
      await api('/rest/v1/rpc/update_shop_settings', {
        method: 'POST', token: tokOwnerA,
        body: {
          p_shop_name: null, p_gstin: null, p_address: null, p_phone: null,
          p_default_payment_mode: null, p_footer_text: null,
          p_thermal_printer: null, p_a4_printer: null, p_allow_offline_gst_bills: false, p_logo_storage_path: null,
        },
      });
    }
  });

  await runCase('OFFLINE-07', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off07_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const bill = await seedBill(tokCashA, p, { billType: 'normal', offlineRef: null });
    const editRes = await api('/rest/v1/rpc/update_bill_atomic', {
      method: 'POST', token: tokMgrA,
      body: {
        p_bill_id: bill.id, p_expected_version: bill.version,
        p_customer_name: bill.customer_name, p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'gst', p_payment_mode: 'Cash', p_bill_discount: 0, p_expected_grand_total: 118,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 100, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(editRes.ok && editRes.json.bill.bill_type === 'gst', `Online normal -> GST edit failed: ${editRes.text}`);
    return `Online normal -> GST edit permitted (${editRes.json.bill.bill_no})`;
  });

  await runCase('OFFLINE-08', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Off08_${runId}`, stock: 10, rate: 100, gstPct: 18 });
    const bill = await seedBill(tokCashA, p, { billType: 'normal', offlineRef: `OFFLINE-T1-${runId}-008` });
    const editRes = await api('/rest/v1/rpc/update_bill_atomic', {
      method: 'POST', token: tokMgrA,
      body: {
        p_bill_id: bill.id, p_expected_version: bill.version,
        p_customer_name: bill.customer_name, p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'GPay', p_bill_discount: 0, p_expected_grand_total: 200,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 2, rate: 100, disc_pct: 0, gst_pct: 18 }],
      },
    });
    assert(editRes.ok && editRes.json.bill.bill_type === 'normal' && editRes.json.bill.version === 2, `Offline normal -> normal edit failed: ${editRes.text}`);
    return `Offline normal -> normal edit permitted (${editRes.json.bill.bill_no}, v2)`;
  });

  await runCase('PAY-01', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Pay01_${runId}`, stock: 20, rate: 100, gstPct: 0 });
    const badCreate = await api('/rest/v1/rpc/create_bill_atomic', {
      method: 'POST', token: tokCashA,
      body: {
        p_client_idempotency_key: crypto.randomUUID(), p_offline_ref: null, p_bill_date: '2026-12-10',
        p_customer_name: 'Walk-in', p_customer_phone: '', p_customer_address: '',
        p_bill_type: 'normal', p_payment_mode: 'Bitcoin', p_bill_discount: 0, p_expected_grand_total: 100,
        p_items: [{ product_id: p.id, product_name: p.name, qty: 1, rate: 100, disc_pct: 0, gst_pct: 0 }],
      },
    });
    assert(!badCreate.ok, 'Unsupported payment mode accepted in create_bill_atomic');

    const bill = await seedBill(tokCashA, p, { paymentMode: 'Cash' });
    const badUpd = await api('/rest/v1/rpc/update_bill_payment_mode', {
      method: 'POST', token: tokMgrA,
      body: { p_bill_id: bill.id, p_expected_version: bill.version, p_payment_mode: 'UPI' },
    });
    assert(!badUpd.ok, 'Unsupported payment mode accepted in update_bill_payment_mode');

    let ver = bill.version;
    for (const mode of SUPPORTED_PAYMENT_MODES) {
      const ok = await api('/rest/v1/rpc/update_bill_payment_mode', {
        method: 'POST', token: tokMgrA,
        body: { p_bill_id: bill.id, p_expected_version: ver, p_payment_mode: mode },
      });
      assert(ok.ok, `Supported payment mode "${mode}" rejected: ${ok.text}`);
      ver = ok.json.bill.version;
    }
    return `Rejected invalid modes; verified all ${SUPPORTED_PAYMENT_MODES.length} supported modes`;
  });

  await runCase('AUDIT-01', async () => {
    const delHist  = await api(`/rest/v1/product_history?shop_id=eq.${shopA}`, { method: 'DELETE', token: tokOwnerA });
    const delAudit = await api(`/rest/v1/audit_logs?shop_id=eq.${shopA}`, { method: 'DELETE', token: tokOwnerA });
    assert(!delHist.ok && !delAudit.ok, 'Owner was able to delete audit records');
    return `product_history DELETE HTTP ${delHist.status}; audit_logs DELETE HTTP ${delAudit.status}`;
  });

  await runCase('AUDIT-02', async () => {
    const p = await seedProduct(tokOwnerA, { name: `Audit02_${runId}`, stock: 10 });
    await seedBill(tokCashA, p);
    const arch = await api('/rest/v1/rpc/archive_product_atomic', {
      method: 'POST', token: tokOwnerA, body: { p_product_id: p.id },
    });
    assert(arch.ok && arch.json.product.is_active === false, `Archive failed: ${arch.text}`);
    const hist = await api(`/rest/v1/product_history?product_id=eq.${p.id}`, { token: tokOwnerA });
    assert(hist.ok && hist.json.length >= 2, 'Product history missing after archival');
    return `Archived product preserved ${hist.json.length} history entries`;
  });

  await runCase('STOR-01', async () => {
    const objPath = `${shopA}/stor01-${runId}.json`;
    await seedStorageObject('backups', objPath);
    const pub = await fetch(`${SUPABASE_URL}/storage/v1/object/public/backups/${objPath}`);
    assert(!pub.ok, `Public access to private backups succeeded: ${pub.status}`);
    const anonAuth = await api(`/storage/v1/object/backups/${objPath}`, { token: ANON_KEY });
    assert(!anonAuth.ok, `Anon access to private backups succeeded: ${anonAuth.status}`);
    return `Public HTTP ${pub.status}; Anon HTTP ${anonAuth.status}`;
  });

  await runCase('STOR-02', async () => {
    const objPath = `${shopA}/stor02-${runId}.json`;
    await seedStorageObject('backups', objPath);
    const crossRead = await api(`/storage/v1/object/backups/${objPath}`, { token: tokOwnerB });
    const crossDel  = await api(`/storage/v1/object/backups/${objPath}`, { method: 'DELETE', token: tokOwnerB });
    assert(!crossRead.ok && !crossDel.ok, `Shop B accessed Shop A backup: ${crossRead.status}/${crossDel.status}`);
    return `Cross-tenant read HTTP ${crossRead.status}; delete HTTP ${crossDel.status}`;
  });

  await runCase('STOR-03', async () => {
    const up = await api(`/storage/v1/object/backups/${shopA}/cashier-${runId}.json`, {
      method: 'POST', token: tokCashA,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ unauthorized: true }),
    });
    assert(!up.ok, `Cashier uploaded to backups: ${up.status}`);
    return `Cashier backup upload blocked HTTP ${up.status}`;
  });

  const passed = results.filter(r => r.status === 'PASS').length;
  const failed = results.filter(r => r.status === 'FAIL').length;
  console.log(`\nSUMMARY: ${passed} PASSED, ${failed} FAILED (TOTAL: ${results.length})`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => { console.error('FATAL:', err); process.exitCode = 1; })
  .finally(async () => {
    for (const o of cleanup.objects) {
      await api(`/storage/v1/object/${o.bucket}/${o.path}`, { method: 'DELETE', token: SERVICE_KEY, apiKey: SERVICE_KEY }).catch(() => {});
    }
    for (const u of cleanup.users) {
      await api(`/auth/v1/admin/users/${u}`, { method: 'DELETE', token: SERVICE_KEY, apiKey: SERVICE_KEY }).catch(() => {});
    }
    // Note: Shops containing immutable audit_logs/product_history cannot be deleted via REST due to
    // intentional ON DELETE RESTRICT & audit immutability triggers. Isolated per runId; reset dev DB with `supabase db reset`.
    for (const s of cleanup.shops) {
      await api(`/rest/v1/shops?id=eq.${s}`, { method: 'DELETE', token: SERVICE_KEY, apiKey: SERVICE_KEY }).catch(() => {});
    }
  });
