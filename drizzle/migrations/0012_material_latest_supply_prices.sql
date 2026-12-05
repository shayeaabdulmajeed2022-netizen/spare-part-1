CREATE OR REPLACE FUNCTION public.latest_material_supply_prices()
RETURNS TABLE(material_number text, supply_date date, quantity numeric, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.has_permission(auth.uid(), 'materials_view') OR NOT public.has_permission(auth.uid(), 'materials_prices_view') THEN
    RAISE EXCEPTION 'Not authorized to view material prices' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT DISTINCT ON (m.material_number) m.material_number, m.posting_date, m.quantity, m.amount
  FROM public.stagnant_movements m
  WHERE m.quantity > 0
  ORDER BY m.material_number, m.posting_date DESC, m.id DESC;
END;
$$;
REVOKE ALL ON FUNCTION public.latest_material_supply_prices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.latest_material_supply_prices() TO authenticated;
COMMENT ON FUNCTION public.latest_material_supply_prices() IS 'Permission-gated latest positive HISTORY receipt per material, date then id tie-break, for unit price display.';