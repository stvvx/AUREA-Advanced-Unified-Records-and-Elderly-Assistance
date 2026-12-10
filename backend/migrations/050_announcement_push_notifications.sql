BEGIN;

ALTER TABLE public.announcements
  ADD COLUMN IF NOT EXISTS push_notification_claimed_at TIMESTAMPTZ;

WITH duplicate_tokens AS (
  SELECT
    user_id,
    ROW_NUMBER() OVER (
      PARTITION BY push_token
      ORDER BY updated_at DESC NULLS LAST, user_id
    ) AS token_rank
  FROM public.notification_preferences
  WHERE push_token IS NOT NULL
)
UPDATE public.notification_preferences AS preferences
SET push_token = NULL,
    updated_at = now()
FROM duplicate_tokens
WHERE preferences.user_id = duplicate_tokens.user_id
  AND duplicate_tokens.token_rank > 1;

CREATE UNIQUE INDEX IF NOT EXISTS notification_preferences_push_token_unique
  ON public.notification_preferences (push_token)
  WHERE push_token IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
