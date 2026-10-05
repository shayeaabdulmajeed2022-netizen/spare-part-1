CREATE TABLE public.material_orders (
  id bigserial PRIMARY KEY,
  material_number text NOT NULL UNIQUE,
  requested_qty integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'not_ordered',
  added_by text,
  confirmed_by text,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.material_orders TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.material_orders_id_seq TO authenticated;
GRANT ALL ON public.material_orders TO service_role;
ALTER TABLE public.material_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "material orders read" ON public.material_orders FOR SELECT TO authenticated USING (public.can_read_inventory(auth.uid()));
CREATE POLICY "material orders write" ON public.material_orders FOR ALL TO authenticated
  USING (public.has_permission(auth.uid(), 'expired_items_view'))
  WITH CHECK (public.has_permission(auth.uid(), 'expired_items_view'));
CREATE TRIGGER material_orders_updated_at BEFORE UPDATE ON public.material_orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();