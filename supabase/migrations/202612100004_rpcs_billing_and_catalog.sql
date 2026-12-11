-- ============================================================================
-- Migration 0004: Hardened SECURITY DEFINER RPCs (Billing, Catalog, Settings)
-- Project: Sree Vel Murugan Hardware and Tiles – Billing System 2.0
-- Spec: CLOUD-ARCHITECTURE-PLAN.md (Revision 1.2) & PHASE-1.2-REVIEW.md
-- ============================================================================

-- ── Helper: Validate & compute line/bill totals matching BillingCalculator.js ─
CREATE OR REPLACE FUNCTION private.compute_bill_payload(
  p_bill_type      TEXT,
  p_bill_discount  NUMERIC,
  p_items          JSONB,
  OUT o_subtotal            NUMERIC(14,2),
  OUT o_total_item_discount NUMERIC(14,2),
  OUT o_total_taxable       NUMERIC(14,2),
  OUT o_total_gst           NUMERIC(14,2),
  OUT o_bill_discount       NUMERIC(14,2),
  OUT o_round_off           NUMERIC(8,2),
  OUT o_grand_total         NUMERIC(14,2),
  OUT o_normalized_items    JSONB
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_item          JSONB;
  v_idx           INTEGER := 0;
  v_prod_id_txt   TEXT;
  v_prod_id       UUID;
  v_prod_name     TEXT;
  v_hsn           TEXT;
  v_unit          TEXT;
  v_qty           NUMERIC(12,3);
  v_rate          NUMERIC(12,2);
  v_disc_pct      NUMERIC(5,2);
  v_gst_pct       NUMERIC(5,2);
  v_base_amt      NUMERIC(14,2);
  v_disc_amt      NUMERIC(14,2);
  v_taxable_amt   NUMERIC(14,2);
  v_gst_amt       NUMERIC(14,2);
  v_row_total     NUMERIC(14,2);
  v_after_gst     NUMERIC(14,2);
  v_grand_before  NUMERIC(14,2);
  v_items_out     JSONB := '[]'::jsonb;
BEGIN
  IF p_bill_type NOT IN ('normal', 'gst') THEN
    RAISE EXCEPTION 'INVALID_BILL_TYPE' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_BILL_ITEMS' USING ERRCODE = '22023';
  END IF;

  IF COALESCE(p_bill_discount, 0) < 0 THEN
    RAISE EXCEPTION 'INVALID_BILL_DISCOUNT' USING ERRCODE = '22023';
  END IF;

  o_subtotal := 0;
  o_total_item_discount := 0;
  o_total_taxable := 0;
  o_total_gst := 0;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_idx := v_idx + 1;
    v_prod_id_txt := NULLIF(trim(COALESCE(v_item->>'product_id', '')), '');
    IF v_prod_id_txt IS NOT NULL THEN
      BEGIN
        v_prod_id := v_prod_id_txt::uuid;
      EXCEPTION WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'INVALID_PRODUCT_ID:row_%', v_idx USING ERRCODE = '22P02';
      END;
    ELSE
      v_prod_id := NULL;
    END IF;

    v_prod_name := trim(COALESCE(v_item->>'product_name', ''));
    IF length(v_prod_name) = 0 THEN
      RAISE EXCEPTION 'MISSING_PRODUCT_NAME:row_%', v_idx USING ERRCODE = '22023';
    END IF;

    v_hsn      := trim(COALESCE(v_item->>'hsn', ''));
    v_unit     := COALESCE(NULLIF(trim(COALESCE(v_item->>'unit', '')), ''), 'Nos');
    v_qty      := COALESCE((v_item->>'qty')::numeric, 0);
    v_rate     := COALESCE((v_item->>'rate')::numeric, -1);
    v_disc_pct := COALESCE((v_item->>'disc_pct')::numeric, 0);
    v_gst_pct  := COALESCE((v_item->>'gst_pct')::numeric, 0);

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'INVALID_QTY:row_%', v_idx USING ERRCODE = '22023';
    END IF;
    IF v_rate < 0 THEN
      RAISE EXCEPTION 'INVALID_RATE:row_%', v_idx USING ERRCODE = '22023';
    END IF;
    IF v_disc_pct < 0 OR v_disc_pct > 100 THEN
      RAISE EXCEPTION 'INVALID_DISCOUNT_PCT:row_%', v_idx USING ERRCODE = '22023';
    END IF;
    IF v_gst_pct < 0 OR v_gst_pct > 50 THEN
      RAISE EXCEPTION 'INVALID_GST_PCT:row_%', v_idx USING ERRCODE = '22023';
    END IF;

    v_base_amt    := round(v_qty * v_rate, 2);
    v_disc_amt    := round(v_base_amt * v_disc_pct / 100.0, 2);
    v_taxable_amt := round(v_base_amt - v_disc_amt, 2);
    v_gst_amt     := CASE WHEN p_bill_type = 'gst'
                       THEN round(v_taxable_amt * v_gst_pct / 100.0, 2)
                       ELSE 0.00
                     END;
    v_row_total   := round(v_taxable_amt + v_gst_amt, 2);

    o_subtotal            := round(o_subtotal + v_base_amt, 2);
    o_total_item_discount := round(o_total_item_discount + v_disc_amt, 2);
    o_total_taxable       := round(o_total_taxable + v_taxable_amt, 2);
    o_total_gst           := round(o_total_gst + v_gst_amt, 2);

    v_items_out := v_items_out || jsonb_build_object(
      'line_order',      v_idx,
      'product_id',      v_prod_id,
      'product_name',    v_prod_name,
      'hsn',             v_hsn,
      'unit',            v_unit,
      'qty',             v_qty,
      'rate',            v_rate,
      'disc_pct',        v_disc_pct,
      'gst_pct',         v_gst_pct,
      'base_amount',     v_base_amt,
      'discount_amount', v_disc_amt,
      'taxable_amount',  v_taxable_amt,
      'gst_amount',      v_gst_amt,
      'row_total',       v_row_total
    );
  END LOOP;

  v_after_gst := round(o_total_taxable + o_total_gst, 2);
  o_bill_discount := round(COALESCE(p_bill_discount, 0), 2);
  IF o_bill_discount > v_after_gst THEN
    RAISE EXCEPTION 'INVALID_BILL_DISCOUNT_EXCEEDS_TOTAL' USING ERRCODE = '22023';
  END IF;

  v_grand_before := round(v_after_gst - o_bill_discount, 2);
  o_grand_total  := round(v_grand_before, 0);
  o_round_off    := round(o_grand_total - v_grand_before, 2);
  o_normalized_items := v_items_out;
END;
$$;

-- ── Helper: Atomic Customer Upsert (Walk-in returns NULL) ────────────────────
CREATE OR REPLACE FUNCTION private.resolve_bill_customer(
  p_shop_id  UUID,
  p_actor_id UUID,
  p_name     TEXT,
  p_phone    TEXT,
  p_address  TEXT,
  OUT o_customer_id   UUID,
  OUT o_customer_name TEXT,
  OUT o_customer_phone TEXT
)
LANGUAGE plpgsql
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_name    TEXT := trim(COALESCE(p_name, ''));
  v_phone   TEXT := private.normalize_phone(p_phone);
  v_addr    TEXT := trim(COALESCE(p_address, ''));
  v_is_walkin BOOLEAN;
BEGIN
  v_is_walkin := (v_phone = '' AND (v_name = '' OR lower(v_name) LIKE '%walk-in%'));
  IF v_is_walkin THEN
    o_customer_id    := NULL;
    o_customer_name  := 'Walk-in Customer';
    o_customer_phone := '';
    RETURN;
  END IF;

  IF v_name = '' THEN
    v_name := v_phone;
  END IF;

  IF v_phone <> '' THEN
    SELECT c.id, c.name, c.phone
      INTO o_customer_id, o_customer_name, o_customer_phone
    FROM public.customers AS c
    WHERE c.shop_id = p_shop_id AND c.phone = v_phone
    FOR UPDATE;
  ELSE
    SELECT c.id, c.name, c.phone
      INTO o_customer_id, o_customer_name, o_customer_phone
    FROM public.customers AS c
    WHERE c.shop_id = p_shop_id AND c.phone = '' AND lower(trim(c.name)) = lower(v_name)
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    BEGIN
      INSERT INTO public.customers (
        shop_id, name, phone, address, created_by
      ) VALUES (
        p_shop_id, v_name, v_phone, v_addr, p_actor_id
      )
      RETURNING id, name, phone
        INTO o_customer_id, o_customer_name, o_customer_phone;
    EXCEPTION WHEN unique_violation THEN
      IF v_phone <> '' THEN
        SELECT c.id, c.name, c.phone
          INTO o_customer_id, o_customer_name, o_customer_phone
        FROM public.customers AS c
        WHERE c.shop_id = p_shop_id AND c.phone = v_phone
        FOR UPDATE;
      ELSE
        SELECT c.id, c.name, c.phone
          INTO o_customer_id, o_customer_name, o_customer_phone
        FROM public.customers AS c
        WHERE c.shop_id = p_shop_id AND c.phone = '' AND lower(trim(c.name)) = lower(v_name)
        FOR UPDATE;
      END IF;
    END;
  ELSIF v_addr <> '' THEN
    UPDATE public.customers
       SET address = v_addr
     WHERE id = o_customer_id
       AND shop_id = p_shop_id
       AND address = '';
  END IF;
END;
$$;

-- ============================================================================
-- RPC 1: create_bill_atomic (Roles: owner, manager, cashier)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_bill_atomic(
  p_client_idempotency_key UUID,
  p_offline_ref            TEXT,
  p_bill_date              DATE,
  p_customer_name          TEXT,
  p_customer_phone         TEXT,
  p_customer_address       TEXT,
  p_bill_type              TEXT,
  p_payment_mode           TEXT,
  p_bill_discount          NUMERIC,
  p_expected_grand_total   NUMERIC,
  p_items                  JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid               UUID;
  v_shop_id           UUID;
  v_role              public.user_role;
  v_existing_bill     public.bills%ROWTYPE;
  v_existing_items    JSONB;
  v_bill_date         DATE := COALESCE(p_bill_date, CURRENT_DATE);
  v_offline_ref       TEXT := NULLIF(trim(COALESCE(p_offline_ref, '')), '');
  v_allow_offline_gst BOOLEAN;
  v_pay_mode          TEXT := CASE WHEN p_payment_mode IS NULL THEN 'Cash' ELSE trim(p_payment_mode) END;
  v_subtotal          NUMERIC(14,2);
  v_total_item_disc   NUMERIC(14,2);
  v_total_taxable     NUMERIC(14,2);
  v_total_gst         NUMERIC(14,2);
  v_bill_discount     NUMERIC(14,2);
  v_round_off         NUMERIC(8,2);
  v_grand_total       NUMERIC(14,2);
  v_norm_items        JSONB;
  v_cust_id           UUID;
  v_cust_name         TEXT;
  v_cust_phone        TEXT;
  v_cust_addr         TEXT := trim(COALESCE(p_customer_address, ''));
  v_ym                CHAR(6);
  v_seq               INTEGER;
  v_bill_no           TEXT;
  v_bill_row          public.bills%ROWTYPE;
  v_prod_rec          RECORD;
  v_req_prod          RECORD;
  v_new_stock         NUMERIC(12,3);
  v_item              JSONB;
  v_items_out         JSONB;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager','cashier']::public.user_role[]) AS m;

  IF p_client_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'IDEMPOTENCY_KEY_REQUIRED' USING ERRCODE = '22023';
  END IF;

  IF v_pay_mode NOT IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_MODE:%', v_pay_mode USING ERRCODE = '22023';
  END IF;

  -- Idempotency check BEFORE any sequence increment or stock lock
  SELECT * INTO v_existing_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id
    AND b.client_idempotency_key = p_client_idempotency_key;

  IF FOUND THEN
    SELECT COALESCE(jsonb_agg(to_jsonb(bi) ORDER BY bi.line_order), '[]'::jsonb)
      INTO v_existing_items
    FROM public.bill_items AS bi
    WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_existing_bill.id;

    RETURN jsonb_build_object(
      'success', true,
      'idempotent_replay', true,
      'bill', to_jsonb(v_existing_bill),
      'items', v_existing_items
    );
  END IF;

  -- Issue 2: Server-side offline GST enforcement from shop_settings (never client-supplied)
  IF v_offline_ref IS NOT NULL AND p_bill_type = 'gst' THEN
    SELECT ss.allow_offline_gst_bills
      INTO v_allow_offline_gst
    FROM public.shop_settings AS ss
    WHERE ss.shop_id = v_shop_id;

    IF NOT COALESCE(v_allow_offline_gst, false) THEN
      RAISE EXCEPTION 'OFFLINE_GST_DISABLED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Recompute & validate all line items and bill totals server-side
  SELECT c.o_subtotal, c.o_total_item_discount, c.o_total_taxable,
         c.o_total_gst, c.o_bill_discount, c.o_round_off,
         c.o_grand_total, c.o_normalized_items
    INTO v_subtotal, v_total_item_disc, v_total_taxable,
         v_total_gst, v_bill_discount, v_round_off,
         v_grand_total, v_norm_items
  FROM private.compute_bill_payload(p_bill_type, p_bill_discount, p_items) AS c;

  IF p_expected_grand_total IS NOT NULL AND abs(v_grand_total - p_expected_grand_total) > 0.01 THEN
    RAISE EXCEPTION 'TOTAL_MISMATCH:expected=%:computed=%', p_expected_grand_total, v_grand_total
      USING ERRCODE = '22023';
  END IF;

  -- Aggregate requested quantities per product_id & lock in ascending UUID order
  FOR v_req_prod IN
    SELECT (el->>'product_id')::uuid AS prod_id,
           sum((el->>'qty')::numeric) AS total_qty
    FROM jsonb_array_elements(v_norm_items) AS el
    WHERE NULLIF(el->>'product_id', '') IS NOT NULL
    GROUP BY (el->>'product_id')::uuid
    ORDER BY (el->>'product_id')::uuid ASC
  LOOP
    SELECT p.id, p.product_code, p.name, p.track_inventory, p.stock, p.is_active
      INTO v_prod_rec
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_req_prod.prod_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_prod_rec.is_active THEN
      RAISE EXCEPTION 'PRODUCT_NOT_FOUND_OR_ARCHIVED:%', v_req_prod.prod_id USING ERRCODE = 'P0001';
    END IF;

    IF v_prod_rec.track_inventory AND v_prod_rec.stock < v_req_prod.total_qty THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK:%:%:%:%',
        v_prod_rec.product_code, v_prod_rec.name, v_prod_rec.stock, v_req_prod.total_qty
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Resolve customer (locked FOR UPDATE if existing)
  SELECT r.o_customer_id, r.o_customer_name, r.o_customer_phone
    INTO v_cust_id, v_cust_name, v_cust_phone
  FROM private.resolve_bill_customer(
    v_shop_id, v_uid, p_customer_name, p_customer_phone, v_cust_addr
  ) AS r;

  -- Allocate official sequential bill number atomically
  v_ym := to_char(v_bill_date, 'YYYYMM');
  INSERT INTO public.bill_sequences (shop_id, year_month, last_seq)
  VALUES (v_shop_id, v_ym, 1)
  ON CONFLICT (shop_id, year_month)
  DO UPDATE SET last_seq = public.bill_sequences.last_seq + 1
  RETURNING last_seq INTO v_seq;

  v_bill_no := 'SVMH-' || v_ym || '-' || lpad(v_seq::text, 4, '0');

  -- Insert bill header
  INSERT INTO public.bills (
    shop_id, bill_no, offline_ref, bill_date,
    customer_id, customer_name, customer_phone, customer_address,
    bill_type, payment_mode, status, item_count,
    subtotal, total_item_discount, total_taxable, total_gst,
    bill_discount, round_off, grand_total,
    created_by, updated_by, client_idempotency_key
  ) VALUES (
    v_shop_id, v_bill_no, v_offline_ref, v_bill_date,
    v_cust_id, v_cust_name, v_cust_phone, v_cust_addr,
    p_bill_type, v_pay_mode, 'saved', jsonb_array_length(v_norm_items),
    v_subtotal, v_total_item_disc, v_total_taxable, v_total_gst,
    v_bill_discount, v_round_off, v_grand_total,
    v_uid, v_uid, p_client_idempotency_key
  )
  RETURNING * INTO v_bill_row;

  -- Insert line items
  INSERT INTO public.bill_items (
    shop_id, bill_id, line_order, product_id, product_name,
    hsn, unit, qty, rate, disc_pct, gst_pct,
    base_amount, discount_amount, taxable_amount, gst_amount, row_total
  )
  SELECT
    v_shop_id,
    v_bill_row.id,
    (el->>'line_order')::integer,
    NULLIF(el->>'product_id', '')::uuid,
    el->>'product_name',
    el->>'hsn',
    el->>'unit',
    (el->>'qty')::numeric,
    (el->>'rate')::numeric,
    (el->>'disc_pct')::numeric,
    (el->>'gst_pct')::numeric,
    (el->>'base_amount')::numeric,
    (el->>'discount_amount')::numeric,
    (el->>'taxable_amount')::numeric,
    (el->>'gst_amount')::numeric,
    (el->>'row_total')::numeric
  FROM jsonb_array_elements(v_norm_items) AS el;

  -- Deduct stock & append immutable product_history
  FOR v_req_prod IN
    SELECT (el->>'product_id')::uuid AS prod_id,
           sum((el->>'qty')::numeric) AS total_qty
    FROM jsonb_array_elements(v_norm_items) AS el
    WHERE NULLIF(el->>'product_id', '') IS NOT NULL
    GROUP BY (el->>'product_id')::uuid
    ORDER BY (el->>'product_id')::uuid ASC
  LOOP
    SELECT p.stock, p.track_inventory
      INTO v_prod_rec
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_req_prod.prod_id;

    IF v_prod_rec.track_inventory THEN
      v_new_stock := round(v_prod_rec.stock - v_req_prod.total_qty, 3);
      UPDATE public.products
         SET stock = v_new_stock,
             version = version + 1
       WHERE shop_id = v_shop_id AND id = v_req_prod.prod_id;

      INSERT INTO public.product_history (
        shop_id, product_id, event_type, qty_delta, stock_after, description, bill_no, actor_id
      ) VALUES (
        v_shop_id, v_req_prod.prod_id, 'stock_update', -v_req_prod.total_qty, v_new_stock,
        format('Stock reduced: %s -> %s (Bill: %s)', v_prod_rec.stock, v_new_stock, v_bill_no),
        v_bill_no, v_uid
      );
    END IF;
  END LOOP;

  -- Update customer aggregates
  IF v_cust_id IS NOT NULL THEN
    UPDATE public.customers
       SET total_bills = total_bills + 1,
           total_amount = round(total_amount + v_grand_total, 2),
           last_purchase_date = GREATEST(COALESCE(last_purchase_date, v_bill_date), v_bill_date)
     WHERE shop_id = v_shop_id AND id = v_cust_id;
  END IF;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_CREATE', 'bills', v_bill_row.id::text,
    jsonb_build_object('bill_no', v_bill_no, 'grand_total', v_grand_total, 'item_count', v_bill_row.item_count)
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(bi) ORDER BY bi.line_order), '[]'::jsonb)
    INTO v_items_out
  FROM public.bill_items AS bi
  WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill_row.id;

  RETURN jsonb_build_object(
    'success', true,
    'idempotent_replay', false,
    'bill', to_jsonb(v_bill_row),
    'items', v_items_out
  );
END;
$$;

-- ============================================================================
-- RPC 2: update_bill_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_bill_atomic(
  p_bill_id              UUID,
  p_expected_version     INTEGER,
  p_customer_name        TEXT,
  p_customer_phone       TEXT,
  p_customer_address     TEXT,
  p_bill_type            TEXT,
  p_payment_mode         TEXT,
  p_bill_discount        NUMERIC,
  p_expected_grand_total NUMERIC,
  p_items                JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid             UUID;
  v_shop_id         UUID;
  v_role            public.user_role;
  v_bill              public.bills%ROWTYPE;
  v_allow_offline_gst BOOLEAN;
  v_pay_mode          TEXT := CASE WHEN p_payment_mode IS NULL THEN 'Cash' ELSE trim(p_payment_mode) END;
  v_subtotal        NUMERIC(14,2);
  v_total_item_disc NUMERIC(14,2);
  v_total_taxable   NUMERIC(14,2);
  v_total_gst       NUMERIC(14,2);
  v_bill_discount   NUMERIC(14,2);
  v_round_off       NUMERIC(8,2);
  v_grand_total     NUMERIC(14,2);
  v_norm_items      JSONB;
  v_new_cust_id     UUID;
  v_new_cust_name   TEXT;
  v_new_cust_phone  TEXT;
  v_cust_addr       TEXT := trim(COALESCE(p_customer_address, ''));
  v_delta           RECORD;
  v_prod            RECORD;
  v_new_stock       NUMERIC(12,3);
  v_updated_bill    public.bills%ROWTYPE;
  v_items_out       JSONB;
  v_lock_id         UUID;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  IF v_pay_mode NOT IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_MODE:%', v_pay_mode USING ERRCODE = '22023';
  END IF;

  -- Lock target bill & verify optimistic version
  SELECT * INTO v_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id AND b.id = p_bill_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_bill.is_deleted THEN
    RAISE EXCEPTION 'CANNOT_EDIT_DELETED_BILL' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.version <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT_STALE_BILL:current=%:expected=%', v_bill.version, p_expected_version
      USING ERRCODE = '40001';
  END IF;

  -- Server-side offline GST enforcement on edit (uses existing bill.offline_ref & shop_settings)
  IF NULLIF(trim(COALESCE(v_bill.offline_ref, '')), '') IS NOT NULL AND p_bill_type = 'gst' THEN
    SELECT ss.allow_offline_gst_bills
      INTO v_allow_offline_gst
    FROM public.shop_settings AS ss
    WHERE ss.shop_id = v_shop_id;

    IF NOT COALESCE(v_allow_offline_gst, false) THEN
      RAISE EXCEPTION 'OFFLINE_GST_DISABLED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Recompute & verify server totals
  SELECT c.o_subtotal, c.o_total_item_discount, c.o_total_taxable,
         c.o_total_gst, c.o_bill_discount, c.o_round_off,
         c.o_grand_total, c.o_normalized_items
    INTO v_subtotal, v_total_item_disc, v_total_taxable,
         v_total_gst, v_bill_discount, v_round_off,
         v_grand_total, v_norm_items
  FROM private.compute_bill_payload(p_bill_type, p_bill_discount, p_items) AS c;

  IF p_expected_grand_total IS NOT NULL AND abs(v_grand_total - p_expected_grand_total) > 0.01 THEN
    RAISE EXCEPTION 'TOTAL_MISMATCH:expected=%:computed=%', p_expected_grand_total, v_grand_total
      USING ERRCODE = '22023';
  END IF;

  -- Calculate net stock delta across old and new items, lock in ascending UUID order
  FOR v_delta IN
    WITH old_agg AS (
      SELECT bi.product_id AS prod_id, sum(bi.qty) AS qty
      FROM public.bill_items AS bi
      WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id AND bi.product_id IS NOT NULL
      GROUP BY bi.product_id
    ),
    new_agg AS (
      SELECT (el->>'product_id')::uuid AS prod_id, sum((el->>'qty')::numeric) AS qty
      FROM jsonb_array_elements(v_norm_items) AS el
      WHERE NULLIF(el->>'product_id', '') IS NOT NULL
      GROUP BY (el->>'product_id')::uuid
    ),
    combined AS (
      SELECT COALESCE(n.prod_id, o.prod_id) AS prod_id,
             COALESCE(o.qty, 0) AS old_qty,
             COALESCE(n.qty, 0) AS new_qty,
             COALESCE(n.qty, 0) - COALESCE(o.qty, 0) AS net_deduction
      FROM new_agg AS n
      FULL OUTER JOIN old_agg AS o ON o.prod_id = n.prod_id
    )
    SELECT * FROM combined ORDER BY prod_id ASC
  LOOP
    SELECT p.id, p.product_code, p.name, p.track_inventory, p.stock, p.is_active
      INTO v_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_delta.prod_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCT_NOT_FOUND:%', v_delta.prod_id USING ERRCODE = 'P0001';
    END IF;
    IF v_delta.new_qty > 0 AND NOT v_prod.is_active THEN
      RAISE EXCEPTION 'PRODUCT_ARCHIVED:%', v_delta.prod_id USING ERRCODE = 'P0001';
    END IF;
    IF v_prod.track_inventory AND v_delta.net_deduction > 0 AND v_prod.stock < v_delta.net_deduction THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK:%:%:%:%',
        v_prod.product_code, v_prod.name, v_prod.stock, v_delta.net_deduction
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Resolve customer (and lock old customer in deterministic UUID order if different)
  SELECT r.o_customer_id, r.o_customer_name, r.o_customer_phone
    INTO v_new_cust_id, v_new_cust_name, v_new_cust_phone
  FROM private.resolve_bill_customer(
    v_shop_id, v_uid, p_customer_name, p_customer_phone, v_cust_addr
  ) AS r;

  IF v_bill.customer_id IS NOT NULL AND v_bill.customer_id IS DISTINCT FROM v_new_cust_id THEN
    PERFORM 1 FROM public.customers
    WHERE shop_id = v_shop_id AND id = v_bill.customer_id
    FOR UPDATE;
  END IF;

  -- Apply net stock changes & record product_history
  FOR v_delta IN
    WITH old_agg AS (
      SELECT bi.product_id AS prod_id, sum(bi.qty) AS qty
      FROM public.bill_items AS bi
      WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id AND bi.product_id IS NOT NULL
      GROUP BY bi.product_id
    ),
    new_agg AS (
      SELECT (el->>'product_id')::uuid AS prod_id, sum((el->>'qty')::numeric) AS qty
      FROM jsonb_array_elements(v_norm_items) AS el
      WHERE NULLIF(el->>'product_id', '') IS NOT NULL
      GROUP BY (el->>'product_id')::uuid
    )
    SELECT COALESCE(n.prod_id, o.prod_id) AS prod_id,
           COALESCE(n.qty, 0) - COALESCE(o.qty, 0) AS net_deduction
    FROM new_agg AS n
    FULL OUTER JOIN old_agg AS o ON o.prod_id = n.prod_id
    WHERE COALESCE(n.qty, 0) - COALESCE(o.qty, 0) <> 0
    ORDER BY COALESCE(n.prod_id, o.prod_id) ASC
  LOOP
    SELECT p.stock, p.track_inventory
      INTO v_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_delta.prod_id;

    IF v_prod.track_inventory THEN
      v_new_stock := round(v_prod.stock - v_delta.net_deduction, 3);
      UPDATE public.products
         SET stock = v_new_stock,
             version = version + 1
       WHERE shop_id = v_shop_id AND id = v_delta.prod_id;

      INSERT INTO public.product_history (
        shop_id, product_id, event_type, qty_delta, stock_after, description, bill_no, actor_id
      ) VALUES (
        v_shop_id, v_delta.prod_id, 'stock_update', -v_delta.net_deduction, v_new_stock,
        format('Bill %s edited: stock %s -> %s', v_bill.bill_no, v_prod.stock, v_new_stock),
        v_bill.bill_no, v_uid
      );
    END IF;
  END LOOP;

  -- Replace line items
  DELETE FROM public.bill_items
  WHERE shop_id = v_shop_id AND bill_id = v_bill.id;

  INSERT INTO public.bill_items (
    shop_id, bill_id, line_order, product_id, product_name,
    hsn, unit, qty, rate, disc_pct, gst_pct,
    base_amount, discount_amount, taxable_amount, gst_amount, row_total
  )
  SELECT
    v_shop_id,
    v_bill.id,
    (el->>'line_order')::integer,
    NULLIF(el->>'product_id', '')::uuid,
    el->>'product_name',
    el->>'hsn',
    el->>'unit',
    (el->>'qty')::numeric,
    (el->>'rate')::numeric,
    (el->>'disc_pct')::numeric,
    (el->>'gst_pct')::numeric,
    (el->>'base_amount')::numeric,
    (el->>'discount_amount')::numeric,
    (el->>'taxable_amount')::numeric,
    (el->>'gst_amount')::numeric,
    (el->>'row_total')::numeric
  FROM jsonb_array_elements(v_norm_items) AS el;

  -- Reconcile customer aggregates
  IF v_bill.customer_id IS DISTINCT FROM v_new_cust_id THEN
    IF v_bill.customer_id IS NOT NULL THEN
      UPDATE public.customers
         SET total_bills = GREATEST(0, total_bills - 1),
             total_amount = GREATEST(0, round(total_amount - v_bill.grand_total, 2))
       WHERE shop_id = v_shop_id AND id = v_bill.customer_id;
    END IF;
    IF v_new_cust_id IS NOT NULL THEN
      UPDATE public.customers
         SET total_bills = total_bills + 1,
             total_amount = round(total_amount + v_grand_total, 2),
             last_purchase_date = GREATEST(COALESCE(last_purchase_date, v_bill.bill_date), v_bill.bill_date)
       WHERE shop_id = v_shop_id AND id = v_new_cust_id;
    END IF;
  ELSIF v_new_cust_id IS NOT NULL THEN
    UPDATE public.customers
       SET total_amount = GREATEST(0, round(total_amount + (v_grand_total - v_bill.grand_total), 2))
     WHERE shop_id = v_shop_id AND id = v_new_cust_id;
  END IF;

  -- Update bill record preserving bill_no
  UPDATE public.bills
     SET customer_id         = v_new_cust_id,
         customer_name       = v_new_cust_name,
         customer_phone      = v_new_cust_phone,
         customer_address    = v_cust_addr,
         bill_type           = p_bill_type,
         payment_mode        = v_pay_mode,
         item_count          = jsonb_array_length(v_norm_items),
         subtotal            = v_subtotal,
         total_item_discount = v_total_item_disc,
         total_taxable       = v_total_taxable,
         total_gst           = v_total_gst,
         bill_discount       = v_bill_discount,
         round_off           = v_round_off,
         grand_total         = v_grand_total,
         updated_by          = v_uid,
         version             = version + 1
   WHERE shop_id = v_shop_id AND id = v_bill.id
   RETURNING * INTO v_updated_bill;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_EDIT', 'bills', v_bill.id::text,
    jsonb_build_object(
      'bill_no', v_bill.bill_no,
      'old_grand_total', v_bill.grand_total,
      'new_grand_total', v_grand_total,
      'new_version', v_updated_bill.version
    )
  );

  SELECT COALESCE(jsonb_agg(to_jsonb(bi) ORDER BY bi.line_order), '[]'::jsonb)
    INTO v_items_out
  FROM public.bill_items AS bi
  WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id;

  RETURN jsonb_build_object(
    'success', true,
    'bill', to_jsonb(v_updated_bill),
    'items', v_items_out
  );
END;
$$;

-- ============================================================================
-- RPC 3: update_bill_payment_mode (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_bill_payment_mode(
  p_bill_id          UUID,
  p_expected_version INTEGER,
  p_payment_mode     TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid      UUID;
  v_shop_id  UUID;
  v_role     public.user_role;
  v_bill     public.bills%ROWTYPE;
  v_mode     TEXT := trim(COALESCE(p_payment_mode, ''));
  v_updated  public.bills%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  IF v_mode NOT IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_MODE:%', v_mode USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id AND b.id = p_bill_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_bill.is_deleted THEN
    RAISE EXCEPTION 'CANNOT_EDIT_DELETED_BILL' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.version <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT_STALE_BILL:current=%:expected=%', v_bill.version, p_expected_version
      USING ERRCODE = '40001';
  END IF;

  UPDATE public.bills
     SET payment_mode = v_mode,
         updated_by   = v_uid,
         version      = version + 1
   WHERE shop_id = v_shop_id AND id = v_bill.id
   RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_PAYMENT_UPDATE', 'bills', v_bill.id::text,
    jsonb_build_object('bill_no', v_bill.bill_no, 'old_mode', v_bill.payment_mode, 'new_mode', v_mode)
  );

  RETURN jsonb_build_object('success', true, 'bill', to_jsonb(v_updated));
END;
$$;

-- ============================================================================
-- RPC 4: soft_delete_bill_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.soft_delete_bill_atomic(
  p_bill_id          UUID,
  p_expected_version INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid      UUID;
  v_shop_id  UUID;
  v_role     public.user_role;
  v_bill     public.bills%ROWTYPE;
  v_item_agg RECORD;
  v_prod     RECORD;
  v_new_stk  NUMERIC(12,3);
  v_updated  public.bills%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  SELECT * INTO v_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id AND b.id = p_bill_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF v_bill.is_deleted THEN
    RAISE EXCEPTION 'BILL_ALREADY_DELETED' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.version <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT_STALE_BILL' USING ERRCODE = '40001';
  END IF;

  -- Restore product stock in ascending UUID order
  FOR v_item_agg IN
    SELECT bi.product_id AS prod_id, sum(bi.qty) AS total_qty
    FROM public.bill_items AS bi
    WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id AND bi.product_id IS NOT NULL
    GROUP BY bi.product_id
    ORDER BY bi.product_id ASC
  LOOP
    SELECT p.stock, p.track_inventory
      INTO v_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_item_agg.prod_id
    FOR UPDATE;

    IF FOUND AND v_prod.track_inventory THEN
      v_new_stk := round(v_prod.stock + v_item_agg.total_qty, 3);
      UPDATE public.products
         SET stock = v_new_stk,
             version = version + 1
       WHERE shop_id = v_shop_id AND id = v_item_agg.prod_id;

      INSERT INTO public.product_history (
        shop_id, product_id, event_type, qty_delta, stock_after, description, bill_no, actor_id
      ) VALUES (
        v_shop_id, v_item_agg.prod_id, 'stock_update', v_item_agg.total_qty, v_new_stk,
        format('Stock restored (Bill deleted): %s -> %s (Bill: %s)', v_prod.stock, v_new_stk, v_bill.bill_no),
        v_bill.bill_no, v_uid
      );
    END IF;
  END LOOP;

  -- Decrement customer aggregates
  IF v_bill.customer_id IS NOT NULL THEN
    PERFORM 1 FROM public.customers WHERE shop_id = v_shop_id AND id = v_bill.customer_id FOR UPDATE;
    UPDATE public.customers
       SET total_bills = GREATEST(0, total_bills - 1),
           total_amount = GREATEST(0, round(total_amount - v_bill.grand_total, 2))
     WHERE shop_id = v_shop_id AND id = v_bill.customer_id;
  END IF;

  UPDATE public.bills
     SET is_deleted = true,
         deleted_at = now(),
         deleted_by = v_uid,
         updated_by = v_uid,
         version    = version + 1
   WHERE shop_id = v_shop_id AND id = v_bill.id
   RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_SOFT_DELETE', 'bills', v_bill.id::text,
    jsonb_build_object('bill_no', v_bill.bill_no, 'grand_total', v_bill.grand_total)
  );

  RETURN jsonb_build_object('success', true, 'bill', to_jsonb(v_updated));
END;
$$;

-- ============================================================================
-- RPC 5: restore_bill_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.restore_bill_atomic(
  p_bill_id          UUID,
  p_expected_version INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid      UUID;
  v_shop_id  UUID;
  v_role     public.user_role;
  v_bill     public.bills%ROWTYPE;
  v_item_agg RECORD;
  v_prod     RECORD;
  v_new_stk  NUMERIC(12,3);
  v_updated  public.bills%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  SELECT * INTO v_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id AND b.id = p_bill_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_bill.is_deleted THEN
    RAISE EXCEPTION 'BILL_NOT_DELETED' USING ERRCODE = 'P0001';
  END IF;
  IF v_bill.version <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT_STALE_BILL' USING ERRCODE = '40001';
  END IF;

  -- Lock & validate sufficient stock BEFORE restoring
  FOR v_item_agg IN
    SELECT bi.product_id AS prod_id, sum(bi.qty) AS total_qty
    FROM public.bill_items AS bi
    WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id AND bi.product_id IS NOT NULL
    GROUP BY bi.product_id
    ORDER BY bi.product_id ASC
  LOOP
    SELECT p.product_code, p.name, p.stock, p.track_inventory, p.is_active
      INTO v_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_item_agg.prod_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_prod.is_active THEN
      RAISE EXCEPTION 'PRODUCT_NOT_FOUND_OR_ARCHIVED:%', v_item_agg.prod_id USING ERRCODE = 'P0001';
    END IF;
    IF v_prod.track_inventory AND v_prod.stock < v_item_agg.total_qty THEN
      RAISE EXCEPTION 'INSUFFICIENT_STOCK:%:%:%:%',
        v_prod.product_code, v_prod.name, v_prod.stock, v_item_agg.total_qty
        USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  -- Re-deduct stock & record product_history
  FOR v_item_agg IN
    SELECT bi.product_id AS prod_id, sum(bi.qty) AS total_qty
    FROM public.bill_items AS bi
    WHERE bi.shop_id = v_shop_id AND bi.bill_id = v_bill.id AND bi.product_id IS NOT NULL
    GROUP BY bi.product_id
    ORDER BY bi.product_id ASC
  LOOP
    SELECT p.stock, p.track_inventory
      INTO v_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = v_item_agg.prod_id;

    IF v_prod.track_inventory THEN
      v_new_stk := round(v_prod.stock - v_item_agg.total_qty, 3);
      UPDATE public.products
         SET stock = v_new_stk,
             version = version + 1
       WHERE shop_id = v_shop_id AND id = v_item_agg.prod_id;

      INSERT INTO public.product_history (
        shop_id, product_id, event_type, qty_delta, stock_after, description, bill_no, actor_id
      ) VALUES (
        v_shop_id, v_item_agg.prod_id, 'stock_update', -v_item_agg.total_qty, v_new_stk,
        format('Stock re-deducted (Bill restored): %s -> %s (Bill: %s)', v_prod.stock, v_new_stk, v_bill.bill_no),
        v_bill.bill_no, v_uid
      );
    END IF;
  END LOOP;

  IF v_bill.customer_id IS NOT NULL THEN
    PERFORM 1 FROM public.customers WHERE shop_id = v_shop_id AND id = v_bill.customer_id FOR UPDATE;
    UPDATE public.customers
       SET total_bills = total_bills + 1,
           total_amount = round(total_amount + v_bill.grand_total, 2),
           last_purchase_date = GREATEST(COALESCE(last_purchase_date, v_bill.bill_date), v_bill.bill_date)
     WHERE shop_id = v_shop_id AND id = v_bill.customer_id;
  END IF;

  UPDATE public.bills
     SET is_deleted = false,
         deleted_at = NULL,
         deleted_by = NULL,
         updated_by = v_uid,
         version    = version + 1
   WHERE shop_id = v_shop_id AND id = v_bill.id
   RETURNING * INTO v_updated;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_RESTORE', 'bills', v_bill.id::text,
    jsonb_build_object('bill_no', v_bill.bill_no)
  );

  RETURN jsonb_build_object('success', true, 'bill', to_jsonb(v_updated));
END;
$$;

-- ============================================================================
-- RPC 6: permanent_delete_bill_atomic (Role: owner ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.permanent_delete_bill_atomic(
  p_bill_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid     UUID;
  v_shop_id UUID;
  v_role    public.user_role;
  v_bill    public.bills%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner']::public.user_role[]) AS m;

  SELECT * INTO v_bill
  FROM public.bills AS b
  WHERE b.shop_id = v_shop_id AND b.id = p_bill_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'BILL_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_bill.is_deleted THEN
    RAISE EXCEPTION 'MUST_SOFT_DELETE_FIRST' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.bills
  WHERE shop_id = v_shop_id AND id = v_bill.id;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'BILL_PERMANENT_DELETE', 'bills', v_bill.id::text,
    jsonb_build_object('bill_no', v_bill.bill_no, 'grand_total', v_bill.grand_total)
  );

  RETURN jsonb_build_object('success', true, 'deleted_bill_no', v_bill.bill_no);
END;
$$;

-- ============================================================================
-- RPC 7: upsert_product_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.upsert_product_atomic(
  p_product_id       UUID,
  p_expected_version INTEGER,
  p_name             TEXT,
  p_model            TEXT,
  p_category         TEXT,
  p_brand            TEXT,
  p_hsn              TEXT,
  p_unit             TEXT,
  p_purchase_price   NUMERIC,
  p_rate             NUMERIC,
  p_gst_pct          NUMERIC,
  p_track_inventory  BOOLEAN,
  p_stock            NUMERIC,
  p_min_stock        NUMERIC
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid        UUID;
  v_shop_id    UUID;
  v_role       public.user_role;
  v_name       TEXT := trim(COALESCE(p_name, ''));
  v_unit       TEXT := COALESCE(NULLIF(trim(COALESCE(p_unit, '')), ''), 'Nos');
  v_pur_price  NUMERIC(12,2) := COALESCE(p_purchase_price, 0);
  v_rate       NUMERIC(12,2) := COALESCE(p_rate, 0);
  v_gst        NUMERIC(5,2)  := COALESCE(p_gst_pct, 0);
  v_stock      NUMERIC(12,3) := COALESCE(p_stock, 0);
  v_min_stock  NUMERIC(12,3) := COALESCE(p_min_stock, 10);
  v_track      BOOLEAN := COALESCE(p_track_inventory, true);
  v_max_num    INTEGER;
  v_code       TEXT;
  v_old_prod   public.products%ROWTYPE;
  v_old_cost   NUMERIC(12,2);
  v_saved_prod public.products%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_PRODUCT_NAME' USING ERRCODE = '22023';
  END IF;
  IF v_pur_price < 0 OR v_rate < 0 OR v_stock < 0 OR v_min_stock < 0 OR v_gst < 0 OR v_gst > 50 THEN
    RAISE EXCEPTION 'INVALID_PRODUCT_NUMERIC_VALUES' USING ERRCODE = '22023';
  END IF;

  IF p_product_id IS NULL THEN
    -- Lock shop row to serialize PRD### sequence assignment
    PERFORM 1 FROM public.shops WHERE id = v_shop_id FOR UPDATE;

    SELECT COALESCE(MAX(COALESCE(NULLIF(regexp_replace(product_code, '[^0-9]', '', 'g'), ''), '0')::integer), 0)
      INTO v_max_num
    FROM public.products
    WHERE shop_id = v_shop_id;

    v_code := 'PRD' || lpad((v_max_num + 1)::text, 3, '0');

    INSERT INTO public.products (
      shop_id, product_code, name, model, category, brand, hsn, unit,
      rate, gst_pct, track_inventory, stock, min_stock, created_by
    ) VALUES (
      v_shop_id, v_code, v_name, trim(COALESCE(p_model, '')), trim(COALESCE(p_category, '')),
      trim(COALESCE(p_brand, '')), trim(COALESCE(p_hsn, '')), v_unit,
      v_rate, v_gst, v_track, v_stock, v_min_stock, v_uid
    )
    RETURNING * INTO v_saved_prod;

    INSERT INTO public.product_costs (shop_id, product_id, purchase_price, updated_by)
    VALUES (v_shop_id, v_saved_prod.id, v_pur_price, v_uid);

    INSERT INTO public.product_history (
      shop_id, product_id, event_type, qty_delta, stock_after, description, actor_id
    ) VALUES (
      v_shop_id, v_saved_prod.id, 'created', v_stock, v_stock,
      format('Product "%s" (%s) added at Rs.%s. Opening stock: %s', v_name, v_code, v_rate, v_stock),
      v_uid
    );
  ELSE
    SELECT * INTO v_old_prod
    FROM public.products AS p
    WHERE p.shop_id = v_shop_id AND p.id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCT_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    IF p_expected_version IS NOT NULL AND v_old_prod.version <> p_expected_version THEN
      RAISE EXCEPTION 'CONFLICT_STALE_PRODUCT' USING ERRCODE = '40001';
    END IF;

    SELECT pc.purchase_price INTO v_old_cost
    FROM public.product_costs AS pc
    WHERE pc.shop_id = v_shop_id AND pc.product_id = v_old_prod.id
    FOR UPDATE;

    UPDATE public.products
       SET name            = v_name,
           model           = trim(COALESCE(p_model, '')),
           category        = trim(COALESCE(p_category, '')),
           brand           = trim(COALESCE(p_brand, '')),
           hsn             = trim(COALESCE(p_hsn, '')),
           unit            = v_unit,
           rate            = v_rate,
           gst_pct         = v_gst,
           track_inventory = v_track,
           stock           = v_stock,
           min_stock       = v_min_stock,
           version         = version + 1
     WHERE shop_id = v_shop_id AND id = v_old_prod.id
     RETURNING * INTO v_saved_prod;

    INSERT INTO public.product_costs (shop_id, product_id, purchase_price, updated_by)
    VALUES (v_shop_id, v_old_prod.id, v_pur_price, v_uid)
    ON CONFLICT (shop_id, product_id)
    DO UPDATE SET purchase_price = EXCLUDED.purchase_price, updated_by = v_uid;

    INSERT INTO public.product_history (
      shop_id, product_id, event_type, qty_delta, stock_after, description, actor_id
    ) VALUES (
      v_shop_id, v_old_prod.id, 'edited', v_stock - v_old_prod.stock, v_stock,
      format('Product updated (rate: %s -> %s, stock: %s -> %s)', v_old_prod.rate, v_rate, v_old_prod.stock, v_stock),
      v_uid
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'product', to_jsonb(v_saved_prod) || jsonb_build_object('purchase_price', v_pur_price)
  );
END;
$$;

-- ============================================================================
-- RPC 8: archive_product_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.archive_product_atomic(
  p_product_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid     UUID;
  v_shop_id UUID;
  v_role    public.user_role;
  v_prod    public.products%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  SELECT * INTO v_prod
  FROM public.products AS p
  WHERE p.shop_id = v_shop_id AND p.id = p_product_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PRODUCT_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;
  IF NOT v_prod.is_active THEN
    RETURN jsonb_build_object('success', true, 'already_archived', true, 'product', to_jsonb(v_prod));
  END IF;

  UPDATE public.products
     SET is_active   = false,
         archived_at = now(),
         archived_by = v_uid,
         version     = version + 1
   WHERE shop_id = v_shop_id AND id = v_prod.id
   RETURNING * INTO v_prod;

  INSERT INTO public.product_history (
    shop_id, product_id, event_type, qty_delta, stock_after, description, actor_id
  ) VALUES (
    v_shop_id, v_prod.id, 'archived', 0, v_prod.stock,
    format('Product "%s" (%s) archived', v_prod.name, v_prod.product_code),
    v_uid
  );

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'PRODUCT_ARCHIVE', 'products', v_prod.id::text,
    jsonb_build_object('product_code', v_prod.product_code, 'name', v_prod.name)
  );

  RETURN jsonb_build_object('success', true, 'product', to_jsonb(v_prod));
END;
$$;

-- ============================================================================
-- RPC 9: archive_customer_atomic (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.archive_customer_atomic(
  p_customer_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid     UUID;
  v_shop_id UUID;
  v_role    public.user_role;
  v_cust    public.customers%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  SELECT * INTO v_cust
  FROM public.customers AS c
  WHERE c.shop_id = v_shop_id AND c.id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'CUSTOMER_NOT_FOUND' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.customers
     SET is_active   = false,
         archived_at = now(),
         archived_by = v_uid
   WHERE shop_id = v_shop_id AND id = v_cust.id
   RETURNING * INTO v_cust;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (
    v_shop_id, v_uid, 'CUSTOMER_ARCHIVE', 'customers', v_cust.id::text,
    jsonb_build_object('name', v_cust.name)
  );

  RETURN jsonb_build_object('success', true, 'customer', to_jsonb(v_cust));
END;
$$;

-- ============================================================================
-- RPC 10: update_shop_settings (Roles: owner, manager)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_shop_settings(
  p_shop_name               TEXT,
  p_gstin                   TEXT,
  p_address                 TEXT,
  p_phone                   TEXT,
  p_default_payment_mode    TEXT,
  p_footer_text             TEXT,
  p_thermal_printer         BOOLEAN,
  p_a4_printer              BOOLEAN,
  p_allow_offline_gst_bills BOOLEAN,
  p_logo_storage_path       TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid      UUID;
  v_shop_id  UUID;
  v_role     public.user_role;
  v_settings public.shop_settings%ROWTYPE;
  v_def_pay  TEXT := CASE WHEN p_default_payment_mode IS NULL THEN NULL ELSE trim(p_default_payment_mode) END;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner','manager']::public.user_role[]) AS m;

  IF v_def_pay IS NOT NULL AND v_def_pay NOT IN ('Cash', 'GPay', 'PhonePe', 'Card', 'Bank Transfer', 'Credit') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_MODE:%', v_def_pay USING ERRCODE = '22023';
  END IF;

  UPDATE public.shop_settings
     SET shop_name               = COALESCE(NULLIF(trim(COALESCE(p_shop_name, '')), ''), shop_name),
         gstin                   = COALESCE(trim(p_gstin), gstin),
         address                 = COALESCE(trim(p_address), address),
         phone                   = COALESCE(trim(p_phone), phone),
         default_payment_mode    = COALESCE(v_def_pay, default_payment_mode),
         footer_text             = COALESCE(p_footer_text, footer_text),
         thermal_printer         = COALESCE(p_thermal_printer, thermal_printer),
         a4_printer              = COALESCE(p_a4_printer, a4_printer),
         allow_offline_gst_bills = COALESCE(p_allow_offline_gst_bills, allow_offline_gst_bills),
         logo_storage_path       = COALESCE(p_logo_storage_path, logo_storage_path),
         updated_by              = v_uid
   WHERE shop_id = v_shop_id
   RETURNING * INTO v_settings;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_shop_id, v_uid, 'SETTINGS_UPDATE', 'shop_settings', v_shop_id::text, '{}'::jsonb);

  RETURN jsonb_build_object('success', true, 'settings', to_jsonb(v_settings));
END;
$$;

-- ============================================================================
-- RPC 11: update_shop_profile (Role: owner ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.update_shop_profile(
  p_name    TEXT,
  p_gstin   TEXT,
  p_address TEXT,
  p_phone   TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_uid     UUID;
  v_shop_id UUID;
  v_role    public.user_role;
  v_shop    public.shops%ROWTYPE;
BEGIN
  SELECT m.o_uid, m.o_shop_id, m.o_role
    INTO v_uid, v_shop_id, v_role
  FROM private.require_active_member(ARRAY['owner']::public.user_role[]) AS m;

  UPDATE public.shops
     SET name    = COALESCE(NULLIF(trim(COALESCE(p_name, '')), ''), name),
         gstin   = COALESCE(trim(p_gstin), gstin),
         address = COALESCE(trim(p_address), address),
         phone   = COALESCE(trim(p_phone), phone)
   WHERE id = v_shop_id
   RETURNING * INTO v_shop;

  INSERT INTO public.audit_logs (shop_id, actor_id, action, entity_type, entity_id, metadata)
  VALUES (v_shop_id, v_uid, 'SHOP_PROFILE_UPDATE', 'shops', v_shop_id::text, '{}'::jsonb);

  RETURN jsonb_build_object('success', true, 'shop', to_jsonb(v_shop));
END;
$$;

-- ============================================================================
-- Explicit EXECUTE Grants (Revoke from PUBLIC & anon; Grant to authenticated)
-- ============================================================================
REVOKE ALL ON FUNCTION public.create_bill_atomic(UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_bill_atomic(UUID, TEXT, DATE, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.update_bill_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_bill_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.update_bill_payment_mode(UUID, INTEGER, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_bill_payment_mode(UUID, INTEGER, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.soft_delete_bill_atomic(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.soft_delete_bill_atomic(UUID, INTEGER) TO authenticated;

REVOKE ALL ON FUNCTION public.restore_bill_atomic(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.restore_bill_atomic(UUID, INTEGER) TO authenticated;

REVOKE ALL ON FUNCTION public.permanent_delete_bill_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.permanent_delete_bill_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_product_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, NUMERIC, NUMERIC) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_product_atomic(UUID, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, BOOLEAN, NUMERIC, NUMERIC) TO authenticated;

REVOKE ALL ON FUNCTION public.archive_product_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_product_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.archive_customer_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.archive_customer_atomic(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.update_shop_settings(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_shop_settings(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.update_shop_profile(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_shop_profile(TEXT, TEXT, TEXT, TEXT) TO authenticated;
