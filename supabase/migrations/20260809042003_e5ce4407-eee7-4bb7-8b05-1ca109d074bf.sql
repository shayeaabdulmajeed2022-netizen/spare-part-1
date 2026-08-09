-- ============ profiles & permissions ============
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL UNIQUE,
  email text,
  full_name text,
  is_super_admin boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.user_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, permission)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_permissions TO authenticated;
GRANT ALL ON public.user_permissions TO service_role;
ALTER TABLE public.user_permissions ENABLE ROW LEVEL SECURITY;

CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============ helper functions ============
CREATE OR REPLACE FUNCTION public.is_super_admin(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE id = _user_id AND is_super_admin);
$$;

CREATE OR REPLACE FUNCTION public.has_permission(_user_id uuid, _permission text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user_id IS NOT NULL AND (
    public.is_super_admin(_user_id)
    OR EXISTS (SELECT 1 FROM public.user_permissions WHERE user_id = _user_id AND permission = _permission)
  );
$$;

CREATE OR REPLACE FUNCTION public.has_any_permission(_user_id uuid, _permissions text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT _user_id IS NOT NULL AND (
    public.is_super_admin(_user_id)
    OR EXISTS (SELECT 1 FROM public.user_permissions WHERE user_id = _user_id AND permission = ANY(_permissions))
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_inventory(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_any_permission(_user_id, ARRAY[
    'materials_view','indents_view','expired_items_view','unissued_items_view',
    'history_view','movement_archive_view','notifications_view','image_suggestions_view'
  ]);
$$;

-- bootstrap / self profile creation
CREATE OR REPLACE FUNCTION public.ensure_profile(_username text)
RETURNS public.profiles LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  prof public.profiles;
  first_user boolean;
  uname text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  SELECT * INTO prof FROM public.profiles WHERE id = uid;
  IF FOUND THEN RETURN prof; END IF;

  SELECT NOT EXISTS (SELECT 1 FROM public.profiles) INTO first_user;
  uname := COALESCE(NULLIF(trim(_username), ''), split_part((SELECT email FROM auth.users WHERE id = uid), '@', 1));
  IF EXISTS (SELECT 1 FROM public.profiles WHERE username = uname) THEN
    uname := uname || '-' || substr(uid::text, 1, 6);
  END IF;

  INSERT INTO public.profiles (id, username, email, is_super_admin)
  VALUES (uid, uname, (SELECT email FROM auth.users WHERE id = uid), first_user)
  RETURNING * INTO prof;
  RETURN prof;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.ensure_profile(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_profile(text) TO authenticated;

-- ============ policies: profiles & permissions ============
CREATE POLICY "read own or admin profiles" ON public.profiles FOR SELECT TO authenticated
  USING (id = auth.uid() OR public.is_super_admin(auth.uid()));
CREATE POLICY "admin manage profiles" ON public.profiles FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()) AND NOT is_super_admin);

CREATE POLICY "read own or admin permissions" ON public.user_permissions FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_super_admin(auth.uid()));
CREATE POLICY "admin manage permissions" ON public.user_permissions FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid()))
  WITH CHECK (public.is_super_admin(auth.uid()));

-- ============ lock down existing tables ============
DROP POLICY IF EXISTS "open all" ON public.materials;
DROP POLICY IF EXISTS "open all" ON public.indents;
DROP POLICY IF EXISTS "open all" ON public.notifications;
DROP POLICY IF EXISTS "open all" ON public.orders;
DROP POLICY IF EXISTS "open all" ON public.stock_movements;
DROP POLICY IF EXISTS "open all" ON public.stagnant_movements;
DROP POLICY IF EXISTS "open all" ON public.stagnant_items_movements;
DROP POLICY IF EXISTS "open all" ON public.stagnant_imports;
DROP POLICY IF EXISTS "open all" ON public.stagnant_access_logs;

REVOKE ALL ON public.materials, public.indents, public.notifications, public.orders,
  public.stock_movements, public.stagnant_movements, public.stagnant_items_movements,
  public.stagnant_imports, public.stagnant_access_logs FROM anon;

-- materials
CREATE POLICY "materials read" ON public.materials FOR SELECT TO authenticated USING (public.can_read_inventory(auth.uid()));
CREATE POLICY "materials insert" ON public.materials FOR INSERT TO authenticated WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['materials_create','excel_import','source_update']));
CREATE POLICY "materials update" ON public.materials FOR UPDATE TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['materials_edit','excel_import','source_update','bulk_image_upload','image_suggestions_view'])) WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['materials_edit','excel_import','source_update','bulk_image_upload','image_suggestions_view']));
CREATE POLICY "materials delete" ON public.materials FOR DELETE TO authenticated USING (public.has_permission(auth.uid(), 'materials_delete'));

-- indents
CREATE POLICY "indents read" ON public.indents FOR SELECT TO authenticated USING (public.can_read_inventory(auth.uid()));
CREATE POLICY "indents insert" ON public.indents FOR INSERT TO authenticated WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['indents_create','excel_import']));
CREATE POLICY "indents update" ON public.indents FOR UPDATE TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['indents_edit','excel_import'])) WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['indents_edit','excel_import']));
CREATE POLICY "indents delete" ON public.indents FOR DELETE TO authenticated USING (public.has_permission(auth.uid(), 'indents_delete'));

-- orders (legacy)
CREATE POLICY "orders read" ON public.orders FOR SELECT TO authenticated USING (public.can_read_inventory(auth.uid()));
CREATE POLICY "orders write" ON public.orders FOR ALL TO authenticated USING (public.has_permission(auth.uid(), 'materials_edit')) WITH CHECK (public.has_permission(auth.uid(), 'materials_edit'));

-- notifications
CREATE POLICY "notifications read" ON public.notifications FOR SELECT TO authenticated USING (public.has_permission(auth.uid(), 'notifications_view'));
CREATE POLICY "notifications update" ON public.notifications FOR UPDATE TO authenticated USING (public.has_permission(auth.uid(), 'notifications_view')) WITH CHECK (public.has_permission(auth.uid(), 'notifications_view'));
CREATE POLICY "notifications delete" ON public.notifications FOR DELETE TO authenticated USING (public.has_permission(auth.uid(), 'notifications_view'));

-- stock movements archive
CREATE POLICY "stock movements read" ON public.stock_movements FOR SELECT TO authenticated USING (public.has_permission(auth.uid(), 'movement_archive_view'));
CREATE POLICY "stock movements delete" ON public.stock_movements FOR DELETE TO authenticated USING (public.has_permission(auth.uid(), 'movement_archive_view'));

-- history / stagnant data
CREATE POLICY "stagnant movements read" ON public.stagnant_movements FOR SELECT TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['history_view','unissued_items_view','materials_view']));
CREATE POLICY "stagnant movements write" ON public.stagnant_movements FOR ALL TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['excel_import','history_view'])) WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['excel_import','history_view']));

CREATE POLICY "stagnant items read" ON public.stagnant_items_movements FOR SELECT TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['unissued_items_view','history_view']));
CREATE POLICY "stagnant items write" ON public.stagnant_items_movements FOR ALL TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['excel_import','unissued_items_view'])) WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['excel_import','unissued_items_view']));

CREATE POLICY "stagnant imports read" ON public.stagnant_imports FOR SELECT TO authenticated USING (public.has_any_permission(auth.uid(), ARRAY['unissued_items_view','history_view']));
CREATE POLICY "stagnant imports write" ON public.stagnant_imports FOR ALL TO authenticated USING (public.has_permission(auth.uid(), 'excel_import')) WITH CHECK (public.has_permission(auth.uid(), 'excel_import'));

CREATE POLICY "stagnant logs read" ON public.stagnant_access_logs FOR SELECT TO authenticated USING (public.has_permission(auth.uid(), 'unissued_items_view'));
CREATE POLICY "stagnant logs write" ON public.stagnant_access_logs FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);

-- ============ storage: parts-images ============
DROP POLICY IF EXISTS "parts images public insert" ON storage.objects;
DROP POLICY IF EXISTS "parts images public update" ON storage.objects;
DROP POLICY IF EXISTS "parts images public delete" ON storage.objects;

CREATE POLICY "parts images auth insert" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'parts-images' AND public.has_any_permission(auth.uid(), ARRAY['bulk_image_upload','materials_create','materials_edit','image_suggestions_view','indents_create','indents_edit']));
CREATE POLICY "parts images auth update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'parts-images' AND public.has_any_permission(auth.uid(), ARRAY['bulk_image_upload','materials_edit','image_suggestions_view','indents_edit']));
CREATE POLICY "parts images auth delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'parts-images' AND public.has_any_permission(auth.uid(), ARRAY['bulk_image_upload','materials_edit','materials_delete','image_suggestions_view','indents_edit','indents_delete']));