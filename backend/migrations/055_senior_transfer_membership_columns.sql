BEGIN;

ALTER TABLE public.seniors
  ADD COLUMN IF NOT EXISTS transfer_membership BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS transfer_destination TEXT;

-- Preserve completed transfers that predate these columns.
WITH latest_released_transfer AS (
  SELECT DISTINCT ON (user_id)
    user_id,
    applicant ->> 'destination' AS destination
  FROM public.osca_transfer_applications
  WHERE status = 'Released'
  ORDER BY user_id, created_at DESC, id DESC
)
UPDATE public.seniors AS senior
SET transfer_membership = TRUE,
    transfer_destination = transfer.destination
FROM latest_released_transfer AS transfer
WHERE senior.user_id = transfer.user_id;

-- Keep the senior's membership summary in sync when OSCA completes the transfer.
CREATE OR REPLACE FUNCTION public.aurea_sync_released_transfer_membership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'Released'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    UPDATE public.seniors
    SET transfer_membership = TRUE,
        transfer_destination = NULLIF(trim(NEW.applicant ->> 'destination'), ''),
        updated_at = now()
    WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS aurea_sync_released_transfer_membership
  ON public.osca_transfer_applications;
CREATE TRIGGER aurea_sync_released_transfer_membership
AFTER INSERT OR UPDATE OF status ON public.osca_transfer_applications
FOR EACH ROW
EXECUTE FUNCTION public.aurea_sync_released_transfer_membership();

COMMIT;
