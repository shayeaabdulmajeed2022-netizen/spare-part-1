
CREATE TABLE public.stock_movements (
  id BIGSERIAL PRIMARY KEY,
  material_id BIGINT,
  material_number TEXT NOT NULL,
  material_name TEXT,
  change INTEGER NOT NULL,
  quantity_before INTEGER NOT NULL DEFAULT 0,
  quantity_after INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_stock_movements_material_number ON public.stock_movements(material_number);
CREATE INDEX idx_stock_movements_created_at ON public.stock_movements(created_at DESC);

ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY "open all" ON public.stock_movements FOR ALL USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.log_material_quantity_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  diff INTEGER;
  before_q INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.quantity IS NOT NULL AND NEW.quantity <> 0 THEN
      INSERT INTO public.stock_movements (material_id, material_number, material_name, change, quantity_before, quantity_after, reason)
      VALUES (NEW.id, NEW.material_number, NEW.name, NEW.quantity, 0, NEW.quantity, 'إنشاء مادة');
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    before_q := COALESCE(OLD.quantity, 0);
    diff := COALESCE(NEW.quantity, 0) - before_q;
    IF diff <> 0 THEN
      INSERT INTO public.stock_movements (material_id, material_number, material_name, change, quantity_before, quantity_after, reason)
      VALUES (NEW.id, NEW.material_number, NEW.name, diff, before_q, NEW.quantity,
        CASE WHEN diff > 0 THEN 'زيادة كمية' ELSE 'نقص كمية' END);
    END IF;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_material_quantity_change ON public.materials;
CREATE TRIGGER trg_log_material_quantity_change
AFTER INSERT OR UPDATE OF quantity ON public.materials
FOR EACH ROW
EXECUTE FUNCTION public.log_material_quantity_change();
