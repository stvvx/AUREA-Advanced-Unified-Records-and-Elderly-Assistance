-- Keep one independently revocable bearer session per signed-in device.
BEGIN;

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  token_expires_at TIMESTAMPTZ NOT NULL,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS user_sessions_user_id_idx
  ON public.user_sessions(user_id);
CREATE INDEX IF NOT EXISTS user_sessions_expiry_idx
  ON public.user_sessions(token_expires_at);

-- Preserve sessions created by the previous single-session implementation.
INSERT INTO public.user_sessions (user_id, token, token_expires_at, ip_address)
SELECT id, token, token_expires_at, ip_address
FROM public.users
WHERE token IS NOT NULL
  AND token_expires_at IS NOT NULL
  AND token_expires_at > NOW()
ON CONFLICT (token) DO NOTHING;

REVOKE ALL ON public.user_sessions FROM anon, authenticated;
COMMIT;
