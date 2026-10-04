UPDATE public.indents i
   SET baseline_qty = s.low - COALESCE(i.notified_qty,0)
  FROM (
    SELECT i2.id, MIN(sm.quantity_after) AS low
      FROM public.indents i2
      JOIN public.stock_movements sm ON trim(sm.material_number) = trim(i2.code) AND sm.created_at > i2.created_at
     WHERE i2.supplied = false
     GROUP BY i2.id
  ) s
 WHERE i.id = s.id AND COALESCE(i.baseline_qty,0) + COALESCE(i.notified_qty,0) > s.low;