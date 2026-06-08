
CREATE TABLE public.stagnant_imports (
  id BIGSERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  rows_count INTEGER NOT NULL DEFAULT 0,
  rows_inserted INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stagnant_imports TO anon, authenticated;
GRANT ALL ON public.stagnant_imports TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.stagnant_imports_id_seq TO anon, authenticated, service_role;
ALTER TABLE public.stagnant_imports ENABLE ROW LEVEL SECURITY;
CREATE POLICY "open all" ON public.stagnant_imports FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE public.stagnant_movements (
  id BIGSERIAL PRIMARY KEY,
  material_number TEXT NOT NULL,
  material_name TEXT,
  posting_date DATE NOT NULL,
  quantity NUMERIC NOT NULL DEFAULT 0,
  amount NUMERIC NOT NULL DEFAULT 0,
  import_id BIGINT REFERENCES public.stagnant_imports(id) ON DELETE SET NULL,
  row_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stagnant_movements TO anon, authenticated;
GRANT ALL ON public.stagnant_movements TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.stagnant_movements_id_seq TO anon, authenticated, service_role;
ALTER TABLE public.stagnant_movements ENABLE ROW LEVEL SECURITY;
CREATE POLICY "open all" ON public.stagnant_movements FOR ALL USING (true) WITH CHECK (true);
CREATE INDEX idx_stagnant_movements_material ON public.stagnant_movements(material_number);
CREATE INDEX idx_stagnant_movements_date ON public.stagnant_movements(posting_date);

CREATE TABLE public.stagnant_access_logs (
  id BIGSERIAL PRIMARY KEY,
  success BOOLEAN NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.stagnant_access_logs TO anon, authenticated;
GRANT ALL ON public.stagnant_access_logs TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.stagnant_access_logs_id_seq TO anon, authenticated, service_role;
ALTER TABLE public.stagnant_access_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "open all" ON public.stagnant_access_logs FOR ALL USING (true) WITH CHECK (true);
