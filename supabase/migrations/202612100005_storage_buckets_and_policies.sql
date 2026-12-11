-- ============================================================================
-- Migration 0005: Private Storage Buckets & Tenant-Scoped RLS Policies
-- Project: Sree Vel Murugan Hardware and Tiles – Billing System 2.0
-- Spec: CLOUD-ARCHITECTURE-PLAN.md (Revision 1.2)
-- ============================================================================

-- Create private buckets (all non-public; access via authenticated RLS or signed URLs)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('shop-assets', 'shop-assets', false, 5242880,  ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']),
  ('invoices',    'invoices',    false, 10485760, ARRAY['application/pdf']),
  ('backups',     'backups',     false, 52428800, ARRAY['application/json', 'application/zip'])
ON CONFLICT (id) DO UPDATE
  SET public             = EXCLUDED.public,
      file_size_limit    = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Path convention enforced on every bucket: {shop_id}/...
-- (storage.foldername(name))[1] extracts the top-level folder segment (shop_id).

-- ── Bucket 1: shop-assets (Shop Logos) ──────────────────────────────────────
CREATE POLICY storage_shop_assets_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'shop-assets'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
  );

CREATE POLICY storage_shop_assets_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'shop-assets'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  );

CREATE POLICY storage_shop_assets_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'shop-assets'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  )
  WITH CHECK (
    bucket_id = 'shop-assets'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  );

CREATE POLICY storage_shop_assets_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'shop-assets'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  );

-- ── Bucket 2: invoices (Archived PDFs) ──────────────────────────────────────
CREATE POLICY storage_invoices_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'invoices'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
  );

CREATE POLICY storage_invoices_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'invoices'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager', 'cashier')
  );

CREATE POLICY storage_invoices_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'invoices'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  )
  WITH CHECK (
    bucket_id = 'invoices'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'manager')
  );

CREATE POLICY storage_invoices_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'invoices'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() = 'owner'
  );

-- ── Bucket 3: backups (Private JSON / ZIP Snapshots – Owner Only) ───────────
CREATE POLICY storage_backups_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'backups'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() IN ('owner', 'accountant')
  );

CREATE POLICY storage_backups_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'backups'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() = 'owner'
  );

CREATE POLICY storage_backups_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'backups'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() = 'owner'
  )
  WITH CHECK (
    bucket_id = 'backups'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() = 'owner'
  );

CREATE POLICY storage_backups_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'backups'
    AND (storage.foldername(name))[1] = private.current_shop_id()::text
    AND private.current_user_role() = 'owner'
  );
