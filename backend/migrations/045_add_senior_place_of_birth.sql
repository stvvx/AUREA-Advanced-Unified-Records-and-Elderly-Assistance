BEGIN;

ALTER TABLE public.seniors
  ADD COLUMN IF NOT EXISTS place_of_birth TEXT;

-- Bring existing profile values into the senior registry.
UPDATE public.seniors AS s
SET place_of_birth = u.place_of_birth,
    updated_at = now()
FROM public.users AS u
WHERE u.id = s.user_id
  AND s.place_of_birth IS DISTINCT FROM u.place_of_birth;

-- Keep profile edits and new registrations synchronized with the senior registry.
CREATE OR REPLACE FUNCTION public.aurea_sync_senior_place_of_birth()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  UPDATE public.seniors
  SET place_of_birth = NEW.place_of_birth,
      updated_at = now()
  WHERE user_id = NEW.id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS z_aurea_users_place_of_birth_to_seniors ON public.users;
CREATE TRIGGER z_aurea_users_place_of_birth_to_seniors
AFTER INSERT OR UPDATE OF place_of_birth ON public.users
FOR EACH ROW EXECUTE FUNCTION public.aurea_sync_senior_place_of_birth();

REVOKE ALL ON FUNCTION public.aurea_sync_senior_place_of_birth() FROM PUBLIC;
NOTIFY pgrst, 'reload schema';

COMMIT;
