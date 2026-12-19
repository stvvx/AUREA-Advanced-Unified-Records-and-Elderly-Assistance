-- Pateros operates five named health centers; this placeholder is not a facility.
-- Clear only assignments pointing to the placeholder before deleting it so the
-- users.health_center_id foreign key and user accounts remain intact.
BEGIN;

UPDATE public.users AS users
SET health_center_id = NULL,
    health_center = NULL
WHERE lower(trim(coalesce(users.role, ''))) IN ('med admin', 'health center')
  AND (
    lower(trim(coalesce(users.health_center, ''))) = 'pateros municipal health center'
    OR users.health_center_id IN (
      SELECT centers.id
      FROM public.health_centers AS centers
      WHERE lower(trim(centers.name)) = 'pateros municipal health center'
    )
  );

DELETE FROM public.health_centers
WHERE lower(trim(name)) = 'pateros municipal health center';

NOTIFY pgrst, 'reload schema';
COMMIT;
