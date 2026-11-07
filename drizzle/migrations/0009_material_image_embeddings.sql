CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

CREATE TABLE public.material_image_embeddings (
  id bigserial PRIMARY KEY,
  material_id bigint NOT NULL REFERENCES public.materials(id) ON DELETE CASCADE,
  image_key text NOT NULL,
  model text NOT NULL DEFAULT 'google/gemini-embedding-2',
  embedding extensions.vector(3072) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (material_id, image_key, model)
);

GRANT SELECT, INSERT, DELETE ON public.material_image_embeddings TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.material_image_embeddings_id_seq TO authenticated;
GRANT ALL ON public.material_image_embeddings TO service_role;
ALTER TABLE public.material_image_embeddings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "image index read" ON public.material_image_embeddings FOR SELECT TO authenticated
  USING (public.has_permission(auth.uid(), 'visual_search_view'));
CREATE POLICY "image index insert" ON public.material_image_embeddings FOR INSERT TO authenticated
  WITH CHECK (public.has_permission(auth.uid(), 'visual_search_view'));
CREATE POLICY "image index delete" ON public.material_image_embeddings FOR DELETE TO authenticated
  USING (public.has_permission(auth.uid(), 'visual_search_view'));

CREATE INDEX material_image_embeddings_hnsw ON public.material_image_embeddings
  USING hnsw ((embedding::extensions.halfvec(3072)) extensions.halfvec_cosine_ops);

CREATE OR REPLACE FUNCTION public.prune_material_image_embeddings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.images IS DISTINCT FROM OLD.images THEN
    DELETE FROM public.material_image_embeddings e
     WHERE e.material_id = NEW.id
       AND NOT (COALESCE(NEW.images, '[]'::jsonb) ? e.image_key);
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_prune_material_image_embeddings AFTER UPDATE OF images ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.prune_material_image_embeddings();

CREATE OR REPLACE FUNCTION public.match_material_images(query_embedding extensions.vector(3072), match_count integer DEFAULT 40)
RETURNS TABLE (material_id bigint, image_key text, similarity double precision)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, extensions AS $$
  SELECT e.material_id, e.image_key,
         1 - (e.embedding::halfvec(3072) <=> query_embedding::halfvec(3072)) AS similarity
    FROM public.material_image_embeddings e
   WHERE e.model = 'google/gemini-embedding-2'
   ORDER BY e.embedding::halfvec(3072) <=> query_embedding::halfvec(3072)
   LIMIT LEAST(GREATEST(match_count, 1), 100);
$$;
GRANT EXECUTE ON FUNCTION public.match_material_images(extensions.vector, integer) TO authenticated;