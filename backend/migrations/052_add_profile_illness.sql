BEGIN;

ALTER TABLE public.seniors
  ADD COLUMN IF NOT EXISTS illness TEXT;

NOTIFY pgrst, 'reload schema';

COMMIT;