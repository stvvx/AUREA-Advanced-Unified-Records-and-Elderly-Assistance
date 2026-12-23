CREATE TABLE IF NOT EXISTS public.medicine_assistance_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  benefit_id TEXT NOT NULL DEFAULT 'medicine',
  benefit TEXT NOT NULL DEFAULT 'Medicine Assistance',
  applicant_name TEXT NOT NULL,
  contact_number TEXT NOT NULL,
  amount NUMERIC(12, 2),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Fulfilled')),
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT medicine_assistance_requests_amount_nonnegative CHECK (amount IS NULL OR amount >= 0),
  CONSTRAINT medicine_assistance_requests_request_key_length CHECK (char_length(request_key) BETWEEN 12 AND 80)
);

CREATE UNIQUE INDEX IF NOT EXISTS medicine_assistance_requests_user_request_key
  ON public.medicine_assistance_requests (user_id, request_key);
CREATE INDEX IF NOT EXISTS medicine_assistance_requests_status_created
  ON public.medicine_assistance_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS medicine_assistance_requests_user_created
  ON public.medicine_assistance_requests (user_id, created_at DESC);

ALTER TABLE public.medicine_assistance_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.medicine_assistance_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.medicine_assistance_requests TO service_role;
