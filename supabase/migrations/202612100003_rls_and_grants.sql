-- ============================================================================
-- Migration 0003: Three-Layer Grants & FORCE ROW LEVEL SECURITY Policies
-- Project: Sree Vel Murugan Hardware and Tiles – Billing System 2.0
-- Spec: CLOUD-ARCHITECTURE-PLAN.md (Revision 1.2) & PHASE-1.2-REVIEW.md
-- ============================================================================

-- Layer 1: Revoke all default & anonymous access
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- Minimum private schema privileges required for RLS evaluation and customer trigger:
--   - USAGE on schema private for authenticated (NOT CREATE; NOT granted to anon/PUBLIC)
--   - EXECUTE ONLY on RLS membership helpers + pure normalize_phone helper
--   - Internal mutation helpers (require_active_member, compute_bill_payload,
--     resolve_bill_customer) and trigger functions remain inaccessible to clients.
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_shop_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.normalize_phone(TEXT) TO authenticated;

-- Grant authenticated read access (subject to FORCE RLS)
GRANT SELECT ON
  public.shops,
  public.user_profiles,
  public.shop_settings,
  public.products,
  public.product_costs,
  public.product_history,
  public.customers,
  public.bill_sequences,
  public.bills,
  public.bill_items,
  public.audit_logs
TO authenticated;

-- User profile: only own full_name is client-updatable
GRANT UPDATE (full_name) ON public.user_profiles TO authenticated;

-- Customers: direct non-aggregate creation/edit permitted for active shop staff
GRANT INSERT (name, phone, address, notes) ON public.customers TO authenticated;
GRANT UPDATE (name, phone, address, notes) ON public.customers TO authenticated;

-- Layer 2: Enable & FORCE Row-Level Security on ALL 11 tables
ALTER TABLE public.shops           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shops           FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.user_profiles   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles   FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.shop_settings   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_settings   FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.products        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products        FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.product_costs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_costs   FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.product_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_history FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.customers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers       FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.bill_sequences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_sequences  FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.bills           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bills           FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.bill_items      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bill_items      FORCE  ROW LEVEL SECURITY;

ALTER TABLE public.audit_logs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs      FORCE  ROW LEVEL SECURITY;

-- ── 1. shops ────────────────────────────────────────────────────────────────
CREATE POLICY shops_select_own
  ON public.shops FOR SELECT TO authenticated
  USING (id = private.current_shop_id());

-- ── 2. user_profiles ────────────────────────────────────────────────────────
CREATE POLICY user_profiles_select_self_or_mgmt
  ON public.user_profiles FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR (
      shop_id = private.current_shop_id()
      AND private.current_user_role() IN ('owner', 'manager')
    )
  );

CREATE POLICY user_profiles_update_self_name
  ON public.user_profiles FOR UPDATE TO authenticated
  USING (id = auth.uid() AND is_active = true)
  WITH CHECK (id = auth.uid() AND shop_id = private.current_shop_id());

-- ── 3. shop_settings ────────────────────────────────────────────────────────
CREATE POLICY shop_settings_select_own
  ON public.shop_settings FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 4. products ─────────────────────────────────────────────────────────────
CREATE POLICY products_select_own
  ON public.products FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 5. product_costs (Restricted: hidden from cashiers) ─────────────────────
CREATE POLICY product_costs_select_privileged
  ON public.product_costs FOR SELECT TO authenticated
  USING (
    shop_id = private.current_shop_id()
    AND private.current_user_role() IN ('owner', 'manager', 'accountant')
  );

-- ── 6. product_history ──────────────────────────────────────────────────────
CREATE POLICY product_history_select_own
  ON public.product_history FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 7. customers ────────────────────────────────────────────────────────────
CREATE POLICY customers_select_own
  ON public.customers FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

CREATE POLICY customers_insert_staff
  ON public.customers FOR INSERT TO authenticated
  WITH CHECK (
    shop_id = private.current_shop_id()
    AND private.current_user_role() IN ('owner', 'manager', 'cashier')
  );

CREATE POLICY customers_update_staff
  ON public.customers FOR UPDATE TO authenticated
  USING (
    shop_id = private.current_shop_id()
    AND private.current_user_role() IN ('owner', 'manager', 'cashier')
  )
  WITH CHECK (
    shop_id = private.current_shop_id()
    AND private.current_user_role() IN ('owner', 'manager', 'cashier')
  );

-- ── 8. bill_sequences ───────────────────────────────────────────────────────
CREATE POLICY bill_sequences_select_own
  ON public.bill_sequences FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 9. bills ────────────────────────────────────────────────────────────────
CREATE POLICY bills_select_own
  ON public.bills FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 10. bill_items ──────────────────────────────────────────────────────────
CREATE POLICY bill_items_select_own
  ON public.bill_items FOR SELECT TO authenticated
  USING (shop_id = private.current_shop_id());

-- ── 11. audit_logs ──────────────────────────────────────────────────────────
CREATE POLICY audit_logs_select_privileged
  ON public.audit_logs FOR SELECT TO authenticated
  USING (
    shop_id = private.current_shop_id()
    AND private.current_user_role() IN ('owner', 'manager', 'accountant')
  );
