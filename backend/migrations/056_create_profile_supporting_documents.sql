CREATE TABLE IF NOT EXISTS public.profile_supporting_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (document_type IN (
    'Other Valid IDs',
    'Marriage Certificate',
    'CENOMAR',
    'Barangay Certificate / Residency',
    'Medical Record'
  )),
  storage_path TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS profile_supporting_documents_user_idx
  ON public.profile_supporting_documents (user_id, created_at DESC);

ALTER TABLE public.profile_supporting_documents ENABLE ROW LEVEL SECURITY;
-- Documents are read and written through the authenticated backend service role.
