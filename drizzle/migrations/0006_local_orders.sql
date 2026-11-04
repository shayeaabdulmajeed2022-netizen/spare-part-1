CREATE TABLE public.local_orders (
  id bigserial PRIMARY KEY,
  purchase_order text,
  purchase_requisition text,
  material text,
  linked_material_number text,
  quantity_requested numeric NOT NULL DEFAULT 0,
  unit_of_measure text,
  short_text text,
  manufacturer_part_no text,
  total_value numeric,
  release_date date,
  notes text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.local_orders TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.local_orders_id_seq TO authenticated;
GRANT ALL ON public.local_orders TO service_role;
ALTER TABLE public.local_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "local orders read" ON public.local_orders FOR SELECT TO authenticated USING (public.can_read_inventory(auth.uid()));
CREATE POLICY "local orders insert" ON public.local_orders FOR INSERT TO authenticated WITH CHECK (public.has_any_permission(auth.uid(), ARRAY['indents_create','excel_import']));
CREATE POLICY "local orders update" ON public.local_orders FOR UPDATE TO authenticated USING (public.has_permission(auth.uid(), 'indents_edit')) WITH CHECK (public.has_permission(auth.uid(), 'indents_edit'));
CREATE POLICY "local orders delete" ON public.local_orders FOR DELETE TO authenticated USING (public.has_permission(auth.uid(), 'indents_delete'));
CREATE INDEX local_orders_material_idx ON public.local_orders (material);
CREATE TRIGGER local_orders_updated_at BEFORE UPDATE ON public.local_orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();