BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS address_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS address_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS address_specification TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_address_pin_coordinates_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_address_pin_coordinates_check CHECK (
        (address_latitude IS NULL AND address_longitude IS NULL)
        OR (
          address_latitude IS NOT NULL
          AND address_longitude IS NOT NULL
          AND address_latitude BETWEEN -90 AND 90
          AND address_longitude BETWEEN -180 AND 180
        )
      );
  END IF;
END $$;

COMMIT;
