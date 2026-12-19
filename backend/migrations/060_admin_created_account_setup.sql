BEGIN;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password_setup_required BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.account_setup_otps (
  user_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5)
);

ALTER TABLE public.account_setup_otps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_setup_otps FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_setup_otps TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
