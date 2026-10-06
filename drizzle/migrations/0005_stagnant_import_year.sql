ALTER TABLE public.stagnant_items_movements ADD COLUMN IF NOT EXISTS import_year integer;
UPDATE public.stagnant_items_movements SET import_year = EXTRACT(YEAR FROM posting_date)::int WHERE import_year IS NULL;
ALTER TABLE public.stagnant_imports ADD COLUMN IF NOT EXISTS import_year integer;
CREATE INDEX IF NOT EXISTS stagnant_items_movements_import_year_idx ON public.stagnant_items_movements(import_year);