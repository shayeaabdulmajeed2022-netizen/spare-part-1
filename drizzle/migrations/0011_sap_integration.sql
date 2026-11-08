CREATE TABLE public.sap_integration_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  base_url text, api_endpoint text, sap_client text DEFAULT '300', system_id text,
  auth_method text NOT NULL DEFAULT 'basic', username text, secret text,
  plant text, storage_location text, timeout_ms integer NOT NULL DEFAULT 30000,
  mock_mode boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by text
);
GRANT ALL ON public.sap_integration_settings TO service_role;
ALTER TABLE public.sap_integration_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.sap_sync_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid, user_name text, status text NOT NULL, mock boolean NOT NULL DEFAULT false,
  total integer NOT NULL DEFAULT 0, new_count integer NOT NULL DEFAULT 0,
  updated_count integer NOT NULL DEFAULT 0, unchanged_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0, duration_ms integer NOT NULL DEFAULT 0,
  message text, changes_diff jsonb NOT NULL DEFAULT '[]'::jsonb
);
GRANT SELECT ON public.sap_sync_logs TO authenticated;
GRANT ALL ON public.sap_sync_logs TO service_role;
ALTER TABLE public.sap_sync_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "super admin reads sap logs" ON public.sap_sync_logs FOR SELECT TO authenticated USING (public.is_super_admin(auth.uid()));