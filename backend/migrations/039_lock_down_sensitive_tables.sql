-- The Flask API is the only client for these tables and accesses Supabase with
-- the server-side service_role key. Block all direct anon/authenticated access.
BEGIN;

DO $$
DECLARE
  table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'users',
    'audit_logs',
    'lolo_memories',
    'octogenarian_benefit_applications',
    'birthday_benefit_applications',
    'osca_chat_messages'
  ] LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', table_name);
      EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', table_name);
    END IF;
  END LOOP;
END $$;

COMMIT;
