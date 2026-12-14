BEGIN;

ALTER TABLE public.app_notifications
  ADD COLUMN IF NOT EXISTS source_table TEXT,
  ADD COLUMN IF NOT EXISTS source_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS app_notifications_legacy_source_unique
  ON public.app_notifications (user_id, source_table, source_id)
  WHERE source_table IS NOT NULL AND source_id IS NOT NULL;

-- These source records are the retained history available for legacy notices.
-- A past email/SMS was not separately archived, so use each record's original
-- created_at and current status as its historical in-app summary.
DO $$
DECLARE
  activity RECORD;
BEGIN
  FOR activity IN
    SELECT * FROM (VALUES
      ('octogenarian_benefit_applications', 'birthday benefit application'),
      ('birthday_benefit_applications', 'birthday benefit application'),
      ('physical_id_applications', 'physical ID application'),
      ('philhealth_applications', 'PhilHealth application'),
      ('social_pension_applications', 'social pension application'),
      ('purchase_booklet_applications', 'purchase booklet application'),
      ('osca_transfer_applications', 'OSCA transfer application'),
      ('financial_assistance_applications', 'financial assistance application'),
      ('checkup_appointments', 'checkup appointment'),
      ('emergency_reports', 'emergency report'),
      ('movie_reservations', 'movie reservation'),
      ('service_feedback', 'service feedback'),
      ('issue_reports', 'issue report'),
      ('community_posts', 'community post'),
      ('community_comments', 'community comment')
    ) AS sources(table_name, label)
  LOOP
    IF to_regclass('public.' || activity.table_name) IS NULL THEN
      CONTINUE;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = activity.table_name
        AND column_name IN ('id', 'user_id', 'created_at')
      GROUP BY table_name
      HAVING count(*) = 3
    ) THEN
      CONTINUE;
    END IF;

    EXECUTE format($query$
      INSERT INTO public.app_notifications
        (user_id, kind, title, body, link, created_at, source_table, source_id)
      SELECT
        source.user_id,
        %L,
        %L,
        'Past AUREA record. Current status: ' || COALESCE(
          NULLIF(to_jsonb(source)->>'benefit_status', ''),
          NULLIF(to_jsonb(source)->>'validation_status', ''),
          NULLIF(to_jsonb(source)->>'status', ''),
          'Recorded'
        ) || '. Reference: ' || source.id::text,
        %L,
        COALESCE(NULLIF(to_jsonb(source)->>'created_at', '')::timestamptz, now()),
        %L,
        source.id::text
      FROM public.%I AS source
      WHERE source.user_id IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.app_notifications AS existing
          WHERE existing.user_id = source.user_id
            AND existing.kind = %L
            AND position('Reference: ' || source.id::text || chr(10) IN existing.body) > 0
        )
      ON CONFLICT (user_id, source_table, source_id)
        WHERE source_table IS NOT NULL AND source_id IS NOT NULL
      DO NOTHING
    $query$,
      activity.table_name,
      'Past ' || activity.label,
      CASE WHEN activity.table_name LIKE 'community_%' THEN '/forum' ELSE '/service-history' END,
      activity.table_name,
      activity.table_name,
      activity.table_name
    );
  END LOOP;

  IF to_regclass('public.community_post_likes') IS NOT NULL THEN
    INSERT INTO public.app_notifications
      (user_id, kind, title, body, link, created_at, source_table, source_id)
    SELECT
      likes.user_id,
      'community_post_likes',
      'Past community reaction',
      'Past AUREA record. Your reaction was recorded. Post reference: ' || likes.post_id::text,
      '/forum',
      likes.created_at,
      'community_post_likes',
      likes.post_id::text || ':' || likes.user_id::text
    FROM public.community_post_likes AS likes
    WHERE NOT EXISTS (
      SELECT 1 FROM public.app_notifications AS existing
      WHERE existing.user_id = likes.user_id
        AND existing.kind = 'community_post_likes'
        AND existing.body = 'Past AUREA record. Your reaction was recorded. Post reference: ' || likes.post_id::text
    )
    ON CONFLICT (user_id, source_table, source_id)
      WHERE source_table IS NOT NULL AND source_id IS NOT NULL
    DO NOTHING;
  END IF;

  IF to_regclass('public.announcements') IS NOT NULL
     AND to_regclass('public.users') IS NOT NULL THEN
    INSERT INTO public.app_notifications
      (user_id, kind, title, body, link, created_at, source_table, source_id)
    SELECT
      account.id,
      'announcement',
      announcement.title,
      announcement.body,
      '/announcement/' || announcement.id::text,
      announcement.created_at,
      'announcements',
      announcement.id::text || ':' || account.id::text
    FROM public.announcements AS announcement
    CROSS JOIN public.users AS account
    WHERE announcement.published IS TRUE
      AND NOT EXISTS (
        SELECT 1 FROM public.app_notifications AS existing
        WHERE existing.user_id = account.id
          AND existing.kind = 'announcement'
          AND existing.link = '/announcement/' || announcement.id::text
      )
    ON CONFLICT (user_id, source_table, source_id)
      WHERE source_table IS NOT NULL AND source_id IS NOT NULL
    DO NOTHING;
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
