BEGIN;

ALTER TABLE public.emergency_reports
  DROP CONSTRAINT IF EXISTS emergency_reports_status_check;

ALTER TABLE public.emergency_reports
  ADD CONSTRAINT emergency_reports_status_check
    CHECK (status IN ('Submitted', 'Acknowledged', 'In Progress', 'Referred', 'Resolved', 'Closed')),
  ADD COLUMN referred_to TEXT CHECK (referred_to IS NULL OR length(referred_to) <= 100);

CREATE OR REPLACE FUNCTION public.notify_emergency_staff()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  category_label TEXT;
BEGIN
  category_label := CASE NEW.details->>'category'
    WHEN 'medical_aid' THEN 'medical aid'
    WHEN 'humanitarian_aid' THEN 'humanitarian aid'
    WHEN 'sea_emergency' THEN 'sea emergency'
    WHEN 'crime' THEN 'crime'
    WHEN 'medical' THEN 'medical emergency'
    WHEN 'fire' THEN 'fire'
    WHEN 'accident' THEN 'aksidente'
    WHEN 'safety' THEN 'banta sa kaligtasan'
    ELSE 'emergency'
  END;

  INSERT INTO public.app_notifications (user_id, kind, title, body, link)
  SELECT
    staff.id,
    'emergency_alert',
    '🚨 BAGONG EMERGENCY ALERT',
    'May bagong ' || category_label || ' report. Buksan ang pila ng emergency sa AUREA.',
    '/osca-emergency'
  FROM public.users AS staff
  WHERE lower(trim(staff.role)) IN ('osca admin', 'med admin', 'health center');

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.notify_emergency_staff() FROM PUBLIC;

DROP TRIGGER IF EXISTS emergency_reports_notify_staff ON public.emergency_reports;

CREATE TRIGGER emergency_reports_notify_staff
  AFTER INSERT ON public.emergency_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_emergency_staff();

NOTIFY pgrst, 'reload schema';
COMMIT;
