-- ============================================================================
-- Phase 2 SQL Security & Concurrency Verification Script (Development Only)
-- Executes inside an isolated transaction and rolls back synthetic test data.
-- Usage: psql "$DEV_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security_acceptance.sql
-- ============================================================================

BEGIN;

-- ── 0. Verify Function Ownership, SECURITY DEFINER, search_path & BYPASSRLS ─
DO $$
DECLARE
  v_missing_cnt INTEGER;
  v_bad_owner   RECORD;
  v_tbl_cnt     INTEGER;
BEGIN
  -- Verify all 11 tables exist and have BOTH RLS and FORCE RLS enabled
  SELECT count(*) INTO v_tbl_cnt
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN (
      'shops', 'user_profiles', 'shop_settings', 'products', 'product_costs',
      'product_history', 'customers', 'bill_sequences', 'bills', 'bill_items', 'audit_logs'
    )
    AND c.relrowsecurity = true
    AND c.relforcerowsecurity = true;

  IF v_tbl_cnt <> 11 THEN
    RAISE EXCEPTION 'FAIL [SEC-01]: Expected 11 tables with ENABLE+FORCE RLS, found %', v_tbl_cnt;
  END IF;

  -- Verify all SECURITY DEFINER functions in public & private have fixed search_path and BYPASSRLS owner
  SELECT count(*) INTO v_missing_cnt
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname IN ('public', 'private')
    AND p.proname IN (
      'current_shop_id', 'current_user_role', 'require_active_member',
      'create_bill_atomic', 'update_bill_atomic', 'update_bill_payment_mode',
      'soft_delete_bill_atomic', 'restore_bill_atomic', 'permanent_delete_bill_atomic',
      'upsert_product_atomic', 'archive_product_atomic', 'archive_customer_atomic',
      'update_shop_settings', 'update_shop_profile'
    )
    AND (
      p.prosecdef IS NOT TRUE
      OR p.proconfig IS NULL
      OR NOT ('search_path=pg_catalog, public, private' = ANY(p.proconfig)
              OR 'search_path=pg_catalog, public' = ANY(p.proconfig))
      OR (r.rolbypassrls IS NOT TRUE AND r.rolsuper IS NOT TRUE)
    );

  IF v_missing_cnt > 0 THEN
    FOR v_bad_owner IN
      SELECT n.nspname, p.proname, r.rolname, r.rolbypassrls, r.rolsuper, p.prosecdef, p.proconfig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_roles r ON r.oid = p.proowner
      WHERE n.nspname IN ('public', 'private')
    LOOP
      RAISE NOTICE 'PROC CHECK: %.% owner=% bypassrls=% super=% secdef=% config=%',
        v_bad_owner.nspname, v_bad_owner.proname, v_bad_owner.rolname,
        v_bad_owner.rolbypassrls, v_bad_owner.rolsuper, v_bad_owner.prosecdef, v_bad_owner.proconfig;
    END LOOP;
    RAISE EXCEPTION 'FAIL [SEC-02]: % RPC/helper functions failed ownership/BYPASSRLS/search_path check', v_missing_cnt;
  END IF;

  RAISE NOTICE 'PASS [SEC-01 & SEC-02]: All 11 tables FORCE RLS verified; all SECURITY DEFINER owners & search_path verified.';
END
$$;

-- ── 1. Seed Isolated Synthetic Test Shops, Users, Products & Settings ───────
DO $$
DECLARE
  v_shop_a UUID := '11111111-1111-4111-8111-111111111111';
  v_shop_b UUID := '22222222-2222-4222-8222-222222222222';
  v_owner_a UUID := 'aaaa1111-1111-4111-8111-111111111111';
  v_mgr_a   UUID := 'aaaa2222-2222-4222-8222-222222222222';
  v_cash_a  UUID := 'aaaa3333-3333-4333-8333-333333333333';
  v_acct_a  UUID := 'aaaa4444-4444-4444-8444-444444444444';
  v_inact_a UUID := 'aaaa5555-5555-4555-8555-555555555555';
  v_owner_b UUID := 'bbbb1111-1111-4111-8111-111111111111';
  v_prod_a  UUID := '33331111-1111-4111-8111-111111111111';
  v_prod_b  UUID := '33332222-2222-4222-8222-222222222222';
BEGIN
  INSERT INTO auth.users (id, email) VALUES
    (v_owner_a, 'test_owner_a@example.invalid'),
    (v_mgr_a,   'test_mgr_a@example.invalid'),
    (v_cash_a,  'test_cash_a@example.invalid'),
    (v_acct_a,  'test_acct_a@example.invalid'),
    (v_inact_a, 'test_inact_a@example.invalid'),
    (v_owner_b, 'test_owner_b@example.invalid')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.shops (id, name) VALUES
    (v_shop_a, 'Synthetic Test Shop A'),
    (v_shop_b, 'Synthetic Test Shop B');

  INSERT INTO public.shop_settings (shop_id, shop_name) VALUES
    (v_shop_a, 'Synthetic Test Shop A'),
    (v_shop_b, 'Synthetic Test Shop B');

  INSERT INTO public.user_profiles (id, shop_id, full_name, email, role, is_active) VALUES
    (v_owner_a, v_shop_a, 'Owner A',      'test_owner_a@example.invalid', 'owner', true),
    (v_mgr_a,   v_shop_a, 'Manager A',    'test_mgr_a@example.invalid',   'manager', true),
    (v_cash_a,  v_shop_a, 'Cashier A',    'test_cash_a@example.invalid',  'cashier', true),
    (v_acct_a,  v_shop_a, 'Accountant A', 'test_acct_a@example.invalid',  'accountant', true),
    (v_inact_a, v_shop_a, 'Inactive A',   'test_inact_a@example.invalid', 'owner', false),
    (v_owner_b, v_shop_b, 'Owner B',      'test_owner_b@example.invalid', 'owner', true);

  INSERT INTO public.products (id, shop_id, product_code, name, unit, rate, gst_pct, track_inventory, stock) VALUES
    (v_prod_a, v_shop_a, 'PRD001', 'Test Cement 50kg', 'Bag', 400.00, 28, true, 10),
    (v_prod_b, v_shop_b, 'PRD001', 'Shop B Tile',      'Box', 900.00, 18, true, 20);

  INSERT INTO public.product_costs (shop_id, product_id, purchase_price) VALUES
    (v_shop_a, v_prod_a, 340.00),
    (v_shop_b, v_prod_b, 700.00);
END
$$;

-- ── 2. Anonymous Access Must Fail ───────────────────────────────────────────
DO $$
DECLARE
  v_err TEXT;
BEGIN
  SET LOCAL ROLE anon;
  BEGIN
    PERFORM count(*) FROM public.products;
    RAISE EXCEPTION 'FAIL [AUTH-01]: anon was able to SELECT public.products';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [AUTH-01]: anon SELECT on public.products denied (%).', SQLERRM;
  END;
  RESET ROLE;
END
$$;

-- ── 3. Cross-Tenant Isolation, Role Spoofing & Cashier Cost Secrecy ─────────
DO $$
DECLARE
  v_cnt INTEGER;
  v_res JSONB;
BEGIN
  -- Impersonate Cashier A with spoofed user_metadata role = 'owner' and shop_id = Shop B
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'aaaa3333-3333-4333-8333-333333333333',
    'role', 'authenticated',
    'user_metadata', json_build_object('role', 'owner', 'shop_id', '22222222-2222-4222-8222-222222222222')
  )::text, true);

  -- Cannot read Shop B products
  SELECT count(*) INTO v_cnt FROM public.products WHERE shop_id = '22222222-2222-4222-8222-222222222222';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [TENANT-01]: Cashier A saw % Shop B products', v_cnt;
  END IF;

  -- Cashier cannot read product_costs
  SELECT count(*) INTO v_cnt FROM public.product_costs;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL [ROLE-01]: Cashier A saw % product_costs rows', v_cnt;
  END IF;

  -- Spoofed metadata does not elevate cashier to edit/update settings
  BEGIN
    PERFORM public.update_shop_profile('Hacked Shop', '', '', '');
    RAISE EXCEPTION 'FAIL [AUTH-04]: Cashier with spoofed JWT metadata executed owner RPC';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [ROLE-02]: Spoofed metadata rejected on owner RPC (%).', SQLERRM;
  END;

  -- Direct INSERT into bills must fail under grants/FORCE RLS
  BEGIN
    INSERT INTO public.bills (shop_id, bill_no, item_count, subtotal, total_taxable, grand_total)
    VALUES ('11111111-1111-4111-8111-111111111111', 'SVMH-202612-9999', 1, 100, 100, 100);
    RAISE EXCEPTION 'FAIL [RLS-01]: Direct INSERT on bills succeeded for authenticated';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [RLS-01]: Direct INSERT on bills denied (%).', SQLERRM;
  END;

  -- Inactive user must fail RPC
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'aaaa5555-5555-4555-8555-555555555555',
    'role', 'authenticated'
  )::text, true);
  BEGIN
    PERFORM public.create_bill_atomic(
      gen_random_uuid(), NULL, CURRENT_DATE, 'Walk-in', '', '', 'normal', 'Cash', 0, 400,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":0}]'::jsonb
    );
    RAISE EXCEPTION 'FAIL [AUTH-03]: Inactive user executed create_bill_atomic';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [AUTH-03]: Inactive membership rejected (%).', SQLERRM;
  END;

  RESET ROLE;
END
$$;

-- ── 4. Atomic Billing, Duplicate Line Aggregation, Insufficient Stock Rollback,
--       Idempotency, Optimistic Version Conflict & Audit Immutability ────────
DO $$
DECLARE
  v_idem_key UUID := gen_random_uuid();
  v_res1     JSONB;
  v_res2     JSONB;
  v_bill_id  UUID;
  v_stock    NUMERIC;
  v_bill_cnt INTEGER;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'aaaa3333-3333-4333-8333-333333333333',
    'role', 'authenticated'
  )::text, true);

  -- Duplicate product lines (3 + 3 = 6 out of 10 stock)
  v_res1 := public.create_bill_atomic(
    v_idem_key, NULL, CURRENT_DATE, 'Ramesh', '9876543210', '', 'normal', 'Cash', 0, 2400,
    '[
      {"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":3,"rate":400,"disc_pct":0,"gst_pct":0},
      {"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":3,"rate":400,"disc_pct":0,"gst_pct":0}
    ]'::jsonb
  );
  v_bill_id := (v_res1->'bill'->>'id')::uuid;

  SELECT stock INTO v_stock FROM public.products WHERE id = '33331111-1111-4111-8111-111111111111';
  IF v_stock <> 4 THEN
    RAISE EXCEPTION 'FAIL [STOCK-02]: Expected remaining stock 4, got %', v_stock;
  END IF;

  -- Idempotent replay must NOT deduct stock again or create duplicate bill
  v_res2 := public.create_bill_atomic(
    v_idem_key, NULL, CURRENT_DATE, 'Ramesh', '9876543210', '', 'normal', 'Cash', 0, 2400,
    '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":6,"rate":400,"disc_pct":0,"gst_pct":0}]'::jsonb
  );
  IF (v_res2->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL [BILL-02]: Idempotency replay flag missing';
  END IF;
  SELECT stock INTO v_stock FROM public.products WHERE id = '33331111-1111-4111-8111-111111111111';
  IF v_stock <> 4 THEN
    RAISE EXCEPTION 'FAIL [BILL-02]: Stock deducted twice on idempotent replay (%)', v_stock;
  END IF;

  -- Insufficient stock (requesting 5 when only 4 remain) must roll back completely
  BEGIN
    PERFORM public.create_bill_atomic(
      gen_random_uuid(), NULL, CURRENT_DATE, 'Suresh', '9999988888', '', 'normal', 'Cash', 0, 2000,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":5,"rate":400,"disc_pct":0,"gst_pct":0}]'::jsonb
    );
    RAISE EXCEPTION 'FAIL [STOCK-03]: Oversell succeeded instead of rejecting';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'INSUFFICIENT_STOCK:%' THEN
      RAISE;
    END IF;
    RAISE NOTICE 'PASS [STOCK-03]: Insufficient stock rejected & rolled back (%).', SQLERRM;
  END;

  -- Cashier cannot edit saved bill
  BEGIN
    PERFORM public.update_bill_payment_mode(v_bill_id, 1, 'GPay');
    RAISE EXCEPTION 'FAIL [ROLE-03]: Cashier edited payment mode';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [ROLE-03]: Cashier blocked from editing saved bill (%).', SQLERRM;
  END;

  -- Switch to Manager A: edit payment mode succeeds (version 1 -> 2), stale version 1 fails
  PERFORM set_config('request.jwt.claims', json_build_object(
    'sub', 'aaaa2222-2222-4222-8222-222222222222',
    'role', 'authenticated'
  )::text, true);

  PERFORM public.update_bill_payment_mode(v_bill_id, 1, 'GPay');
  BEGIN
    PERFORM public.update_bill_payment_mode(v_bill_id, 1, 'Card');
    RAISE EXCEPTION 'FAIL [BILL-04]: Stale version edit succeeded';
  EXCEPTION WHEN serialization_failure THEN
    RAISE NOTICE 'PASS [BILL-04]: Stale version rejected (%).', SQLERRM;
  END;

  -- Manager cannot permanently delete soft-deleted bill
  PERFORM public.soft_delete_bill_atomic(v_bill_id, 2);
  BEGIN
    PERFORM public.permanent_delete_bill_atomic(v_bill_id);
    RAISE EXCEPTION 'FAIL [ROLE-05]: Manager permanently deleted Trash bill';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [ROLE-05]: Manager blocked from permanent deletion (%).', SQLERRM;
  END;

  -- Audit history cannot be altered or deleted
  BEGIN
    DELETE FROM public.product_history;
    RAISE EXCEPTION 'FAIL [AUDIT-01]: Authenticated deleted product_history';
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'PASS [AUDIT-01]: product_history DELETE blocked (%).', SQLERRM;
  END;

  -- PRIV-01: Verify private schema permissions (RLS helpers allowed; internal helpers denied)
  IF NOT has_schema_privilege('authenticated', 'private', 'USAGE')
     OR has_schema_privilege('authenticated', 'private', 'CREATE')
     OR has_schema_privilege('anon', 'private', 'USAGE') THEN
    RAISE EXCEPTION 'FAIL [PRIV-01]: Incorrect private schema privileges';
  END IF;

  IF NOT has_function_privilege('authenticated', 'private.current_shop_id()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'private.current_user_role()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'private.normalize_phone(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.require_active_member(public.user_role[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.compute_bill_payload(text, numeric, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'private.current_shop_id()', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL [PRIV-01]: Incorrect private function EXECUTE privileges';
  END IF;

  -- Direct customer insert via authenticated role must succeed using private.current_shop_id() + normalize_phone()
  INSERT INTO public.customers (name, phone) VALUES ('Direct Cust', '+91 98111-22233');
  RAISE NOTICE 'PASS [PRIV-01]: private schema grants & RLS/trigger evaluation verified.';

  -- PAY-01: Invalid payment modes rejected; all 6 app-supported modes accepted
  BEGIN
    PERFORM public.create_bill_atomic(
      gen_random_uuid(), NULL, CURRENT_DATE, 'Walk-in', '', '', 'normal', 'Bitcoin', 0, 400,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":0}]'::jsonb
    );
    RAISE EXCEPTION 'FAIL [PAY-01]: Unsupported payment mode accepted in create_bill_atomic';
  EXCEPTION WHEN invalid_parameter_value THEN
    RAISE NOTICE 'PASS [PAY-01]: Unsupported payment mode rejected (%).', SQLERRM;
  END;

  -- OFFLINE-01: Offline GST rejected when allow_offline_gst_bills = false (default)
  BEGIN
    PERFORM public.create_bill_atomic(
      gen_random_uuid(), 'OFFLINE-T1-20261210-001', CURRENT_DATE, 'Walk-in', '', '', 'gst', 'Cash', 0, 512,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    RAISE EXCEPTION 'FAIL [OFFLINE-01]: Offline GST bill succeeded while disabled';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'OFFLINE_GST_DISABLED' THEN RAISE; END IF;
    RAISE NOTICE 'PASS [OFFLINE-01]: Offline GST bill rejected when setting is false.';
  END;

  -- OFFLINE-03 & OFFLINE-04: Online GST & Offline Normal provisional sync work while allow_offline_gst_bills = false
  PERFORM public.create_bill_atomic(
    gen_random_uuid(), NULL, CURRENT_DATE, 'Walk-in', '', '', 'gst', 'GPay', 0, 512,
    '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
  );
  PERFORM public.create_bill_atomic(
    gen_random_uuid(), 'OFFLINE-T1-20261210-002', CURRENT_DATE, 'Walk-in', '', '', 'normal', 'PhonePe', 0, 400,
    '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":0}]'::jsonb
  );
  RAISE NOTICE 'PASS [OFFLINE-03 & OFFLINE-04]: Online GST & offline provisional Normal receipt succeeded.';

  -- OFFLINE-02: Offline GST succeeds only when allow_offline_gst_bills is explicitly enabled by manager/owner
  PERFORM public.update_shop_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, true, NULL);
  PERFORM public.create_bill_atomic(
    gen_random_uuid(), 'OFFLINE-T1-20261210-003', CURRENT_DATE, 'Walk-in', '', '', 'gst', 'Bank Transfer', 0, 512,
    '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
  );
  RAISE NOTICE 'PASS [OFFLINE-02]: Offline GST accepted after manager explicitly enabled allow_offline_gst_bills.';

  -- OFFLINE-05..08: update_bill_atomic offline GST enforcement & rollback checks
  DECLARE
    v_off_bill_res  JSONB;
    v_off_bill_id   UUID;
    v_off_cust_id   UUID;
    v_on_bill_res   JSONB;
    v_on_bill_id    UUID;
    v_stk_before    NUMERIC;
    v_cust_bills    INTEGER;
    v_cust_amt      NUMERIC;
    v_bill_ver      INTEGER;
    v_bill_type_cur TEXT;
    v_items_cnt     INTEGER;
    v_item_qty      NUMERIC;
  BEGIN
    -- Ensure allow_offline_gst_bills = false
    PERFORM public.update_shop_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL);

    -- Create an offline normal bill and an online normal bill as Manager A
    v_off_bill_res := public.create_bill_atomic(
      gen_random_uuid(), 'OFFLINE-T1-20261210-EDIT1', CURRENT_DATE, 'Offline Edit Cust', '9811199900', '', 'normal', 'Cash', 0, 400,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    v_off_bill_id := (v_off_bill_res->'bill'->>'id')::uuid;
    v_off_cust_id := (v_off_bill_res->'bill'->>'customer_id')::uuid;

    v_on_bill_res := public.create_bill_atomic(
      gen_random_uuid(), NULL, CURRENT_DATE, 'Online Edit Cust', '9811199901', '', 'normal', 'Cash', 0, 400,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    v_on_bill_id := (v_on_bill_res->'bill'->>'id')::uuid;

    SELECT stock INTO v_stk_before FROM public.products WHERE id = '33331111-1111-4111-8111-111111111111';

    -- OFFLINE-05: Offline normal -> GST edit MUST fail when allow_offline_gst_bills = false
    BEGIN
      PERFORM public.update_bill_atomic(
        v_off_bill_id, 1, 'Offline Edit Cust', '9811199900', '', 'gst', 'Cash', 0, 1024,
        '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":2,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
      );
      RAISE EXCEPTION 'FAIL [OFFLINE-05]: Offline normal bill converted to GST while disabled';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM <> 'OFFLINE_GST_DISABLED' THEN RAISE; END IF;
    END;

    -- Verify zero mutation on stock, bill version/type, bill_items, and customer aggregates
    SELECT stock INTO v_stock FROM public.products WHERE id = '33331111-1111-4111-8111-111111111111';
    SELECT version, bill_type INTO v_bill_ver, v_bill_type_cur FROM public.bills WHERE id = v_off_bill_id;
    SELECT count(*), sum(qty) INTO v_items_cnt, v_item_qty FROM public.bill_items WHERE bill_id = v_off_bill_id;
    SELECT total_bills, total_amount INTO v_cust_bills, v_cust_amt FROM public.customers WHERE id = v_off_cust_id;

    IF v_stock <> v_stk_before OR v_bill_ver <> 1 OR v_bill_type_cur <> 'normal'
       OR v_items_cnt <> 1 OR v_item_qty <> 1 OR v_cust_bills <> 1 OR v_cust_amt <> 400 THEN
      RAISE EXCEPTION 'FAIL [OFFLINE-05]: Rejected edit left partial changes';
    END IF;
    RAISE NOTICE 'PASS [OFFLINE-05]: Offline normal -> GST edit rejected; stock/version/items/customer unchanged.';

    -- OFFLINE-08: Offline normal -> normal edit remains permitted while allow_offline_gst_bills = false
    PERFORM public.update_bill_atomic(
      v_off_bill_id, 1, 'Offline Edit Cust', '9811199900', '', 'normal', 'GPay', 0, 400,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    RAISE NOTICE 'PASS [OFFLINE-08]: Offline normal -> normal edit succeeded while offline GST disabled.';

    -- OFFLINE-07: Online normal -> GST edit remains permitted while allow_offline_gst_bills = false
    PERFORM public.update_bill_atomic(
      v_on_bill_id, 1, 'Online Edit Cust', '9811199901', '', 'gst', 'Cash', 0, 512,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    RAISE NOTICE 'PASS [OFFLINE-07]: Online normal -> GST edit succeeded while offline GST disabled.';

    -- OFFLINE-06: Offline normal -> GST edit succeeds when allow_offline_gst_bills = true
    PERFORM public.update_shop_settings(NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, true, NULL);
    PERFORM public.update_bill_atomic(
      v_off_bill_id, 2, 'Offline Edit Cust', '9811199900', '', 'gst', 'GPay', 0, 512,
      '[{"product_id":"33331111-1111-4111-8111-111111111111","product_name":"Test Cement 50kg","qty":1,"rate":400,"disc_pct":0,"gst_pct":28}]'::jsonb
    );
    RAISE NOTICE 'PASS [OFFLINE-06]: Offline normal -> GST edit succeeded when allow_offline_gst_bills = true.';
  END;

  RESET ROLE;
END
$$;

ROLLBACK;
