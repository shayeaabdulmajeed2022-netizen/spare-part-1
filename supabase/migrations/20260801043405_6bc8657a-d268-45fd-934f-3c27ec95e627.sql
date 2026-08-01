CREATE TABLE public.notifications (
  id BIGSERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('increase','decrease','out_of_stock')),
  material_id BIGINT,
  material_number TEXT NOT NULL,
  material_name TEXT,
  quantity_before INTEGER NOT NULL DEFAULT 0,
  quantity_after INTEGER NOT NULL DEFAULT 0,
  change INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  body TEXT,
  actor TEXT,
  read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO anon;
GRANT ALL ON public.notifications TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.notifications_id_seq TO anon, authenticated;
GRANT ALL ON SEQUENCE public.notifications_id_seq TO service_role;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY "open all" ON public.notifications FOR ALL USING (true) WITH CHECK (true);

CREATE INDEX idx_notifications_created_at ON public.notifications (created_at DESC);
CREATE INDEX idx_notifications_material_number ON public.notifications (material_number);

CREATE OR REPLACE FUNCTION public.notify_material_quantity_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  before_q INTEGER;
  after_q INTEGER;
  diff INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    before_q := 0;
    after_q := COALESCE(NEW.quantity, 0);
  ELSE
    before_q := COALESCE(OLD.quantity, 0);
    after_q := COALESCE(NEW.quantity, 0);
  END IF;

  diff := after_q - before_q;
  IF diff = 0 THEN
    RETURN NEW;
  END IF;

  IF after_q = 0 THEN
    INSERT INTO public.notifications (type, material_id, material_number, material_name, quantity_before, quantity_after, change, title, body)
    VALUES ('out_of_stock', NEW.id, NEW.material_number, NEW.name, before_q, after_q, diff,
      'نفاد المخزون: ' || NEW.name,
      'الصنف ' || NEW.material_number || ' أصبح غير متوفر. آخر كمية قبل النفاد: ' || before_q || '. يحتاج إلى إعادة طلب.');
  ELSIF diff > 0 THEN
    INSERT INTO public.notifications (type, material_id, material_number, material_name, quantity_before, quantity_after, change, title, body)
    VALUES ('increase', NEW.id, NEW.material_number, NEW.name, before_q, after_q, diff,
      'زيادة كمية: ' || NEW.name,
      'الصنف ' || NEW.material_number || ' زادت كميته من ' || before_q || ' إلى ' || after_q || ' (+' || diff || ')');
  ELSE
    INSERT INTO public.notifications (type, material_id, material_number, material_name, quantity_before, quantity_after, change, title, body)
    VALUES ('decrease', NEW.id, NEW.material_number, NEW.name, before_q, after_q, diff,
      'نقص كمية: ' || NEW.name,
      'الصنف ' || NEW.material_number || ' نقصت كميته من ' || before_q || ' إلى ' || after_q || ' (' || diff || ')');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_materials_notify ON public.materials;
CREATE TRIGGER trg_materials_notify
AFTER INSERT OR UPDATE OF quantity ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.notify_material_quantity_change();

DROP TRIGGER IF EXISTS trg_materials_log_movement ON public.materials;
CREATE TRIGGER trg_materials_log_movement
AFTER INSERT OR UPDATE OF quantity ON public.materials
FOR EACH ROW EXECUTE FUNCTION public.log_material_quantity_change();

ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;