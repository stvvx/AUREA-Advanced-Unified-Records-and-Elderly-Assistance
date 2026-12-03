ALTER TABLE public.users
  ADD COLUMN place_of_birth TEXT;

ALTER TABLE public.philhealth_applications
  RENAME COLUMN mobile_same_as_home TO mobile_same_as_profile;
