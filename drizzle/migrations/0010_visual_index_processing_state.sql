REVOKE INSERT, DELETE ON public.material_image_embeddings FROM authenticated;
CREATE TABLE public.visual_index_state (
 id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
 lease_token uuid,
 lease_until timestamptz,
 paused boolean NOT NULL DEFAULT false,
 pause_kind text,
 pause_message text,
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.visual_index_state TO authenticated;
GRANT ALL ON public.visual_index_state TO service_role;
ALTER TABLE public.visual_index_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "visual state read" ON public.visual_index_state FOR SELECT TO authenticated USING (public.has_permission(auth.uid(), 'visual_search_view'));
INSERT INTO public.visual_index_state(id) VALUES (1);
CREATE OR REPLACE FUNCTION public.acquire_visual_index_lease(token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE public.visual_index_state SET lease_token=token,lease_until=now()+interval '5 minutes',updated_at=now()
 WHERE id=1 AND NOT paused AND (lease_until IS NULL OR lease_until<now());
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.acquire_visual_index_lease(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_visual_index_lease(uuid) TO service_role;