CREATE OR REPLACE FUNCTION public.lower_indent_baseline_on_decrease()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE total integer;
BEGIN
  IF NEW.quantity >= OLD.quantity THEN RETURN NEW; END IF;
  SELECT COALESCE(SUM(quantity),0) INTO total FROM public.materials WHERE trim(material_number) = trim(NEW.material_number);
  UPDATE public.indents
     SET baseline_qty = total - COALESCE(notified_qty,0)
   WHERE supplied = false AND trim(code) = trim(NEW.material_number)
     AND COALESCE(baseline_qty,0) + COALESCE(notified_qty,0) > total;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_lower_indent_baseline ON public.materials;
CREATE TRIGGER trg_lower_indent_baseline AFTER UPDATE OF quantity ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.lower_indent_baseline_on_decrease();