CREATE TABLE IF NOT EXISTS public.community_post_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID REFERENCES public.community_posts(id) ON DELETE SET NULL,
  reporter_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  post_author_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  post_title TEXT NOT NULL,
  post_body TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'misinformation', 'other')),
  description TEXT CHECK (description IS NULL OR length(description) <= 1000),
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'reviewed', 'resolved', 'dismissed')),
  review_note TEXT CHECK (review_note IS NULL OR length(review_note) <= 1000),
  reviewed_by BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (post_id, reporter_id)
);

CREATE INDEX IF NOT EXISTS community_post_reports_status_created_idx
  ON public.community_post_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS community_post_reports_reporter_idx
  ON public.community_post_reports (reporter_id, created_at DESC);

ALTER TABLE public.community_post_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.community_post_reports FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.community_post_reports TO service_role;
