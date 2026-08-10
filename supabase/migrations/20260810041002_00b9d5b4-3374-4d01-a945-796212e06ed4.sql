DROP TRIGGER IF EXISTS trg_materials_log_movement ON public.materials;
DROP TRIGGER IF EXISTS trg_log_material_quantity_change ON public.materials;
CREATE TRIGGER trg_log_material_quantity_change
AFTER INSERT OR UPDATE ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.log_material_quantity_change();

DELETE FROM public.stock_movements a
USING public.stock_movements b
WHERE a.id > b.id
  AND a.material_number = b.material_number
  AND a.created_at = b.created_at
  AND a.change = b.change
  AND a.quantity_before = b.quantity_before
  AND a.quantity_after = b.quantity_after;

UPDATE public.stock_movements sm
SET material_name = m.name
FROM public.materials m
WHERE COALESCE(sm.material_name,'') = ''
  AND m.material_number = sm.material_number
  AND COALESCE(m.name,'') <> '';

UPDATE public.notifications n
SET material_name = m.name
FROM public.materials m
WHERE COALESCE(n.material_name,'') = ''
  AND m.material_number = n.material_number
  AND COALESCE(m.name,'') <> '';