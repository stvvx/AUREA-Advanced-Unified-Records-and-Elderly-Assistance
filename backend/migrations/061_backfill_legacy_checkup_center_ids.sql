BEGIN;

-- Convert legacy check-up center keys to the current health-center UUIDs so
-- historical appointments remain visible under center-scoped staff access.
UPDATE public.checkup_appointments AS appointments
SET center_id = centers.id::text
FROM (VALUES
  ('sanchez', 'Mayor Juan R. Sanchez Health Center'),
  ('masikap', 'Masikap Health Center'),
  ('de-borja', 'Quintin de Borja Health Center'),
  ('flores', 'Mayor Moises R. Flores Health Center'),
  ('salonga', 'Mayor Delfin C. Salonga Health Center')
) AS legacy(center_key, center_name)
JOIN public.health_centers AS centers
  ON lower(trim(centers.name)) = lower(trim(legacy.center_name))
WHERE appointments.center_id = legacy.center_key;

-- Repair older staff assignments that still store only a legacy center name.
UPDATE public.users AS users
SET health_center_id = centers.id,
    health_center = centers.name
FROM (VALUES
  ('aguho health center', 'Quintin de Borja Health Center'),
  ('san pedro health center', 'Mayor Moises R. Flores Health Center'),
  ('santa ana health center', 'Mayor Juan R. Sanchez Health Center'),
  ('sanchez', 'Mayor Juan R. Sanchez Health Center'),
  ('masikap', 'Masikap Health Center'),
  ('de-borja', 'Quintin de Borja Health Center'),
  ('flores', 'Mayor Moises R. Flores Health Center'),
  ('salonga', 'Mayor Delfin C. Salonga Health Center')
) AS legacy(old_name, center_name)
JOIN public.health_centers AS centers
  ON lower(trim(centers.name)) = lower(trim(legacy.center_name))
WHERE users.health_center_id IS NULL
  AND lower(trim(users.health_center)) = legacy.old_name
  AND lower(trim(users.role)) IN ('med admin', 'health center');

CREATE INDEX IF NOT EXISTS checkup_appointments_center_created_idx
  ON public.checkup_appointments (center_id, created_at DESC);

NOTIFY pgrst, 'reload schema';
COMMIT;
