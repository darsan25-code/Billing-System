-- ============================================================================
-- Migration 0002: Security Helpers, Normalization & Immutability Triggers
-- Project: Sree Vel Murugan Hardware and Tiles – Billing System 2.0
-- Spec: CLOUD-ARCHITECTURE-PLAN.md (Revision 1.2)
-- ============================================================================

-- 1. Membership Lookup Helpers (SECURITY DEFINER with locked search_path)
CREATE OR REPLACE FUNCTION private.current_shop_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT up.shop_id
  FROM public.user_profiles AS up
  WHERE up.id = auth.uid()
    AND up.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS public.user_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT up.role
  FROM public.user_profiles AS up
  WHERE up.id = auth.uid()
    AND up.is_active = true
  LIMIT 1;
$$;

-- Shared active-membership & role verification helper for SECURITY DEFINER RPCs
CREATE OR REPLACE FUNCTION private.require_active_member(
  p_allowed_roles public.user_role[],
  OUT o_uid UUID,
  OUT o_shop_id UUID,
  OUT o_role public.user_role
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_active BOOLEAN;
BEGIN
  o_uid := auth.uid();
  IF o_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED' USING ERRCODE = '28000';
  END IF;

  SELECT up.shop_id, up.role, up.is_active
    INTO o_shop_id, o_role, v_active
  FROM public.user_profiles AS up
  WHERE up.id = o_uid;

  IF NOT FOUND OR NOT COALESCE(v_active, false) OR o_shop_id IS NULL THEN
    RAISE EXCEPTION 'FORBIDDEN_NO_ACTIVE_SHOP' USING ERRCODE = '42501';
  END IF;

  IF p_allowed_roles IS NOT NULL AND NOT (o_role = ANY(p_allowed_roles)) THEN
    RAISE EXCEPTION 'FORBIDDEN_ROLE:%', o_role USING ERRCODE = '42501';
  END IF;
END;
$$;

-- 2. Phone Normalization Helper (matches Billing & Customer matching rules)
CREATE OR REPLACE FUNCTION private.normalize_phone(p_phone TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $$
DECLARE
  v_digits TEXT;
BEGIN
  v_digits := regexp_replace(COALESCE(p_phone, ''), '[^0-9]', '', 'g');
  IF length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN
    v_digits := substr(v_digits, 3);
  ELSIF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN
    v_digits := substr(v_digits, 2);
  END IF;
  RETURN v_digits;
END;
$$;

-- 3. Automatic updated_at Timestamp Trigger
CREATE OR REPLACE FUNCTION private.touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_shops_touch_updated_at
  BEFORE UPDATE ON public.shops
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_user_profiles_touch_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_shop_settings_touch_updated_at
  BEFORE UPDATE ON public.shop_settings
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_products_touch_updated_at
  BEFORE UPDATE ON public.products
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_product_costs_touch_updated_at
  BEFORE UPDATE ON public.product_costs
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_customers_touch_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

CREATE TRIGGER trg_bills_touch_updated_at
  BEFORE UPDATE ON public.bills
  FOR EACH ROW EXECUTE FUNCTION private.touch_updated_at();

-- 4. Anti-Escalation Trigger on user_profiles (Blocks shop_id / role / is_active tampering)
CREATE OR REPLACE FUNCTION private.protect_user_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.shop_id IS DISTINCT FROM OLD.shop_id
      OR NEW.role IS DISTINCT FROM OLD.role
      OR NEW.email IS DISTINCT FROM OLD.email
      OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'FORBIDDEN_PROFILE_COLUMN_UPDATE' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_user_profiles_protect_columns
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION private.protect_user_profile_columns();

-- 5. Customer Aggregate & Shop Integrity Trigger
ALTER TABLE public.customers
  ALTER COLUMN shop_id SET DEFAULT private.current_shop_id();

ALTER TABLE public.customers
  ALTER COLUMN created_by SET DEFAULT auth.uid();

CREATE OR REPLACE FUNCTION private.protect_customer_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog, public, private
AS $$
DECLARE
  v_shop_id UUID;
BEGIN
  NEW.name := trim(COALESCE(NEW.name, ''));
  NEW.phone := private.normalize_phone(NEW.phone);
  NEW.address := trim(COALESCE(NEW.address, ''));
  NEW.notes := trim(COALESCE(NEW.notes, ''));

  IF lower(NEW.name) LIKE '%walk-in%' AND NEW.phone = '' THEN
    RAISE EXCEPTION 'INVALID_CUSTOMER_WALKIN_RESERVED' USING ERRCODE = '22023';
  END IF;

  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    v_shop_id := private.current_shop_id();
    IF TG_OP = 'INSERT' THEN
      IF NEW.shop_id IS DISTINCT FROM v_shop_id THEN
        RAISE EXCEPTION 'FORBIDDEN_CROSS_TENANT_SHOP' USING ERRCODE = '42501';
      END IF;
      NEW.total_bills := 0;
      NEW.total_amount := 0;
      NEW.last_purchase_date := NULL;
      NEW.is_active := true;
      NEW.archived_at := NULL;
      NEW.archived_by := NULL;
      NEW.created_by := auth.uid();
    ELSIF TG_OP = 'UPDATE' THEN
      IF NEW.shop_id IS DISTINCT FROM OLD.shop_id
        OR NEW.total_bills IS DISTINCT FROM OLD.total_bills
        OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
        OR NEW.last_purchase_date IS DISTINCT FROM OLD.last_purchase_date
        OR NEW.is_active IS DISTINCT FROM OLD.is_active
        OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
        OR NEW.archived_by IS DISTINCT FROM OLD.archived_by
        OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
        RAISE EXCEPTION 'FORBIDDEN_CUSTOMER_PROTECTED_COLUMNS' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_customers_protect_fields
  BEFORE INSERT OR UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION private.protect_customer_fields();

-- 6. Strictly Append-Only Immutability Triggers on product_history & audit_logs
CREATE OR REPLACE FUNCTION private.prevent_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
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
