-- Use the existing user and document ownership fields for health-center scoping.
-- The health_centers table is pre-existing and is intentionally not created here.
BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS health_center_id UUID;

-- Only unique, exact (case/whitespace-insensitive) name matches are migrated.
WITH uniquely_named_centers AS (
  SELECT lower(trim(name)) AS normalized_name, min(id::text)::uuid AS id
  FROM public.health_centers
  GROUP BY lower(trim(name))
  HAVING count(*) = 1
)
UPDATE public.users AS users
SET health_center_id = centers.id
FROM uniquely_named_centers AS centers
WHERE users.health_center_id IS NULL
  AND nullif(trim(users.health_center), '') IS NOT NULL
  AND lower(trim(users.health_center)) = centers.normalized_name;

-- Keep the existing center_id field; new appointments store the selected UUID as text.
ALTER TABLE public.checkup_appointments
  DROP CONSTRAINT IF EXISTS checkup_appointments_center_id_check;

ALTER TABLE public.checkup_appointments
  ADD CONSTRAINT checkup_appointments_center_id_check
  CHECK (
    center_id IN ('sanchez', 'masikap', 'de-borja', 'flores', 'salonga')
    OR center_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  );

-- Preserve emergency ownership through the existing user_id relationship.
UPDATE public.emergency_reports AS reports
SET details = coalesce(reports.details, '{}'::jsonb)
  || jsonb_build_object('healthCenterId', users.health_center_id::text)
FROM public.users AS users
WHERE reports.user_id = users.id
  AND users.health_center_id IS NOT NULL
  AND NOT (coalesce(reports.details, '{}'::jsonb) ? 'healthCenterId');

DO $$
DECLARE
  has_orphaned_assignment BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.users AS users
    WHERE users.health_center_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.health_centers AS centers
        WHERE centers.id = users.health_center_id
      )
  ) INTO has_orphaned_assignment;

  IF has_orphaned_assignment THEN
    RAISE EXCEPTION
      'Cannot add health-center foreign key: public.users has orphaned health_center_id values';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint AS constraints
    JOIN pg_attribute AS column_info
      ON column_info.attrelid = constraints.conrelid
     AND column_info.attnum = ANY(constraints.conkey)
    WHERE constraints.contype = 'f'
      AND constraints.conrelid = 'public.users'::regclass
      AND constraints.confrelid = 'public.health_centers'::regclass
      AND column_info.attname = 'health_center_id'
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_health_center_id_fkey
      FOREIGN KEY (health_center_id) REFERENCES public.health_centers(id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS users_health_center_id_idx
  ON public.users (health_center_id);
CREATE INDEX IF NOT EXISTS checkup_appointments_center_id_idx
  ON public.checkup_appointments (center_id, created_at DESC);
CREATE INDEX IF NOT EXISTS emergency_reports_center_key_idx
  ON public.emergency_reports ((details->>'healthCenterId'), created_at DESC)
  WHERE details ? 'healthCenterId';

NOTIFY pgrst, 'reload schema';
COMMIT;
