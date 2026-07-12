
CREATE TABLE public.stagnant_items_movements (
  id BIGSERIAL PRIMARY KEY,
  material_number TEXT NOT NULL,
  material_name TEXT,
  posting_date DATE NOT NULL,
  quantity NUMERIC NOT NULL DEFAULT 0,
  amount NUMERIC NOT NULL DEFAULT 0,
  row_hash TEXT NOT NULL,
  import_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.stagnant_items_movements TO anon, authenticated;
GRANT ALL ON public.stagnant_items_movements TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.stagnant_items_movements_id_seq TO anon, authenticated;
GRANT ALL ON SEQUENCE public.stagnant_items_movements_id_seq TO service_role;

ALTER TABLE public.stagnant_items_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "open all" ON public.stagnant_items_movements FOR ALL USING (true) WITH CHECK (true);

CREATE INDEX idx_stagnant_items_movements_material ON public.stagnant_items_movements(material_number);
CREATE INDEX idx_stagnant_items_movements_date ON public.stagnant_items_movements(posting_date);
