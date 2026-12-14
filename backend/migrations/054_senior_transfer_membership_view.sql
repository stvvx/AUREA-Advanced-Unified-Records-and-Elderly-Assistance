-- Read-only summary of the latest completed OSCA membership transfer for each senior.
-- A transfer counts as completed when OSCA marks its application Released.
CREATE OR REPLACE VIEW public.senior_transfer_membership
WITH (security_invoker = true)
AS
SELECT DISTINCT ON (user_id)
  user_id,
  true AS transfer_membership,
  applicant ->> 'destination' AS transfer_destination,
  created_at AS transferred_at
FROM public.osca_transfer_applications
WHERE status = 'Released'
ORDER BY user_id, created_at DESC, id DESC;

REVOKE ALL ON public.senior_transfer_membership FROM anon, authenticated;
GRANT SELECT ON public.senior_transfer_membership TO service_role;
