
-- Materials table
CREATE TABLE public.materials (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  material_number TEXT NOT NULL,
  location TEXT,
  quantity INTEGER NOT NULL DEFAULT 0,
  manufacturer_number TEXT,
  description TEXT,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_materials_number ON public.materials(material_number);

-- Orders table
CREATE TABLE public.orders (
  id BIGSERIAL PRIMARY KEY,
  material_number TEXT NOT NULL,
  order_number TEXT NOT NULL,
  order_status TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (material_number, order_number)
);
CREATE INDEX idx_orders_material ON public.orders(material_number);

-- Indents table
CREATE TABLE public.indents (
  id BIGSERIAL PRIMARY KEY,
  indent_no TEXT NOT NULL,
  ordered_date TEXT,
  code TEXT,
  description TEXT,
  name_of_materials TEXT,
  quantity_no INTEGER NOT NULL DEFAULT 0,
  sp TEXT,
  pr TEXT,
  status TEXT,
  note TEXT,
  images JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_indents_code ON public.indents(code);

-- updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER materials_updated_at BEFORE UPDATE ON public.materials
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER orders_updated_at BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER indents_updated_at BEFORE UPDATE ON public.indents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enable RLS, open access (app is public per user)
ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.indents ENABLE ROW LEVEL SECURITY;

CREATE POLICY "open all" ON public.materials FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "open all" ON public.orders FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "open all" ON public.indents FOR ALL USING (true) WITH CHECK (true);

-- Public storage bucket
INSERT INTO storage.buckets (id, name, public) VALUES ('parts-images', 'parts-images', true);

CREATE POLICY "parts images public read" ON storage.objects
  FOR SELECT USING (bucket_id = 'parts-images');
CREATE POLICY "parts images public insert" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'parts-images');
CREATE POLICY "parts images public update" ON storage.objects
  FOR UPDATE USING (bucket_id = 'parts-images');
CREATE POLICY "parts images public delete" ON storage.objects
  FOR DELETE USING (bucket_id = 'parts-images');
