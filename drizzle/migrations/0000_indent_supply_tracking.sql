ALTER TABLE public.indents
  ADD COLUMN IF NOT EXISTS baseline_qty integer,
  ADD COLUMN IF NOT EXISTS notified_qty integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS supplied boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS supplied_qty integer,
  ADD COLUMN IF NOT EXISTS actual_qty integer,
  ADD COLUMN IF NOT EXISTS supply_status text,
  ADD COLUMN IF NOT EXISTS supplied_at timestamptz,
  ADD COLUMN IF NOT EXISTS supplied_by text;

CREATE OR REPLACE FUNCTION public.set_indent_baseline()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.code IS DISTINCT FROM OLD.code THEN
    SELECT COALESCE(SUM(m.quantity),0)::int INTO NEW.baseline_qty
      FROM public.materials m WHERE trim(m.material_number) = trim(COALESCE(NEW.code,''));
    NEW.notified_qty := 0;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS indents_set_baseline ON public.indents;
CREATE TRIGGER indents_set_baseline BEFORE INSERT OR UPDATE OF code ON public.indents
FOR EACH ROW EXECUTE FUNCTION public.set_indent_baseline();

UPDATE public.indents i SET baseline_qty = COALESCE((
  SELECT SUM(m.quantity)::int FROM public.materials m WHERE trim(m.material_number) = trim(COALESCE(i.code,''))
),0) WHERE i.baseline_qty IS NULL;