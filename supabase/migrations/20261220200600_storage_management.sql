-- Storage Management section (Admin-only)
-- Adds department-scoped reference quota settings, audit log, strict admin check,
-- and SECURITY DEFINER RPCs for pg_database_size and server-side orphan detection.

CREATE TABLE IF NOT EXISTS public.storage_settings (
  department_id uuid PRIMARY KEY REFERENCES public.departments(id) ON DELETE CASCADE,
  quota_bytes bigint NOT NULL DEFAULT 1073741824 CHECK (quota_bytes > 0),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.storage_audit_logs (
  id bigserial PRIMARY KEY,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name text,
  action text NOT NULL,
  target text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_storage_audit_logs_created_at
  ON public.storage_audit_logs (created_at DESC);

ALTER TABLE public.storage_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_audit_logs ENABLE ROW LEVEL SECURITY;

-- Strict Admin check combining profiles.is_super_admin, user_roles ('super_admin'/'admin'),
-- and explicit 'storage_manage' permission.
CREATE OR REPLACE FUNCTION public.is_storage_admin(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NOT NULL AND (
    public.is_super_admin(_user_id)
    OR EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = _user_id
        AND lower(role) IN ('super_admin', 'admin')
    )
    OR public.has_permission(_user_id, 'storage_manage')
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_storage_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_storage_admin(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS storage_settings_admin_select ON public.storage_settings;
CREATE POLICY storage_settings_admin_select ON public.storage_settings
  FOR SELECT TO authenticated
  USING (public.is_storage_admin(auth.uid()));

DROP POLICY IF EXISTS storage_settings_admin_insert ON public.storage_settings;
CREATE POLICY storage_settings_admin_insert ON public.storage_settings
  FOR INSERT TO authenticated
  WITH CHECK (public.is_storage_admin(auth.uid()));

DROP POLICY IF EXISTS storage_settings_admin_update ON public.storage_settings;
CREATE POLICY storage_settings_admin_update ON public.storage_settings
  FOR UPDATE TO authenticated
  USING (public.is_storage_admin(auth.uid()))
  WITH CHECK (public.is_storage_admin(auth.uid()));

DROP POLICY IF EXISTS storage_audit_logs_admin_select ON public.storage_audit_logs;
CREATE POLICY storage_audit_logs_admin_select ON public.storage_audit_logs
  FOR SELECT TO authenticated
  USING (public.is_storage_admin(auth.uid()));

DROP POLICY IF EXISTS storage_audit_logs_admin_insert ON public.storage_audit_logs;
CREATE POLICY storage_audit_logs_admin_insert ON public.storage_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_storage_admin(auth.uid()));

-- Extracts normalized storage object key from either a raw path key or a Supabase public URL
-- pointing to the parts-images bucket. External third-party URLs return NULL.
CREATE OR REPLACE FUNCTION public.extract_parts_image_key(_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  cleaned text;
  marker text := '/storage/v1/object/public/parts-images/';
  idx integer;
BEGIN
  IF _raw IS NULL OR btrim(_raw) = '' THEN
    RETURN NULL;
  END IF;
  cleaned := btrim(_raw);
  idx := position(marker IN cleaned);
  IF idx > 0 THEN
    cleaned := substring(cleaned FROM idx + length(marker));
    cleaned := split_part(cleaned, '?', 1);
    cleaned := split_part(cleaned, '#', 1);
    RETURN NULLIF(ltrim(cleaned, '/'), '');
  END IF;
  IF cleaned ~* '^https?://' THEN
    RETURN NULL;
  END IF;
  cleaned := split_part(cleaned, '?', 1);
  cleaned := split_part(cleaned, '#', 1);
  RETURN NULLIF(ltrim(cleaned, '/'), '');
END;
$$;

-- Admin-only RPC returning database size, bucket stats, top tables,
-- server-side orphan detection for parts-images, quota, and latest audit logs.
CREATE OR REPLACE FUNCTION public.get_storage_overview(_department_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_dept uuid := COALESCE(_department_id, public.current_department());
  v_db_size bigint := 0;
  v_quota_bytes bigint := 1073741824;
  v_bucket_bytes bigint := 0;
  v_bucket_count integer := 0;
  v_tables jsonb := '[]'::jsonb;
  v_files jsonb := '[]'::jsonb;
  v_logs jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_storage_admin(v_uid) THEN
    RAISE EXCEPTION 'غير مصرح لك بالوصول إلى بيانات التخزين' USING ERRCODE = '42501';
  END IF;

  SELECT pg_database_size(current_database()) INTO v_db_size;

  IF v_dept IS NOT NULL THEN
    SELECT ss.quota_bytes INTO v_quota_bytes
    FROM public.storage_settings ss
    WHERE ss.department_id = v_dept;
    v_quota_bytes := COALESCE(v_quota_bytes, 1073741824);
  END IF;

  SELECT
    COALESCE(SUM(COALESCE((o.metadata->>'size')::bigint, 0)), 0),
    COUNT(*)::integer
  INTO v_bucket_bytes, v_bucket_count
  FROM storage.objects o
  WHERE o.bucket_id = 'parts-images';

  SELECT COALESCE(jsonb_agg(row_to_json(t)), '[]'::jsonb)
  INTO v_tables
  FROM (
    SELECT
      c.relname AS table_name,
      pg_total_relation_size(c.oid)::bigint AS total_bytes,
      GREATEST(c.reltuples::bigint, 0) AS row_estimate
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
    ORDER BY pg_total_relation_size(c.oid) DESC
    LIMIT 25
  ) t;

  WITH refs AS (
    SELECT
      public.extract_parts_image_key(img.value) AS object_key,
      'materials'::text AS source
    FROM public.materials m
    CROSS JOIN LATERAL (
      SELECT jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(to_jsonb(m.images)) = 'array' THEN to_jsonb(m.images)
          ELSE '[]'::jsonb
        END
      ) AS value
    ) img
    UNION ALL
    SELECT
      public.extract_parts_image_key(img.value) AS object_key,
      'indents'::text AS source
    FROM public.indents i
    CROSS JOIN LATERAL (
      SELECT jsonb_array_elements_text(
        CASE
          WHEN jsonb_typeof(to_jsonb(i.images)) = 'array' THEN to_jsonb(i.images)
          ELSE '[]'::jsonb
        END
      ) AS value
    ) img
  ),
  ref_agg AS (
    SELECT
      r.object_key,
      COUNT(*)::integer AS linked_count,
      array_agg(DISTINCT r.source ORDER BY r.source) AS linked_sources
    FROM refs r
    WHERE r.object_key IS NOT NULL
    GROUP BY r.object_key
  )
  SELECT COALESCE(jsonb_agg(row_to_json(f)), '[]'::jsonb)
  INTO v_files
  FROM (
    SELECT
      o.name,
      COALESCE((o.metadata->>'size')::bigint, 0) AS size_bytes,
      COALESCE(o.metadata->>'mimetype', '') AS mime_type,
      o.created_at,
      o.updated_at,
      COALESCE(ra.linked_count, 0) AS linked_count,
      COALESCE(ra.linked_sources, ARRAY[]::text[]) AS linked_sources
    FROM storage.objects o
    LEFT JOIN ref_agg ra ON ra.object_key = o.name
    WHERE o.bucket_id = 'parts-images'
    ORDER BY o.created_at DESC NULLS LAST
    LIMIT 5000
  ) f;

  SELECT COALESCE(jsonb_agg(row_to_json(l)), '[]'::jsonb)
  INTO v_logs
  FROM (
    SELECT
      id,
      action,
      target,
      actor_name,
      details,
      created_at
    FROM public.storage_audit_logs
    WHERE v_dept IS NULL OR department_id IS NULL OR department_id = v_dept
    ORDER BY created_at DESC
    LIMIT 30
  ) l;

  RETURN jsonb_build_object(
    'db_size_bytes', v_db_size,
    'db_size_available', true,
    'bucket_total_bytes', v_bucket_bytes,
    'bucket_file_count', v_bucket_count,
    'quota_bytes', v_quota_bytes,
    'tables', v_tables,
    'files', v_files,
    'audit_logs', v_logs
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_storage_overview(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_storage_overview(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_storage_quota(_department_id uuid, _quota_bytes bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_storage_admin(v_uid) THEN
    RAISE EXCEPTION 'غير مصرح لك بتعديل حد السعة' USING ERRCODE = '42501';
  END IF;
  IF _department_id IS NULL THEN
    RAISE EXCEPTION 'معرّف القسم مطلوب';
  END IF;
  IF _quota_bytes < 1048576 OR _quota_bytes > 10995116277760 THEN
    RAISE EXCEPTION 'حد السعة يجب أن يكون بين 1 MB و 10 TB';
  END IF;

  SELECT COALESCE(NULLIF(full_name, ''), username, email, 'admin')
  INTO v_actor
  FROM public.profiles
  WHERE id = v_uid;

  INSERT INTO public.storage_settings (department_id, quota_bytes, updated_by, updated_at)
  VALUES (_department_id, _quota_bytes, v_uid, now())
  ON CONFLICT (department_id)
  DO UPDATE SET
    quota_bytes = EXCLUDED.quota_bytes,
    updated_by = EXCLUDED.updated_by,
    updated_at = now();

  INSERT INTO public.storage_audit_logs (department_id, actor_id, actor_name, action, target, details)
  VALUES (
    _department_id,
    v_uid,
    COALESCE(v_actor, 'admin'),
    'quota_updated',
    _department_id::text,
    jsonb_build_object('quota_bytes', _quota_bytes)
  );

  RETURN jsonb_build_object('quota_bytes', _quota_bytes);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_storage_quota(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_storage_quota(uuid, bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.log_storage_audit(
  _department_id uuid,
  _action text,
  _target text,
  _details jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_actor text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_storage_admin(v_uid) THEN
    RAISE EXCEPTION 'غير مصرح لك بتسجيل عملية تخزين' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(full_name, ''), username, email, 'admin')
  INTO v_actor
  FROM public.profiles
  WHERE id = v_uid;

  INSERT INTO public.storage_audit_logs (department_id, actor_id, actor_name, action, target, details)
  VALUES (
    _department_id,
    v_uid,
    COALESCE(v_actor, 'admin'),
    left(COALESCE(_action, 'unknown'), 80),
    left(COALESCE(_target, ''), 300),
    COALESCE(_details, '{}'::jsonb)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.log_storage_audit(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_storage_audit(uuid, text, text, jsonb) TO authenticated, service_role;
