-- ============================================================================
-- Migration 0001: Core Multi-Tenant Schema (PostgreSQL 15+ / Supabase)
-- Project: Sree Vel Murugan Hardware and Tiles – Billing System 2.0
-- Spec: CLOUD-ARCHITECTURE-PLAN.md (Revision 1.2)
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- Role enum for shop staff RBAC
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.user_role AS ENUM ('owner', 'manager', 'cashier', 'accountant');
  END IF;
END
$$;

-- 1. Shops (Tenant Root)
CREATE TABLE public.shops (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL CHECK (length(trim(name)) > 0),
  gstin       TEXT NOT NULL DEFAULT '',
  address     TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. User Profiles & RBAC (1:1 with auth.users)
CREATE TABLE public.user_profiles (
  id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  shop_id     UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  full_name   TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  email       TEXT NOT NULL CHECK (length(trim(email)) > 0),
  role        public.user_role NOT NULL DEFAULT 'cashier',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id)
);

-- 3. Shop Settings (1:1 per shop)
CREATE TABLE public.shop_settings (
  shop_id                 UUID PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  shop_name               TEXT NOT NULL DEFAULT 'Sree Vel Murugan Hardware and Tiles',
  gstin                   TEXT NOT NULL DEFAULT '33ARRPJ3902G3ZU',
  address                 TEXT NOT NULL DEFAULT 'No.143, Kundrathur Main Road, Porur, Chennai - 600116',
  phone                   TEXT NOT NULL DEFAULT '7305274926 / 9840461152',
  default_payment_mode    TEXT NOT NULL DEFAULT 'Cash'
                            CHECK (default_payment_mode IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit')),
  footer_text             TEXT NOT NULL DEFAULT 'Thank you for your business! Goods once sold cannot be returned.',
  thermal_printer         BOOLEAN NOT NULL DEFAULT false,
  a4_printer              BOOLEAN NOT NULL DEFAULT true,
  allow_offline_gst_bills BOOLEAN NOT NULL DEFAULT false, -- Approved Policy #2 default
  logo_storage_path       TEXT,
  updated_by              UUID REFERENCES auth.users(id),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Products Catalogue (Cashier-safe public catalog columns)
CREATE TABLE public.products (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id         UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_code    TEXT NOT NULL CHECK (length(trim(product_code)) > 0),
  name            TEXT NOT NULL CHECK (length(trim(name)) >= 2),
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
  version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by      UUID REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  UNIQUE (shop_id, product_code)
);

-- 5. Product Purchase Costs (1:1 Confidential Table – Hidden from Cashiers via RLS)
CREATE TABLE public.product_costs (
  shop_id         UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL,
  purchase_price  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  updated_by      UUID REFERENCES auth.users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, product_id),
  FOREIGN KEY (shop_id, product_id)
    REFERENCES public.products(shop_id, id) ON DELETE RESTRICT
);

-- 6. Product Stock & Price History Ledger (Strictly Append-Only / Immutable)
CREATE TABLE public.product_history (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL,
  event_type  TEXT NOT NULL CHECK (event_type IN ('created', 'edited', 'stock_update', 'archived')),
  qty_delta   NUMERIC(12,3),
  stock_after NUMERIC(12,3),
  description TEXT NOT NULL,
  bill_no     TEXT,
  actor_id    UUID REFERENCES auth.users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (shop_id, product_id)
    REFERENCES public.products(shop_id, id) ON DELETE RESTRICT
);

-- 7. Customers
CREATE TABLE public.customers (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id             UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  legacy_id           TEXT,
  name                TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone               TEXT NOT NULL DEFAULT '',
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

CREATE UNIQUE INDEX idx_customers_shop_phone
  ON public.customers (shop_id, phone) WHERE phone <> '';

CREATE UNIQUE INDEX idx_customers_shop_name_nophone
  ON public.customers (shop_id, lower(trim(name))) WHERE phone = '';

-- 8. Atomic Bill Sequences (Multi-Terminal Safe)
CREATE TABLE public.bill_sequences (
  shop_id     UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  year_month  CHAR(6) NOT NULL CHECK (year_month ~ '^[0-9]{6}$'),
  last_seq    INTEGER NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  PRIMARY KEY (shop_id, year_month)
);

-- 9. Bills (Invoices)
CREATE TABLE public.bills (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id                UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  legacy_id              TEXT,
  bill_no                TEXT NOT NULL CHECK (bill_no ~ '^SVMH-[0-9]{6}-[0-9]{4,}$'),
  offline_ref            TEXT,
  bill_date              DATE NOT NULL DEFAULT CURRENT_DATE,
  customer_id            UUID,
  customer_name          TEXT NOT NULL DEFAULT 'Walk-in Customer',
  customer_phone         TEXT NOT NULL DEFAULT '',
  customer_address       TEXT NOT NULL DEFAULT '',
  bill_type              TEXT NOT NULL DEFAULT 'normal' CHECK (bill_type IN ('normal', 'gst')),
  payment_mode           TEXT NOT NULL DEFAULT 'Cash'
                           CHECK (payment_mode IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit')),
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
  version                INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  client_idempotency_key UUID,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (shop_id, id),
  UNIQUE (shop_id, bill_no),
  UNIQUE (shop_id, client_idempotency_key),
  FOREIGN KEY (shop_id, customer_id)
    REFERENCES public.customers(shop_id, id) ON DELETE RESTRICT
);

-- 10. Bill Line Items
CREATE TABLE public.bill_items (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id          UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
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
    REFERENCES public.bills(shop_id, id) ON DELETE CASCADE,
  FOREIGN KEY (shop_id, product_id)
    REFERENCES public.products(shop_id, id) ON DELETE RESTRICT
);

-- 11. Security & Operations Audit Log (Strictly Append-Only / Immutable)
CREATE TABLE public.audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id     UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  actor_id    UUID REFERENCES auth.users(id),
  action      TEXT NOT NULL CHECK (length(trim(action)) > 0),
  entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) > 0),
  entity_id   TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Performance Indexes
CREATE INDEX idx_user_profiles_shop    ON public.user_profiles (shop_id, is_active);
CREATE INDEX idx_bills_shop_date       ON public.bills (shop_id, is_deleted, bill_date DESC);
CREATE INDEX idx_bills_customer        ON public.bills (shop_id, customer_id) WHERE customer_id IS NOT NULL;
CREATE INDEX idx_bill_items_bill       ON public.bill_items (shop_id, bill_id, line_order);
CREATE INDEX idx_products_shop_name    ON public.products (shop_id, is_active, name);
CREATE INDEX idx_history_product_time  ON public.product_history (shop_id, product_id, created_at DESC);
CREATE INDEX idx_audit_shop_time       ON public.audit_logs (shop_id, created_at DESC);
