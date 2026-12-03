BEGIN;

CREATE TABLE IF NOT EXISTS public.blockchain_service_anchors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_name TEXT NOT NULL,
  application_id TEXT NOT NULL,
  record_digest TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  transaction_hash TEXT,
  block_number BIGINT,
  status TEXT NOT NULL DEFAULT 'submitting'
    CHECK (status IN ('submitting', 'submitted', 'confirmed', 'failed')),
  error_message TEXT,
  created_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (service_name, application_id)
);

CREATE INDEX IF NOT EXISTS blockchain_service_anchors_status_idx
  ON public.blockchain_service_anchors (status, created_at DESC);

ALTER TABLE public.blockchain_service_anchors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.blockchain_service_anchors FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.blockchain_service_anchors TO service_role;

COMMIT;
