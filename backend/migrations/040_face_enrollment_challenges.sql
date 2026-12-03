-- Short-lived, single-use proof that a new account or password-authenticated
-- user is allowed to enroll a face before a normal session is issued.
BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS face_enrollment_token TEXT,
  ADD COLUMN IF NOT EXISTS face_enrollment_expires_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS users_face_enrollment_token_unique
  ON public.users(face_enrollment_token)
  WHERE face_enrollment_token IS NOT NULL;

REVOKE ALL ON TABLE public.users FROM anon, authenticated;

COMMIT;
