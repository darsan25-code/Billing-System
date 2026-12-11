# CLOUD-ARCHITECTURE-PLAN.md — Billing System 2.0 Technical Audit & Cloud Migration Architecture

**Project:** Sree Vel Murugan Hardware and Tiles – Billing System
**Revision:** 1.2 (Final Security & Operational Review Applied)
**Audit Scope:** Complete static source code, client-side storage, billing workflow, keyboard shortcuts, backup/recovery, and test suite
**Status:** Phase 1.2 Deliverable (Audit & Architecture Plan Only — No source code modified, no cloud project/DB/deployment created)

---

## Executive Summary

The existing **Billing System** is a well-structured, zero-build, desktop-first **Vanilla JavaScript (ES6+)** single-page application designed for fast counter billing. Its core strengths are sub-millisecond in-memory reads, a clean stateless GST/Normal calculation engine (`BillingCalculator`), a keyboard-driven counter workflow (`KeyboardShortcuts`, `ProductSearch`, Quick Add `F6`), and transactional snapshot/rollback safeguards around `localStorage` writes.

However, because all canonical data lives inside a single browser's `localStorage` (`svmh_*` keys) and `IndexedDB` (`SVMH_Billing_DurableStore`), the application is locked to a single machine and browser profile, exposed to browser storage quota limits (5–10 MB), lacks user authentication and role-based access control, and cannot safely support concurrent multi-device billing or automated off-site cloud backups.

This revised document defines a **hardened, multi-tenant, ACID-compliant Cloud 2.0 Architecture** built on **PostgreSQL 15+ / Supabase (Auth, PostgREST, Realtime, Storage, PL/pgSQL RPCs, Edge Functions)** paired with a **Local-Cache + Outbox Sync Adapter** that preserves **100% of the Vanilla JS UI, billing logic, and keyboard shortcuts** without migrating to React or breaking existing workflows.

---

## 1. Existing Application Architecture

### 1.1 High-Level Stack & Boot Sequence
- **Runtime:** Pure browser-native HTML5, CSS3, and Vanilla JavaScript (ES6+ IIFE revealing-module pattern). No `package.json`, no bundler (Webpack/Vite), and no framework dependencies.
- **Entry Point ([`index.html`](index.html)):** Loads Google Fonts (`Inter`), global styles ([`src/styles/main.css`](src/styles/main.css)), and 23 `<script>` tags in strict global-scope dependency order:
  1. **Seed Data:** `src/database/products/products.js` (`SampleProducts` — 35 hardware/tile/construction items with HSN codes & GST rates).
  2. **Core Utilities & Storage:** `KeyboardShortcuts.js`, `BillingCalculator.js`, `diskStorage.js`, `db.js`, `helpers.js`.
  3. **UI Components:** `Sidebar.js`, `Navbar.js`, `ProductSearch.js`, `BillTable.js`, `InvoicePreview.js`.
  4. **Pages:** `Dashboard.js`, `Billing.js`, `Products.js`, `Customers.js`, `Reports.js`, `Settings.js`.
  5. **Secondary Utilities & Bootstrap:** `storage-helper.js`, `folder-setup.js`, `export-helper.js`, `invoice-archiver.js`, `safety-checks.js`, `database.js`, `router.js`, `app.js`.
- **Initialization ([`src/app.js`](src/app.js)):** On `DOMContentLoaded`, executes `DB.init()`, mounts `Sidebar` (`#sidebar`) and `Navbar` (`#navbar`), and starts `Router.init()`.
- **Routing ([`src/utils/router.js`](src/utils/router.js)):** Hash-based SPA router (`#dashboard`, `#billing`, `#products`, `#customers`, `#reports`, `#settings`; defaults to `dashboard`). On every navigation, `KeyboardShortcuts.clear()` runs before invoking `page.render(container)`. Page-specific CSS files (`Dashboard.css`, `Billing.css`, `Products.css`, `Settings.css`) are dynamically appended to `<head>` on first visit.

### 1.2 Module Inventory & Dependency Map

| Layer | File | Global Symbol | Role & Dependencies |
| :--- | :--- | :--- | :--- |
| **Bootstrap** | `src/app.js` | — | Calls `DB.init()`, `Sidebar.mount()`, `Navbar.mount()`, `Router.init()`. |
| **Router** | `src/utils/router.js` | `Router` | Maps URL hashes to the 6 page modules; clears `KeyboardShortcuts` on route change. |
| **Database Engine** | `src/database/db.js` | `DB` | Primary `localStorage` (`svmh_*`) + in-memory `_cache` + background `IndexedDB` mirror. Uses `SampleProducts`, `DiskStorage`. |
| **Disk Storage** | `src/database/diskStorage.js` | `DiskStorage` | Browser File System Access API (`showDirectoryPicker`) JSON sync & backup packaging. |
| **DB Abstraction Stub** | `src/database/database.js` | `Database` | Placeholder `query(sql, params)` & `save()` delegating to `DiskStorage.syncAllFiles`. |
| **Seed & Store Stubs** | `src/database/products/products.js`<br>`src/database/bills/bills.js`<br>`src/database/customers/customers.js` | `SampleProducts`<br>`BillsDB`<br>`CustomersDB` | `SampleProducts` seeds initial inventory. `BillsDB` and `CustomersDB` are empty placeholders superseded by `db.js`. |
| **Billing Math** | `src/utils/BillingCalculator.js` | `BillingCalculator` | Pure, stateless row/bill calculation engine (`calcRow`, `calcBillTotals`, `gstByRate`, INR formatting). |
| **Shortcuts** | `src/utils/KeyboardShortcuts.js` | `KeyboardShortcuts` | Capture-phase global `keydown` registry with `register`, `unregister`, `clear`, `enable`, `disable`. |
| **Helpers** | `src/utils/helpers.js` | `Helpers`, `showToast`, `printInvoice`, `deleteBill` | `Helpers` object is a stub; globals provide toast, A4 `window.open()` print formatting, and dashboard row deletion. |
| **Backup & Archive** | `src/utils/storage-helper.js`<br>`src/utils/folder-setup.js`<br>`src/utils/invoice-archiver.js`<br>`src/utils/export-helper.js`<br>`src/utils/safety-checks.js` | `StorageHelper`<br>`FolderSetup`<br>`InvoiceArchiver`<br>`ExportHelper`<br>`SafetyChecks` | JSON/PKZIP import/export; 60s interval timer checking 7:30 PM daily auto-backup; invoice archive metadata stub; CSV/Print export; standalone validation stub. |
| **Components** | `Sidebar.js`, `Navbar.js`, `ProductSearch.js`, `InvoicePreview.js`, `BillTable.js` | `Sidebar`, `Navbar`, `ProductSearch`, `InvoicePreview`, `BillTable` | Navigation, static status pill, keyboard-navigable product dropdown, A4/print modal with UPI/Google QR SVG. (`BillTable` is an unused placeholder; `Billing.js` renders the table directly.) |
| **Pages** | `Dashboard.js`, `Billing.js`, `Products.js`, `Customers.js`, `Reports.js`, `Settings.js` | `*Page` | All 6 full-featured application screens reading/writing synchronously through `DB`. |
| **Tests** | `tests/run-tests.js` | — | Node.js `vm` sandbox test suite (16 regression/reliability/performance tests using `MockStorage` and mock DOM). |

### 1.3 Existing Billing Workflow
1. **Initialization & Draft Recovery (`Billing.js`):**
   - Generates next sequential bill number via `DB.nextBillNo()` (`SVMH-YYYYMM-NNNN`).
   - Checks `localStorage.getItem('editingInvoiceId')`; if present, loads that invoice via `loadBillForEdit()` (`Update Bill` mode). Otherwise restores any in-progress draft from `billing_draft` / `svmh_billing_draft`.
2. **Bill Mode & Customer Entry:**
   - Toggle between **Normal Bill** (default, GST excluded) and **GST Bill** (shows `GST %` and `GST (₹)` columns and slab breakdown).
   - Customer Name (auto-uppercased), Phone, and Address are optional; leaving them blank displays the `Walk-in Customer` badge.
   - Payment modes: `Cash` (default), `GPay`, `PhonePe`, `Card`, `Bank Transfer`, `Credit`.
3. **Product Selection & Line-Item Editing:**
   - `ProductSearch` queries products (`name`, `model`, `brand`, `id`, `hsn`, `unit`) starting at 2 characters, showing up to 8 results.
   - **Quick Add (`F6`)** lets operators add an ad-hoc item directly to the bill or simultaneously insert it into `DB.Products`.
   - Each row calculates via `BillingCalculator.calcRow(qty, rate, discPct, gstPct, _isGstBill)`:
     - `baseAmount = round2(qty * rate)`
     - `discountAmount = round2(baseAmount * discPct / 100)`
     - `taxableAmount = round2(baseAmount - discountAmount)`
     - `gstAmount = isGstBill ? round2(taxableAmount * gstPct / 100) : 0`
     - `rowTotal = round2(taxableAmount + gstAmount)`
   - Bill totals aggregate via `BillingCalculator.calcBillTotals()` with bill-level discount (`₹`) and automatic integer rupee round-off (`Math.round`).
4. **Atomic Save / Update (`DB.saveBill` & `DB.updateBill`):**
   - Protected by `_isSaving` re-entrancy lock and post-save 2.5s lockout before transitioning button to `Update Bill`.
   - Creates a deep JSON snapshot (`_createSnapshot()`) before mutating `bills`, `bill_items`, `products` (stock adjustment), `customers` (upsert + `totalBills`/`totalAmount`), and `product_history` (capped at 500 entries). Any storage error triggers `_rollback(snapshot)`.
   - Plays a Web Audio API chime, displays save toast, exposes `View Invoice` (`InvoicePreview.show`), and triggers `DiskStorage` + `_syncToIndexedDB()`.

### 1.4 Database & Storage Mechanisms
- **Primary Store (`localStorage`, prefix `svmh_`):**
  - `svmh_products`, `svmh_customers`, `svmh_bills` (includes soft-deleted via `isDeleted: true`), `svmh_bill_items`, `svmh_product_history`, `svmh_settings`, `svmh_meta` (`initialized`, `billCounter`, `version`, `createdAt`).
  - Wrapped by an in-memory `_cache` object in `db.js` for synchronous reads, updated only *after* `localStorage.setItem` succeeds.
- **Secondary Durable Store (`IndexedDB`):**
  - Database `SVMH_Billing_DurableStore` (v1) with object stores: `bills`, `bill_items`, `products`, `customers`, `settings`, `meta`, `product_history`.
  - `_syncToIndexedDB()` clears and repopulates 5 stores asynchronously after bill mutations and `init()` (omitting `settings` and `meta`).
- **Local Disk Mirror (`DiskStorage`):**
  - Uses File System Access API (`window.showDirectoryPicker`) to write `bills/<billNo>.json`, `products/products.json`, `customers/customers.json`, and `settings/settings.json` while `_dirHandle` is active in memory.

### 1.5 Existing Keyboard Shortcuts Inventory

| Scope | Shortcut | Behavior | Source |
| :--- | :--- | :--- | :--- |
| **Billing Page** | `F2` | Focus & select `#product-search-input` | `Billing.js` |
| **Billing Page** | `F6` | Open Quick Add modal (or focus `#qa-name` without wiping if already open) | `Billing.js` (capture trap + registry) |
| **Billing Page** | `Ctrl+S` / `Cmd+S` | Save or Update bill | `Billing.js` |
| **Billing Page** | `Ctrl+P` / `Cmd+P` | Open Invoice Preview modal | `Billing.js` |
| **Billing Page** | `Ctrl+N` / `Cmd+N` | Clear All / Start New Bill | `Billing.js` |
| **Billing Page** | `Delete` | Remove selected bill row (disabled inside inputs/textareas) | `Billing.js` |
| **Billing Page** | `Escape` | Close Quick Add modal (restoring prior focus) or deselect row & clear search | `Billing.js` (capture trap + registry) |
| **Billing Table** | `Tab` / `Shift+Tab` | Cycle forward/backward across `.name-input`, `.qty-input`, `.rate-input`, `.disc-input`, `.gst-input` | `Billing.js` |
| **Quick Add Modal** | `Enter` | Step focus `#qa-name` → `#qa-qty` → `#qa-price` → submit `Add to Bill` | `Billing.js` |
| **Product Search** | `↑` / `↓` / `Enter` / `Esc` | Navigate suggestions, select item (defaults to index 0 on `Enter`), close dropdown | `ProductSearch.js` |
| **Products Page** | `F3` / `F4` / `Delete` / `Esc` | Add product / Edit selected row / Delete selected row / Deselect or close modal | `Products.js` |
| **Invoice Preview** | `Escape` | Close invoice preview modal | `InvoicePreview.js` |

### 1.6 Backup & Recovery Mechanisms
- **Manual Export (`Settings.js`, `DiskStorage.js`, `StorageHelper.js`):** Exports `BillingSystem_Backup_YYYY-MM-DD_HH-mm.json` (both flat tables and `data`/`folders` nested payloads) to browser downloads and `_dirHandle` if active.
- **Restore (`DB.restoreData`, `StorageHelper.readBackupFile`):** Accepts `.json` or `.zip` (custom PKZIP parser using `DecompressionStream('deflate-raw')`), validates required arrays/objects, stores a pre-restore safety snapshot in `svmh_backup_before_restore`, and rolls back on failure.
- **Daily Auto-Backup (`FolderSetup`):** Runs a 60s `setInterval` checking if time `>= 19:30`; writes full JSON to `localStorage` (`svmh_auto_backup_YYYY-MM-DD`) and `_dirHandle` if active.
- **Soft Delete / Trash (`Dashboard.js`, `db.js`):** `DB.deleteBill()` marks `isDeleted: true`, restores stock, and decrements customer totals; `DB.restoreBill()` reverses it; `DB.permanentlyDeleteBill()` removes records permanently.

---

## 2. Current Limitations & Audit Findings

### 2.1 Architectural & Cloud-Readiness Limitations
1. **Single-Device / Single-Browser Lock-in:** All state resides in browser-local `localStorage`/`IndexedDB`. Opening the app on a second counter PC, owner laptop, or tablet yields an empty database.
2. **Storage Quota Exhaustion Risk (`localStorage` ~5–10 MB cap):**
   - `FolderSetup.checkAutoBackup()` writes full database JSON snapshots into `localStorage` under `svmh_auto_backup_YYYY-MM-DD` without pruning old dates, accelerating `QuotaExceededError`.
   - `Settings.js` saves uploaded shop logos (`logoUrl`) as base64 Data URLs directly inside `svmh_settings` in `localStorage`.
   - `DB.updateBill()` also embeds `items: newItems` onto the bill object itself *in addition* to storing them in `bill_items`, duplicating item data.
3. **Ephemeral Directory Handle:** `DiskStorage._dirHandle` from `showDirectoryPicker()` is only held in RAM and disappears on browser refresh/restart, silently stopping disk writes until re-selected in Settings.
4. **No Multi-User Auth, RBAC, or Audit Trail:** Anyone with access to the browser can delete bills, permanently empty trash, edit prices, reset the entire database (`DB._hardReset()`), or view profit/purchase prices. There is no `created_by` / `updated_by` user attribution.
5. **No Atomic Multi-Terminal Concurrency:**
   - `DB.nextBillNo()` computes `maxSeq + 1` locally; two concurrent counters would generate duplicate `SVMH-YYYYMM-NNNN` numbers.
   - `DB.Products.adjustStock()` uses `Math.max(0, oldStock - numericQty)`, silently clamping stock to 0 instead of rejecting overselling, and lacks row-level locking.
6. **Incomplete IndexedDB Recovery:**
   - `_checkAndRecoverFromIndexedDB()` in `db.js` is never invoked in `DB.init()`.
   - `_syncToIndexedDB()` clears and rewrites only 5 stores asynchronously (fire-and-forget without `await`), omitting `settings` and `meta` (`billCounter`).
7. **Inconsistent Walk-in Customer Handling:** `db.js` `Customers.upsert()` merges blank/walk-in customers into a single `'Walk-in Customer'` record (`totalBills`/`totalAmount`), while `Customers.js` displays walk-ins per bill.
8. **Synchronous Tight Coupling to `DB`:** All 6 pages expect synchronous returns (`DB.Bills.all()`, `DB.saveBill()`, etc.), requiring a backward-compatible cache + async sync bridge.

### 2.2 Code-Level Bugs & Quirks Discovered During Audit
> Documented for resolution during Phase 3 implementation (untouched in Phase 1 / 1.1):
- **GST % Override Bug in `Billing.js` (`_collectBillData`, line 500):** Typing in `.gst-input` updates `tr.dataset.gstPct`, but `_collectBillData()` reads `tr.dataset.productGst`, ignoring row-level GST % edits on save.
- **Unbound `rows` Reference in `Reports.js` (line 667):** Exporting Excel on the `Product Sales Report` tab enters the `else` branch and references undefined `rows` (`ReferenceError`).
- **Date Timezone Inconsistency:** `db.js` `_today()` uses local time (`en-CA`), whereas `Dashboard.js` and `Reports.js` `_todayISO()` use UTC (`toISOString().split('T')[0]`), causing a mismatch between 00:00 and 05:30 IST.
- **Restore Deleted Bills Key Mismatch (`db.js`, line 1298):** `DB.restoreData()` writes `deletedBills` to `deleted_bills`, whereas `DB.Bills.deleted()` reads `bills.filter(b => b.isDeleted === true)`.
- **Placeholder/Stub Modules:** `InvoiceArchiver` only stores filename metadata in `localStorage`; `SafetyChecks` is loaded but never invoked.

---

## 3. Technology Evaluation & Proposed Cloud Architecture

### 3.1 Technology Comparison

| Requirement | Option A: **Supabase Stack** *(Recommended)* | Option B: **Custom Node.js (Fastify) + Managed Postgres (Neon/RDS) + S3/R2** | Option C: **Firebase (Firestore + Auth)** |
| :--- | :--- | :--- | :--- |
| **Database** | Managed **PostgreSQL 15+** with composite FKs, ACID PL/pgSQL RPCs, sequences, and Row-Level Security (RLS). | Managed **PostgreSQL** via Prisma/Knex/pg. Full control over SQL and server code. | NoSQL Document store. Poor fit for relational GST slabs, joins, and atomic counters. |
| **Backend API** | Auto-generated **PostgREST** REST API + **PostgreSQL RPCs** for atomic billing + **Deno Edge Functions** for backups/imports/admin. | Custom REST API server to build, host, patch, and scale yourself. | Cloud Functions + SDK queries. |
| **Authentication** | **Supabase Auth (GoTrue)**: Email/password, MFA, JWT session refresh. | Build/integrate JWT + bcrypt or Clerk/Auth0 separately. | Firebase Auth. |
| **Real-Time Sync** | **Supabase Realtime** (PostgreSQL WAL CDC over WebSockets) pushes changes in `< 200ms`. | Custom WebSocket/SSE server + Redis Pub/Sub. | Realtime listeners (NoSQL). |
| **File / Invoice Storage** | **Supabase Storage** (S3-backed private buckets with RLS & signed URLs). | AWS S3 or Cloudflare R2 + presigned URL endpoints. | Cloud Storage for Firebase. |
| **Vanilla JS Integration** | Official `@supabase/supabase-js` UMD CDN script works in `index.html` with zero build tools. | Custom `fetch()` client + manual token refresh + manual WebSocket client. | Modular SDK favors bundlers. |
| **Backups & Recovery** | Daily automated backups on **Pro** plan ($25/mo); **PITR** requires paid add-on ($100+/mo). *(Free tier has NO backups/PITR.)* | Automated DB snapshots + custom backup cron. | Scheduled Firestore exports. |

**Recommendation:** **Supabase (Pro Plan minimum for production)** + **Cloudflare Pages** for static HTTPS hosting of the Vanilla JS frontend.

### 3.2 High-Level Target Cloud Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                   CLIENTS (Any Counter PC, Laptop, Tablet)                  │
│   Static Vanilla JS App (Hosted on Cloudflare Pages over HTTPS)             │
│                                                                             │
│  ┌──────────────┐  ┌──────────────────┐  ┌───────────────────────────────┐  │
│  │ Existing UI  │  │ BillingCalculator│  │ KeyboardShortcuts & Search    │  │
│  │ (6 Pages +   │  │ (Unchanged Math) │  │ (F2, F3, F4, F6, Ctrl+S/P/N,  │  │
│  │  Components) │  └────────┬─────────┘  │  Tab, Arrow, Esc, Del)        │  │
│  └──────┬───────┘           │            └───────────────────────────────┘  │
│         │                   ▼                                               │
│  ┌──────▼────────────────────────────────────────────────────────────────┐  │
│  │  Preserved `DB` Public API + `CloudSync` Engine (`src/database/db.js`)│  │
│  │  • Synchronous In-Memory `_cache` (<1ms UI reads & autocomplete)      │  │
│  │  • IndexedDB Durable Cache + `sync_outbox` Queue (Offline Invoices)   │  │
│  │  • Online: Await ACID RPC (`create_bill_atomic` / `update_bill_atomic`)│  │
│  └──────┬────────────────────────────────────────────────┬───────────────┘  │
└─────────┼────────────────────────────────────────────────┼──────────────────┘
          │ HTTPS / REST + RPC (JWT Auth)                  │ WSS (Realtime CDC)
          ▼                                                ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                        SUPABASE CLOUD PLATFORM (ap-south-1 Mumbai)          │
│                                                                             │
│  ┌────────────────┐  ┌─────────────────────────┐  ┌──────────────────────┐  │
│  │ Supabase Auth  │  │ PostgREST + PG RPCs     │  │ Realtime Engine      │  │
│  │ (JWT +         │  │ • create_bill_atomic()  │  │ (Broadcasts DB WAL   │  │
│  │  auth.uid())   │  │ • update_bill_atomic()  │  │  changes per shop_id)│  │
│  └────────────────┘  │ • soft_delete_bill...() │  └──────────────────────┘  │
│                      │ • restore_bill_atomic() │                            │
│                      └───────────┬─────────────┘                            │
│                                  ▼                                          │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │ PostgreSQL 15+ (Composite shop_id FKs, FORCE RLS, ACID Stock Locks)   │  │
│  │ Tables: shops, user_profiles, shop_settings, products, product_history│  │
│  │         customers, bill_sequences, bills, bill_items, audit_logs      │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
│                                                                             │
│  ┌────────────────────────────────────┐  ┌───────────────────────────────┐  │
│  │ Supabase Storage (Private Buckets) │  │ Edge Functions (Deno)         │  │
│  │ • shop-assets/ (Logos)             │  │ • Daily JSON Snapshot Export  │  │
│  │ • invoices/ (Archived PDFs)        │  │ • Owner User Invite / Role API│  │
│  │ • backups/ (v1.0-compatible JSON)  │  │ • Legacy Migration Importer   │  │
│  └────────────────────────────────────┘  └───────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Database Schema Proposal & Integrity Controls (PostgreSQL 15+)

### 4.1 Multi-Tenant Composite Keys & Relational Integrity
Every tenant-owned table includes `shop_id UUID NOT NULL` and exposes a **composite unique constraint `UNIQUE (shop_id, id)`** so child tables enforce **composite foreign keys `(shop_id, child_fk)`**. This makes cross-shop data linking impossible even at the database constraint level.

> **PostgreSQL 15+ Column-Level `ON DELETE SET NULL`:** For nullable optional FKs (`bills.customer_id`, `bill_items.product_id`), PostgreSQL 15+ supports `ON DELETE SET NULL (customer_id)` so `shop_id` remains `NOT NULL` if a referenced parent is ever removed. Additionally, products and customers referenced by bills should use soft-archival (`is_active = false`) rather than hard deletion.

```sql
-- Private schema for security helper functions (never exposed via PostgREST)
CREATE SCHEMA IF NOT EXISTS private;

-- 1. Shops (Tenant Root)
CREATE TABLE shops (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  gstin       TEXT,
  address     TEXT,
  phone       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. User Profiles & RBAC (linked to auth.users)
CREATE TYPE user_role AS ENUM ('owner', 'manager', 'cashier', 'accountant');

CREATE TABLE user_profiles (
  id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_id     UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  full_name   TEXT NOT NULL,
  email       TEXT NOT NULL,
  role        user_role NOT NULL DEFAULT 'cashier',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id)
);

-- 3. Shop Settings (1:1 per shop)
CREATE TABLE shop_settings (
  shop_id               UUID PRIMARY KEY REFERENCES shops(id) ON DELETE CASCADE,
  shop_name             TEXT NOT NULL DEFAULT 'Sree Vel Murugan Hardware and Tiles',
  gstin                 TEXT DEFAULT '33ARRPJ3902G3ZU',
  address               TEXT DEFAULT 'No.143, Kundrathur Main Road, Porur, Chennai - 600116',
  phone                 TEXT DEFAULT '7305274926 / 9840461152',
  default_payment_mode  TEXT NOT NULL DEFAULT 'Cash',
  footer_text           TEXT DEFAULT 'Thank you for your business! Goods once sold cannot be returned.',
  thermal_printer       BOOLEAN NOT NULL DEFAULT false,
  a4_printer            BOOLEAN NOT NULL DEFAULT true,
  logo_storage_path     TEXT,
  updated_by            UUID REFERENCES auth.users(id),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Products Catalogue (Cashier-safe public catalog columns)
CREATE TABLE products (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  product_code    TEXT NOT NULL, -- PRD001, PRD002...
  name            TEXT NOT NULL,
  model           TEXT NOT NULL DEFAULT '',
  category        TEXT NOT NULL DEFAULT '',
  brand           TEXT NOT NULL DEFAULT '',
  hsn             TEXT NOT NULL DEFAULT '',
  unit            TEXT NOT NULL DEFAULT 'Nos',
  rate            NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (rate >= 0),
  gst_pct         NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (gst_pct >= 0 AND gst_pct <= 50),
  track_inventory BOOLEAN NOT NULL DEFAULT true,
  stock           NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (stock >= 0),
  min_stock       NUMERIC(12,3) NOT NULL DEFAULT 10 CHECK (min_stock >= 0),
  is_active       BOOLEAN NOT NULL DEFAULT true,
  archived_at     TIMESTAMPTZ,
  archived_by     UUID REFERENCES auth.users(id),
  version         INTEGER NOT NULL DEFAULT 1,
  created_by      UUID REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  UNIQUE (shop_id, product_code)
);

-- 4b. Product Purchase Costs (1:1 Confidential Table — Hidden from Cashiers via RLS)
CREATE TABLE product_costs (
  shop_id         UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL,
  purchase_price  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  updated_by      UUID REFERENCES auth.users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, product_id),
  FOREIGN KEY (shop_id, product_id) REFERENCES products(shop_id, id) ON DELETE RESTRICT
);

-- 5. Product Stock & Price History Ledger (Strictly Append-Only / Immutable)
CREATE TABLE product_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL,
  event_type  TEXT NOT NULL CHECK (event_type IN ('created', 'edited', 'stock_update', 'archived')),
  qty_delta   NUMERIC(12,3),
  stock_after NUMERIC(12,3),
  description TEXT NOT NULL,
  bill_no     TEXT,
  actor_id    UUID REFERENCES auth.users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, product_id) REFERENCES products(shop_id, id) ON DELETE RESTRICT
);

-- 6. Customers
CREATE TABLE customers (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id             UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  legacy_id           TEXT,
  name                TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone               TEXT NOT NULL DEFAULT '', -- Normalized digits (or '')
  address             TEXT NOT NULL DEFAULT '',
  notes               TEXT NOT NULL DEFAULT '',
  total_bills         INTEGER NOT NULL DEFAULT 0 CHECK (total_bills >= 0),
  total_amount        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  last_purchase_date  DATE,
  is_active           BOOLEAN NOT NULL DEFAULT true,
  archived_at         TIMESTAMPTZ,
  archived_by         UUID REFERENCES auth.users(id),
  created_by          UUID REFERENCES auth.users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id)
);

-- Unique phone per shop when phone is provided
CREATE UNIQUE INDEX idx_customers_shop_phone
  ON customers (shop_id, phone) WHERE phone <> '';

-- Unique case-insensitive name per shop for phone-less named customers
CREATE UNIQUE INDEX idx_customers_shop_name_nophone
  ON customers (shop_id, lower(trim(name))) WHERE phone = '';

-- 7. Atomic Bill Sequences (Multi-Terminal Safe)
CREATE TABLE bill_sequences (
  shop_id     UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  year_month  CHAR(6) NOT NULL, -- YYYYMM
  last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (shop_id, year_month)
);

-- 8. Bills (Invoices)
CREATE TABLE bills (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id                UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  legacy_id              TEXT,
  bill_no                TEXT NOT NULL CHECK (bill_no ~ '^SVMH-[0-9]{6}-[0-9]{4,}$'), -- Official SVMH-YYYYMM-NNNN only
  offline_ref            TEXT,          -- Optional OFFLINE-<terminal>-<seq> reference
  bill_date              DATE NOT NULL DEFAULT CURRENT_DATE,
  customer_id            UUID,
  customer_name          TEXT NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone         TEXT NOT NULL DEFAULT '',
  customer_address       TEXT NOT NULL DEFAULT '',
  bill_type              TEXT NOT NULL DEFAULT 'normal' CHECK (bill_type IN ('normal', 'gst')),
  payment_mode           TEXT NOT NULL DEFAULT 'Cash',
  status                 TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('saved')),
  item_count             INTEGER NOT NULL CHECK (item_count > 0),
  subtotal               NUMERIC(14,2) NOT NULL CHECK (subtotal >= 0),
  total_item_discount    NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_item_discount >= 0),
  total_taxable          NUMERIC(14,2) NOT NULL CHECK (total_taxable >= 0),
  total_gst              NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_gst >= 0),
  bill_discount          NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (bill_discount >= 0),
  round_off              NUMERIC(8,2)  NOT NULL DEFAULT 0,
  grand_total            NUMERIC(14,2) NOT NULL CHECK (grand_total >= 0),
  invoice_pdf_path       TEXT,
  is_deleted             BOOLEAN NOT NULL DEFAULT false,
  deleted_at             TIMESTAMPTZ,
  deleted_by             UUID REFERENCES auth.users(id),
  created_by             UUID REFERENCES auth.users(id),
  updated_by             UUID REFERENCES auth.users(id),
  version                INTEGER NOT NULL DEFAULT 1,
  client_idempotency_key UUID,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  UNIQUE (shop_id, bill_no),
  UNIQUE (shop_id, client_idempotency_key),
  FOREIGN KEY (shop_id, customer_id)
    REFERENCES customers(shop_id, id) ON DELETE RESTRICT
);

-- 9. Bill Line Items
CREATE TABLE bill_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id          UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  bill_id          UUID NOT NULL,
  line_order       INTEGER NOT NULL DEFAULT 1 CHECK (line_order > 0),
  product_id       UUID, -- NULL permitted only for ad-hoc Quick Add ("Add to Bill") items
  product_name     TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
  hsn              TEXT NOT NULL DEFAULT '',
  unit             TEXT NOT NULL DEFAULT 'Nos',
  qty              NUMERIC(12,3) NOT NULL CHECK (qty > 0),
  rate             NUMERIC(12,2) NOT NULL CHECK (rate >= 0),
  disc_pct         NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (disc_pct >= 0 AND disc_pct <= 100),
  gst_pct          NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (gst_pct >= 0 AND gst_pct <= 50),
  base_amount      NUMERIC(14,2) NOT NULL CHECK (base_amount >= 0),
  discount_amount  NUMERIC(14,2) NOT NULL CHECK (discount_amount >= 0),
  taxable_amount   NUMERIC(14,2) NOT NULL CHECK (taxable_amount >= 0),
  gst_amount       NUMERIC(14,2) NOT NULL CHECK (gst_amount >= 0),
  row_total        NUMERIC(14,2) NOT NULL CHECK (row_total >= 0),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, bill_id)
    REFERENCES bills(shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, product_id)
    REFERENCES products(shop_id, id) ON DELETE RESTRICT
);

-- 10. Security & Operations Audit Log
CREATE TABLE audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     UUID NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  actor_id    UUID REFERENCES auth.users(id),
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 11. Immutable Audit Trigger (Blocks UPDATE / DELETE on product_history & audit_logs)
CREATE OR REPLACE FUNCTION private.prevent_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AUDIT_IMMUTABLE: % on % is prohibited', TG_OP, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

CREATE TRIGGER trg_product_history_immutable
  BEFORE UPDATE OR DELETE ON public.product_history
  FOR EACH ROW EXECUTE FUNCTION private.prevent_audit_mutation();

CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION private.prevent_audit_mutation();

-- Performance Indexes
CREATE INDEX idx_bills_shop_date      ON bills (shop_id, is_deleted, bill_date DESC);
CREATE INDEX idx_bills_customer       ON bills (shop_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_bill_items_bill      ON bill_items (shop_id, bill_id, line_order);
CREATE INDEX idx_products_shop_name   ON products (shop_id, is_active, name);
CREATE INDEX idx_history_product_time ON product_history (shop_id, product_id, created_at DESC);
CREATE INDEX idx_audit_shop_time      ON audit_logs (shop_id, created_at DESC);
```

### 4.2 Stock Concurrency & Atomic Validation Rules
The v1.0 behavior `Math.max(0, oldStock - qty)` silently clamped stock to zero and permitted overselling. In Cloud 2.0, **silent stock clamping is eliminated**:
1. **Deterministic Lock Ordering (Deadlock Prevention):** Inside `create_bill_atomic`, `update_bill_atomic`, and `restore_bill_atomic`, all distinct non-null `product_id` values involved in the bill (for `update_bill_atomic`, the union of old and new `product_id`s) are sorted in ascending UUID order and locked via `SELECT ... FROM products WHERE shop_id = v_shop_id AND id = ANY(v_sorted_ids) ORDER BY id FOR UPDATE`.
2. **Pre-Deduction Validation (`create_bill_atomic` & `restore_bill_atomic`):**
   - Aggregate requested quantity per `product_id` (handles bills where the same product appears on two rows!).
   - Verify every `product_id` exists in `v_shop_id` and `is_active = true`.
   - If `product.track_inventory = true` and `product.stock < requested_qty`, **immediately raise an exception** (`RAISE EXCEPTION 'INSUFFICIENT_STOCK:%:%:%:%', prod.product_code, prod.name, prod.stock, requested_qty USING ERRCODE = 'P0001'`).
   - PostgreSQL rolls back the entire transaction—no bill, no items, no sequence increment (`bill_sequences` lock rolls back!), no customer balance update, and no partial stock mutation.
3. **Edit Net-Delta Validation (`update_bill_atomic`):**
   - Compute `old_qty` per `product_id` from existing `bill_items` and `new_qty` from incoming items.
   - `net_deduction = new_qty - old_qty`.
   - If `net_deduction > 0` and `track_inventory = true`, verify `product.stock >= net_deduction`. If insufficient, raise `INSUFFICIENT_STOCK` and roll back completely—preserving the original bill, items, stock, and customer totals.
4. **Ad-Hoc Quick Add Items (`product_id IS NULL`):**
   - Quick Add `"Add to Bill"` items are explicitly non-catalog items (`product_id IS NULL`) and bypass inventory locking. Quick Add `"Save to Products & Add to Bill"` must create the product with sufficient opening stock first (or mark `track_inventory = false` if intentionally unstocked).

### 4.3 Customer Matching & Consistency Rules
1. **Walk-in Standardization:** If `customer_name` is blank or case-insensitively matches `'walk-in'`/`'walk-in customer'` *and* `customer_phone` is blank, store `bills.customer_id = NULL` and `bills.customer_name = 'Walk-in Customer'`. Walk-in bills never pollute or merge into a shared `customers` row.
2. **Phone Normalization:** Strip non-digit characters; if 12 digits starting with `91` (or 11 starting with `0`), normalize to 10 digits.
3. **Matching Priority:**
   - If normalized `phone <> ''`: match `WHERE shop_id = v_shop_id AND phone = v_phone`.
   - Else (named customer without phone): match `WHERE shop_id = v_shop_id AND phone = '' AND lower(trim(name)) = lower(trim(v_name))`.
   - Never overwrite an existing customer's `name` or `phone` automatically during billing; only backfill `address` if currently empty.
4. **Balance Consistency:** Customer `total_bills` and `total_amount` are updated atomically inside `create_bill_atomic`, `update_bill_atomic` (handling customer reassignment cleanly), `soft_delete_bill_atomic`, and `restore_bill_atomic` while holding `FOR UPDATE` on the affected `customers` row(s).

### 4.4 Server-Side Bill Calculation & Edit Conflict Handling
- **Server-Side Recalculation:** `create_bill_atomic` and `update_bill_atomic` compute `base_amount`, `discount_amount`, `taxable_amount`, `gst_amount`, `row_total`, `subtotal`, `total_item_discount`, `total_taxable`, `total_gst`, `bill_discount`, `round_off`, and `grand_total` inside PostgreSQL using `ROUND(val, 2)` and `ROUND(after_gst - bill_discount, 0)` matching `BillingCalculator.js`.
  - If the client passes `expected_grand_total` and `ABS(server_grand_total - expected_grand_total) > 0.01`, the RPC rejects with `TOTAL_MISMATCH` rather than silently storing mismatched totals.
  - Rejects `bill_discount > after_gst`, `qty <= 0`, `rate < 0`, `disc_pct NOT BETWEEN 0 AND 100`, or `gst_pct NOT IN (0, 5, 12, 18, 28)` (when strict GST validation is enabled; otherwise `0..50`).
- **Optimistic Edit Locking:** `update_bill_atomic` requires `p_expected_version`. It locks the bill (`SELECT ... FROM bills WHERE id = p_bill_id AND shop_id = v_shop_id FOR UPDATE`). If `bill.is_deleted = true`, it rejects (`CANNOT_EDIT_DELETED_BILL`). If `bill.version <> p_expected_version`, it raises `CONFLICT_STALE_BILL` (mapped to HTTP `409 Conflict`) so the operator refreshes and inspects the latest version before overwriting another terminal's changes.

---

## 5. Multi-Tenant Data Security, Permissions & Complete RLS Model

### 5.1 Resolving the RPC vs. RLS Security Model (3-Layer Defense)
Direct PostgREST table writes (`INSERT`/`UPDATE`/`DELETE`) on sensitive transactional and audit tables (`bills`, `bill_items`, `bill_sequences`, `product_history`, `audit_logs`, `shops`, `user_profiles`, `shop_settings`) are **prohibited** for `authenticated` clients. Because PostgreSQL `SECURITY INVOKER` functions run with the caller's privileges and RLS identity, `SECURITY INVOKER` billing RPCs would be blocked by those same RLS write denials.

Therefore, Cloud 2.0 uses a **strictly layered `SECURITY DEFINER` RPC architecture** combining PostgreSQL `REVOKE`/`GRANT`, `FORCE ROW LEVEL SECURITY`, and server-side RPC authorization:

1. **Layer 1 — PostgreSQL Privilege Grants (`REVOKE` / `GRANT`):**
   - `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon;` — Zero unauthenticated table access.
   - `REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon;` — Zero unauthenticated RPC execution.
   - `authenticated` receives `SELECT` only on permitted tables (and `INSERT`/`UPDATE` only where direct CRUD is intentionally allowed, such as `customers` non-aggregate fields, or routed via RPCs). Direct `INSERT`/`UPDATE`/`DELETE` on `bills`, `bill_items`, `bill_sequences`, `product_history`, `audit_logs`, `products`, `product_costs`, `shops`, `shop_settings`, and `user_profiles` are revoked from `authenticated` (with `user_profiles` allowing `UPDATE (full_name)` only).
   - `EXECUTE` on each `SECURITY DEFINER` RPC is explicitly granted to `authenticated` (never `anon` or `PUBLIC`).
2. **Layer 2 — `FORCE ROW LEVEL SECURITY` (`RLS`) & Privileged RPC Owner:**
   - Every table enables `ALTER TABLE ... ENABLE ROW LEVEL SECURITY; ALTER TABLE ... FORCE ROW LEVEL SECURITY;`.
   - Under `FORCE ROW LEVEL SECURITY`, even the table owner is subject to RLS unless the role holds `BYPASSRLS`. In Supabase, `SECURITY DEFINER` functions owned by `postgres` (`BYPASSRLS`) safely bypass RLS *only inside the controlled SQL function body*, while `authenticated` users querying PostgREST directly remain bound by `FORCE RLS`.
   - Every `SELECT` policy isolates tenants via `shop_id = private.current_shop_id()`. Write policies on RPC-only tables omit permissive client policies (`WITH CHECK (false)`), providing defense-in-depth if any grant were ever misconfigured.
3. **Layer 3 — Mandatory `SECURITY DEFINER` Internal Guards & Zero Client Trust:**
   Every `SECURITY DEFINER` RPC enforces all five invariants before touching any row:
   ```sql
   -- Example mandatory preamble inside every SECURITY DEFINER RPC
   -- Function header: SECURITY DEFINER SET search_path = pg_catalog, public, private
   v_uid := auth.uid();
   IF v_uid IS NULL THEN
     RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '28000';
   END IF;

   SELECT shop_id, role, is_active
     INTO v_shop_id, v_role, v_active
   FROM public.user_profiles
   WHERE id = v_uid;

   IF NOT FOUND OR NOT v_active THEN
     RAISE EXCEPTION 'FORBIDDEN_NO_ACTIVE_MEMBERSHIP' USING ERRCODE = '42501';
   END IF;

   -- Role check tailored per RPC (e.g., ('owner','manager') for edit/delete)
   IF v_role NOT IN ('owner', 'manager', 'cashier') THEN
     RAISE EXCEPTION 'FORBIDDEN_ROLE' USING ERRCODE = '42501';
   END IF;
   ```
   - **Fixed `search_path`:** `SET search_path = pg_catalog, public, private` (omitting `pg_temp` to eliminate search-path shadowing attacks).
   - **Zero client-supplied `shop_id`:** No RPC parameter accepts `shop_id`; `v_shop_id` is always derived from `user_profiles` via `auth.uid()`.
   - **No exposed `service_role` keys:** Browser clients only embed the Supabase `anon` key and authenticate with user JWTs. `service_role` exists exclusively in server-side Edge Functions (`manage-staff`, scheduled `export-backup`, `import-legacy-backup`).

### 5.2 Membership Helpers & Anti-Tampering Guards
```sql
CREATE OR REPLACE FUNCTION private.current_shop_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT shop_id FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS public.user_role LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT role FROM public.user_profiles
  WHERE id = auth.uid() AND is_active = true
  LIMIT 1;
$$;
```
- **Preventing Client-Side `shop_id` or `role` Escalation:** Direct `INSERT`/`DELETE` on `user_profiles` and `shops` are revoked and denied by RLS; column-level `REVOKE UPDATE ON public.user_profiles FROM authenticated; GRANT UPDATE (full_name) ON public.user_profiles TO authenticated;` plus a `BEFORE UPDATE` trigger prevents changing `id`, `shop_id`, `role`, `email`, or `is_active`.

### 5.3 Complete Table Grants & Row-Level Security (RLS) Matrix
All 11 tables enable `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`. `anon` has **zero** grants.

| Table | `authenticated` Grants | `SELECT` RLS Policy | `INSERT` / `UPDATE` / `DELETE` Enforcement |
| :--- | :--- | :--- | :--- |
| **`shops`** | `SELECT` only | `id = private.current_shop_id()` | Direct writes revoked/denied. Updated only via `update_shop_profile` RPC (`owner` only). |
| **`user_profiles`** | `SELECT`, `UPDATE (full_name)` | `id = auth.uid()` OR (`shop_id = private.current_shop_id() AND private.current_user_role() IN ('owner','manager')`) | `INSERT`/`DELETE` revoked/denied (Edge Function `manage-staff` via `service_role`). `UPDATE` restricted to `id = auth.uid()` + `full_name` column + trigger blocking `shop_id`/`role`/`is_active` changes. |
| **`shop_settings`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Updated only via `update_shop_settings` RPC (`owner`/`manager`). |
| **`products`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Created/updated via `upsert_product_atomic` (`owner`/`manager`, plus Quick Add RPC if enabled) and soft-archived via `archive_product_atomic` (`owner`/`manager`). Hard delete blocked by `ON DELETE RESTRICT` when referenced. |
| **`product_costs`** | `SELECT` only | `shop_id = private.current_shop_id() AND private.current_user_role() IN ('owner','manager','accountant')` | **Hidden from `cashier` at DB layer.** Writes only via `upsert_product_atomic` (`owner`/`manager`). |
| **`product_history`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Inserted solely by `SECURITY DEFINER` billing/product RPCs; `UPDATE`/`DELETE` blocked by immutability trigger (`trg_product_history_immutable`) and `ON DELETE RESTRICT` FK. |
| **`customers`** | `SELECT`, `INSERT`, `UPDATE (name, phone, address, notes)` | `shop_id = private.current_shop_id()` | `INSERT`/`UPDATE` require `shop_id = private.current_shop_id() AND role IN ('owner','manager','cashier')`; trigger prevents client writes to `total_bills`/`total_amount`/`last_purchase_date`. `DELETE` revoked; soft-archive via `archive_customer_atomic` (`owner`/`manager`). |
| **`bill_sequences`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Incremented solely inside `create_bill_atomic()` (`FOR UPDATE`). |
| **`bills`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Mutated solely via `create_bill_atomic` (`owner`/`manager`/`cashier`), `update_bill_atomic` (`owner`/`manager`), `soft_delete_bill_atomic` (`owner`/`manager`), `restore_bill_atomic` (`owner`/`manager`), `update_bill_payment_mode` (`owner`/`manager`), and `permanent_delete_bill_atomic` (`owner` only). |
| **`bill_items`** | `SELECT` only | `shop_id = private.current_shop_id()` | Direct writes revoked/denied. Mutated solely inside `create_bill_atomic` / `update_bill_atomic` / `permanent_delete_bill_atomic`. |
| **`audit_logs`** | `SELECT` only | `shop_id = private.current_shop_id() AND private.current_user_role() IN ('owner','manager','accountant')` | Direct writes revoked/denied. Inserted solely by `SECURITY DEFINER` RPCs / Edge Functions; `UPDATE`/`DELETE` blocked by `trg_audit_logs_immutable`. |

**Storage Bucket Policies (`storage.objects`):**
- Path prefix convention: `{shop_id}/...`.
- RLS checks `(storage.foldername(name))[1] = private.current_shop_id()::text` and enforces role permissions (`shop-assets` writable by `owner`/`manager`, `invoices` writable by `owner`/`manager`/`cashier`, `backups` readable/writable by `owner` only).

---

## 6. API Design Proposal

All multi-table writes and privileged mutations execute via **`SECURITY DEFINER` PL/pgSQL RPCs** (`SET search_path = pg_catalog, public, private`, `REVOKE ALL FROM PUBLIC, anon`, `GRANT EXECUTE TO authenticated`):

1. **`POST /rest/v1/rpc/create_bill_atomic`** *(Roles: `owner`, `manager`, `cashier`)* — Verifies `auth.uid()` & active `shop_id`, checks `client_idempotency_key`, locks `bill_sequences` (`FOR UPDATE`) to issue `SVMH-YYYYMM-NNNN`, recomputes totals, locks & validates product stock (`FOR UPDATE`, rejecting on insufficiency), upserts customer, inserts `bills` + `bill_items` + `product_history` + `audit_logs`.
2. **`POST /rest/v1/rpc/update_bill_atomic`** *(Roles: `owner`, `manager`)* — Checks `version = p_expected_version` (`409` on conflict), locks & validates net stock delta, restores/re-deducts stock, reconciles old/new customer aggregates, updates bill preserving `bill_no`.
3. **`POST /rest/v1/rpc/update_bill_payment_mode`** *(Roles: `owner`, `manager`)* — Updates `payment_mode`, increments `version`, writes `audit_logs`.
4. **`POST /rest/v1/rpc/soft_delete_bill_atomic`** & **`restore_bill_atomic`** *(Roles: `owner`, `manager`)* — `restore_bill_atomic` re-validates `stock >= qty` before restoring from Trash.
5. **`POST /rest/v1/rpc/permanent_delete_bill_atomic`** *(Role: `owner` only)* — Enforces `is_deleted = true` before hard deletion and writes `audit_logs`.
6. **`POST /rest/v1/rpc/upsert_product_atomic`** & **`archive_product_atomic`** *(Roles: `owner`, `manager`; optional Quick Add subset for `cashier` if enabled)* — Atomically updates `products` + `product_costs` + `product_history`; `archive_product_atomic` sets `is_active = false` so `product_history` and `bill_items` remain intact.
7. **`POST /rest/v1/rpc/update_shop_settings`** *(Roles: `owner`, `manager`)* & **`update_shop_profile`** *(Role: `owner` only)*.
8. **Edge Functions (Deno, `service_role` confined server-side):**
   - `POST /functions/v1/manage-staff` — Verifies caller JWT belongs to `owner` of `shop_id`; invites/deactivates staff or updates roles.
   - `POST /functions/v1/export-backup` — Generates v1.0-compatible JSON snapshot from PostgreSQL into `backups/`.
   - `POST /functions/v1/import-legacy-backup` — Runs `dryRun=true` reconciliation or transactional import.

---

## 7. Offline Billing Architecture & Synchronization Lifecycle

Counter billing must survive temporary internet dropouts without corrupting invoice sequences or stock integrity.

### 7.1 Offline Invoice State Machine
```
[DRAFT_LOCAL] ──(Save while Offline)──▶ [PENDING_SYNC] (IndexedDB sync_outbox)
                                               │
                                    (Internet Restored)
                                               ▼
                                          [SYNCING]
                                         /         \
                        (Server Commit) /           \ (INSUFFICIENT_STOCK / Validation Err)
                                       ▼             ▼
                                  [SYNCED]     [SYNC_CONFLICT]
                           (Official SVMH-#)   (Operator Resolution Queue)
```

### 7.2 Rules Preventing Sequence & Stock Corruption
1. **Official vs. Temporary Reference Separation:**
   - Offline bills **never** generate or occupy a `SVMH-YYYYMM-NNNN` number.
   - Each browser terminal gets a persistent `terminal_id` (`T1`, `T2`, ...) and generates a temporary local reference `OFFLINE-{terminal_id}-{YYYYMMDD}-{localSeq}` plus a `client_idempotency_key` (UUIDv4).
   - `bills.bill_no` in PostgreSQL accepts **only** server-generated `SVMH-YYYYMM-NNNN` (enforced via `CHECK (bill_no ~ '^SVMH-[0-9]{6}-[0-9]{4,}$')`), while storing the temporary reference in `bills.offline_ref`.
2. **Printing Before Cloud Confirmation:**
   - **Online Save (Normal Path):** `Billing.js` awaits `create_bill_atomic()` (~150–300ms) before printing so the receipt prints with the official `SVMH-YYYYMM-NNNN`.
   - **Offline Save:** `InvoicePreview.js` renders a prominent **"PROVISIONAL / OFFLINE RECEIPT"** banner showing `Ref: OFFLINE-T1-...` and `"Official Tax Invoice No. pending cloud sync"`. Once synced, the operator can view/reprint the official `SVMH-YYYYMM-NNNN` invoice from Dashboard.
   - **Policy Guardrail for GST Bills:** Shops may optionally configure `allowOfflineGstBills = false` in `shop_settings` if strict GST compliance requires official tax invoice numbers at the moment of dispatch.
3. **Multi-Terminal Reconnection & Conflict Handling:**
   - Multiple offline terminals sync sequentially per terminal (FIFO by `created_at_client`) through `create_bill_atomic()`.
   - Because `bill_sequences` uses `FOR UPDATE` in PostgreSQL, Terminal 1 and Terminal 2 receive distinct, gapless `SVMH-YYYYMM-NNNN` numbers in server-arrival order—zero duplicate invoice numbers.
   - **Idempotency:** If a network drop occurs after the server commits `create_bill_atomic()` but before the client receives the HTTP 200 response, retrying with the same `client_idempotency_key` hits `UNIQUE (shop_id, client_idempotency_key)` and returns the already-committed bill without double-deducting stock.
   - **Stock Exhaustion Upon Reconnect:** If two offline terminals sold the same last units, the first terminal succeeds and the second receives `INSUFFICIENT_STOCK`. The second bill stays in `[SYNC_CONFLICT]` in the terminal's Outbox UI with a persistent alert banner so a manager can adjust physical stock count or edit the queued bill before retrying.
   - **Local UX Constraint:** While offline, editing *already-synced* cloud bills is disabled (`Read-Only / Offline`) to avoid multi-terminal edit divergence.

---

## 8. Data Migration Strategy (Local → Cloud)

### 8.1 Resolving Existing IndexedDB & Local Storage Limitations
Our audit identified critical reliability gaps in the existing v1.0 local persistence:
- `DB.init()` never calls `_checkAndRecoverFromIndexedDB()`, and `_syncToIndexedDB()` omits `settings` and `meta` (`billCounter`) while running unawaited async writes.
- `DB.restoreData()` writes `deletedBills` to `deleted_bills`, which `DB.Bills.deleted()` ignores.
- `DB.updateBill()` duplicates `items` inside `bills` objects alongside `bill_items`.

Therefore, migration **cannot blindly copy IndexedDB**; it must execute a **deterministic Source-of-Truth Extraction & Reconciliation Pipeline**:

### 8.2 Source-of-Truth Selection Strategy
1. **Inspect All Local Sources (Read-Only):**
   - Source A: `localStorage` (`svmh_products`, `svmh_customers`, `svmh_bills`, `svmh_bill_items`, `svmh_product_history`, `svmh_settings`, `svmh_meta`).
   - Source B: `IndexedDB` (`SVMH_Billing_DurableStore` object stores).
   - Source C: Operator-supplied `BillingSystem_Backup_*.json` / `.zip` file (if migrating from a separate backup or if `localStorage` was cleared).
2. **Automated Scoring & Selection:**
   - Prefer `localStorage` if non-empty and `bills.length >= indexedDB.bills.length` and `max(updatedAt)` is equal or newer.
   - Fall back to `IndexedDB` if `localStorage` is empty/corrupted, supplemented by `settings`/`meta` from `localStorage` or user confirmation if missing from `IndexedDB`.
   - Display a **Source Comparison Summary** (record counts, latest bill date, highest `billNo`, total revenue) for explicit operator sign-off before upload.
3. **Immutable Preservation:**
   - **Never overwrite, clear, or mutate `localStorage` or `IndexedDB`** during extraction or migration.
   - Force-download a timestamped pre-migration archive (`PreMigration_Snapshot_YYYY-MM-DD_HH-mm.json`) with its SHA-256 checksum before calling the cloud importer.

### 8.3 Pre-Migration Checksums, Deduplication & Financial Reconciliation
1. **Pre-Migration Manifest (Computed Client-Side & Verified Server-Side):**
   - Record counts: `products`, `customers`, `active_bills`, `deleted_bills`, `bill_items`, `product_history`.
   - Financial totals (active bills): `SUM(subtotal)`, `SUM(totalGst)`, `SUM(billDiscount)`, `SUM(roundOff)`, `SUM(grandTotal)`.
   - Inventory checksum: `SUM(stock)` across all products.
   - SHA-256 digest of canonical normalized JSON tables.
2. **Handling Duplicate Customers:**
   - Walk-in bills (`name` blank or `'Walk-in Customer'` with empty `phone`) map to `customer_id = NULL`, `customer_name = 'Walk-in Customer'`.
   - Remaining customers are deduplicated by `(normalized_phone)` first, then `(lower(trim(name)))` for phone-less entries. Merged records keep `legacy_id` mappings in migration metadata, and `total_bills` / `total_amount` / `last_purchase_date` are recomputed from actual imported active `bills`.
3. **Handling Duplicate or Malformed Invoice Numbers:**
   - Dry-run checks all active + deleted `bills` for duplicate or missing `bill_no`.
   - **Zero Silent Mutation:** If any duplicate `bill_no` is found in historical data, dry-run pauses and lists the conflicting records (date, customer, amount) so the owner can choose to keep one and reassign the other to a suffix/next available sequence (recording the original in `audit_logs` + `legacy_id`), rather than silently changing an invoice number behind the user's back.
4. **Post-Import Verification Gate:**
   - An Edge Function transaction (`import-legacy-backup`) imports all tables atomically, seeds `bill_sequences` per `YYYYMM` (`MAX(seq)` across active + deleted bills), and returns a reconciliation table comparing Source vs. PostgreSQL counts, `SUM(grandTotal)`, `SUM(totalGst)`, and `SUM(stock)`. Any variance aborts and rolls back the import transaction.

---

## 9. Backup, Recovery & Operational Continuity

### 9.1 Backup Tiers: Database Backups vs. JSON Exports

| Dimension | **PostgreSQL Backups (Automated Daily + PITR)** | **Application JSON Exports (`export-backup` Edge Function)** |
| :--- | :--- | :--- |
| **Mechanism** | Physical/WAL-level managed PostgreSQL snapshots & WAL archiving. | Logical SQL query serialized into `SVMH_BILLING_SYSTEM` JSON in private `backups/` bucket. |
| **What Is Included** | All tables, UUIDs, `bill_sequences`, `audit_logs`, RLS policies, constraints, exact relational integrity. | Business tables (`products`, `customers`, `bills`, `billItems`, `productHistory`, `settings`, `meta`) — **no** `auth.users` or Storage binaries. |
| **Primary Purpose** | Primary disaster recovery (corrupted migration, accidental bulk delete, region outage) with second-level PITR. | Portable off-cloud archive, accounting audit, and **emergency v1.0 local rollback** via `DB.restoreData()`. |
| **Frequency & Retention** | **Daily Snapshot:** Daily at 23:00 IST (7–30 days).<br>**PITR WAL:** Continuous (RPO < 5 min, 7-day retention when PITR add-on enabled). | **Daily Export:** 21:00 IST (90-day retention).<br>**Monthly Archive:** 1st of month (12-month retention).<br>**Pre-Migration / Pre-Restore:** Retained permanently or 180 days. |

### 9.2 Tested Restoration Procedure
Before production cutover (and quarterly thereafter):
1. **Provision Staging Branch/Database:** Spin up an isolated staging DB from the latest PITR timestamp or daily backup.
2. **Validate Integrity:** Verify `COUNT(*)` and `SUM(grand_total)` on `bills WHERE is_deleted = false`, confirm `bill_sequences` matches `MAX(bill_no)` per month, and verify RLS blocks cross-shop access.
3. **Test v1.0 Fallback Path:** Download the latest JSON export from `backups/` and import it into an isolated v1.0 local browser profile via `Settings → Restore` to confirm emergency offline continuity works end-to-end.
4. **Target Recovery Objectives:**
   - **With Supabase Pro + PITR:** RPO ≤ 5 minutes, RTO ≤ 1 hour.
   - **With Supabase Pro (Daily Backups only) + Hourly Edge JSON Mirror:** RPO ≤ 1 hour (or 24h for full DB snapshot), RTO ≤ 2 hours.

---

## 10. Cost & Deployment Analysis

### 10.1 Plan & Infrastructure Requirements
- **Why Free Tier Is Unsuitable for Production:** Supabase Free Tier ($0/mo) pauses projects after 7 days of inactivity, includes **no automated backups**, **no PITR**, and strict egress/connection limits. It may only be used for Phase 2/3 development and staging.

### 10.2 Monthly & Annual Cost Breakdown (USD Estimates)

| Component | Tier / Service | Est. Cost | Capabilities & Justification |
| :--- | :--- | :--- | :--- |
| **Database, Auth, Realtime, Storage (Staging/Dev)** | Supabase Free | **$0 / mo** | Development & pre-production testing only. |
| **Database, Auth, Realtime, Storage (Production Baseline)** | **Supabase Pro** | **$25 / mo** | No auto-pause, 8 GB Postgres, 100 GB Storage, 250 GB egress, **daily automated backups (7-day retention)**. |
| **Point-in-Time Recovery (Optional / Recommended for High Volume)** | Supabase PITR Add-on (7-day) | **+$100 / mo** | Continuous WAL archiving for second-level rollback (RPO < 5 min). *(14-day PITR is +$200/mo.)* |
| **Frontend Static Hosting** | **Cloudflare Pages** (Free) | **$0 / mo** | Unlimited bandwidth, global edge CDN, automatic TLS 1.3 HTTPS, instant atomic rollbacks. |
| **Off-Site Backup Mirror (Optional)** | Cloudflare R2 / S3 (<10 GB) | **< $1 / mo** | Independent off-provider copy of daily JSON exports & archived PDFs (eliminates single-vendor risk). |
| **Custom Domain** | `.in` / `.com` Registrar | **~$12 / yr** | Branded HTTPS access (`billing.svmhardware.in`). |

**Total Production Operating Cost:**
- **Standard Shop Deployment (Pro + Daily Backups + Hourly/Daily Edge JSON Mirror to R2):** **~$26 / month** (~₹2,200/month).
- **Enterprise/Zero-RPO Deployment (Pro + 7-Day PITR Add-on):** **~$126 / month** (~₹10,600/month).

---

## 11. Proposed Operational Policy Defaults (Pending Owner Confirmation)

The following five operational defaults are proposed for Cloud 2.0 and remain **open for final owner confirmation** prior to Phase 2/3 implementation:

1. **Strict Stock Enforcement (No Negative Stock):** Negative stock is disallowed. Perform a physical stock reconciliation on `0`-stock items during migration/cutover before enabling strict stock rejection (`track_inventory = true` on counted catalog items; `product_id IS NULL` Quick Add or `track_inventory = false` for unstocked miscellaneous items).
2. **Offline Final GST Tax Invoices Disabled:** `allowOfflineGstBills = false` by default. Offline mode permits Normal provisional receipts (`OFFLINE-T#...`, watermarked `"PROVISIONAL / OFFLINE RECEIPT"`) clearly distinguished from official server-issued Tax Invoices (`SVMH-YYYYMM-NNNN`).
3. **Production Hosting & Backup Baseline:** Start on **Supabase Pro** ($25/mo base, daily automated DB backups) + **Cloudflare Pages** ($0/mo) + **independent off-site backup mirror** (e.g., Cloudflare R2 <$1/mo), subject to verified pricing at provisioning and passing a staging restore test drill before production cutover.
4. **Role & Cost-Price Authorization:** `cashier` accounts cannot view `purchase_price` (enforced via `product_costs` RLS). Saved bill edits, payment-mode edits, soft-deletes, and restores require `manager` or `owner` authorization; permanent deletion from Trash requires `owner`.
5. **v1.0 Bug Fixes in Phase 3:** All 5 audited v1.0 defects (`Billing.js` row GST % override, `Reports.js` product export `rows` ReferenceError, UTC vs. local `_todayISO()` mismatch, `restoreData()` `deleted_bills` key mismatch, and IndexedDB `settings`/`meta` sync & recovery wiring) will be fixed and regression-tested in Phase 3.

---

## 12. Risks & Rollback Strategy

| Risk | Severity | Mitigation |
| :--- | :---: | :--- |
| **Overselling / negative stock under concurrency** | High | Removed `GREATEST(0, ...)`; deterministic `FOR UPDATE` product row locking + strict `stock >= qty` rejection + full ACID rollback. |
| **Cross-tenant data leakage or privilege escalation** | Critical | Composite `(shop_id, id)` FKs, `FORCE RLS` on all 11 tables, `SECURITY DEFINER` RPCs (`SET search_path = pg_catalog, public, private`, `auth.uid()` + role checks, no client `shop_id`), and `product_costs` RLS isolation. |
| **Loss of audit trail on product removal** | High | `ON DELETE RESTRICT` on `product_history`, `bill_items`, and `bills`; immutable audit triggers; soft-archival (`is_active = false`) instead of hard deletion. |
| **Duplicate or gapped invoice numbers offline** | High | Offline bills use `OFFLINE-T#...` provisional receipts; official `SVMH-YYYYMM-NNNN` assigned strictly server-side via `bill_sequences` + `client_idempotency_key`. |
| **Internet outage at billing counter** | High | Local `IndexedDB` cache keeps search/pricing instant; `sync_outbox` queues offline bills with idempotent sync & stock-conflict resolution UI. |
| **Data corruption during local-to-cloud migration** | Critical | Read-only local extraction, SHA-256 + financial reconciliation dry-run, immutable pre-migration backup, and atomic rollback on any discrepancy. |
| **Breaking keyboard shortcuts or counter speed** | High | Zero modifications to `BillingCalculator.js`, `KeyboardShortcuts.js`, `ProductSearch.js`, or `<1ms` `_cache` reads. |

### Rollback Strategy
1. **Instant App Rollback:** Toggle `storageMode: 'local'` (or roll back Cloudflare Pages deployment in 1 click) to revert immediately to local `localStorage` + `IndexedDB` execution.
2. **Data Rollback (Cloud → Local):** Download the latest `export-backup` v1.0-compatible JSON snapshot and restore via `Settings → Restore` on any counter PC.
3. **Database Rollback:** Restore via Supabase Pro daily backup or PITR (if enabled) with full `audit_logs` traceability.

---

## 13. Step-by-Step Implementation Roadmap (Post-Approval)

- **Phase 2 — Cloud Schema, Composite FKs, `FORCE RLS` & `SECURITY DEFINER` RPCs:** Provision Supabase dev/prod projects (`ap-south-1`), apply hardened schema (`product_costs`, `ON DELETE RESTRICT`, immutability triggers), `private` helpers, table `REVOKE`/`GRANT`, `FORCE RLS`, Storage policies, and hardened `SECURITY DEFINER` RPCs.
- **Phase 3 — Client Auth, `DB` Adapter, Offline Outbox & Bug Fixes:** Integrate `@supabase/supabase-js` UMD, login/lock screen, `_cache` + `IndexedDB` + `sync_outbox`, live `Navbar.js` sync badge, and resolve the 5 audited v1.0 bugs while preserving all keyboard shortcuts.
- **Phase 4 — Migration Tooling & Dry-Run Verification:** Deploy `import-legacy-backup` and `export-backup` Edge Functions; execute source-of-truth extraction, duplicate audit, checksum verification, and automated tests (`tests/run-tests.js` + concurrency/offline/RLS tests).
- **Phase 5 — Production Cutover & Recovery Drill:** Deploy frontend to Cloudflare Pages, execute a staging backup-restore drill, pilot on 1 counter + 1 owner laptop for 48 hours, then roll out to all devices.

---

*End of Phase 1.2 Final Security & Operational Review Architecture Plan. Awaiting explicit owner approval before proceeding to Phase 2.*
