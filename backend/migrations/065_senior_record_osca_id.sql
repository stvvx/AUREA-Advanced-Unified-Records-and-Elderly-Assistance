-- Add an OSCA ID to unlinked/manual senior records and keep linked IDs in sync.
BEGIN;

ALTER TABLE public.senior_citizen_records
  ADD COLUMN IF NOT EXISTS osca_id_number TEXT;

UPDATE public.senior_citizen_records AS record
SET osca_id_number = senior.osca_id_number
FROM public.seniors AS senior
WHERE record.user_id = senior.user_id
  AND nullif(trim(record.osca_id_number), '') IS NULL
  AND nullif(trim(senior.osca_id_number), '') IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS senior_citizen_records_osca_id_number_unique
  ON public.senior_citizen_records (lower(trim(osca_id_number)))
  WHERE nullif(trim(osca_id_number), '') IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
