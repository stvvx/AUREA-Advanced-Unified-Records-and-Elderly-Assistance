-- Store medical staff designation and preserve the legacy health-center name.
-- Account authentication remains in the existing public.users/custom-session flow.
BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS medical_designation TEXT,
  ADD COLUMN IF NOT EXISTS health_center TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_medical_designation_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_medical_designation_check
      CHECK (
        medical_designation IS NULL
        OR medical_designation IN ('Doctor', 'Nurse', 'Encoder')
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_health_center_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_health_center_check
      CHECK (
        health_center IS NULL
        OR char_length(trim(health_center)) > 0
      );
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;
