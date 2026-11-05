CREATE OR REPLACE FUNCTION public.can_read_inventory(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.has_any_permission(_user_id, ARRAY[
    'materials_view','indents_view','expired_items_view','unissued_items_view',
    'history_view','movement_archive_view','notifications_view','image_suggestions_view',
    'visual_search_view','local_orders_view'
  ]);
$$;
INSERT INTO public.user_permissions (user_id, permission)
SELECT user_id, 'visual_search_view' FROM public.user_permissions WHERE permission = 'materials_view'
ON CONFLICT DO NOTHING;
INSERT INTO public.user_permissions (user_id, permission)
SELECT user_id, 'local_orders_view' FROM public.user_permissions WHERE permission = 'indents_view'
ON CONFLICT DO NOTHING;