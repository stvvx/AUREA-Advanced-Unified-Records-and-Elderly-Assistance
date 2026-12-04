BEGIN;

-- Keep every transaction for a service application as a separate anchor row.
ALTER TABLE public.blockchain_service_anchors
  DROP CONSTRAINT IF EXISTS blockchain_service_anchors_service_name_application_id_key;

ALTER TABLE public.blockchain_service_anchors
  ADD COLUMN IF NOT EXISTS record_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_original_approved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS benefit_amount_snapshot NUMERIC(12, 2);

CREATE UNIQUE INDEX IF NOT EXISTS blockchain_service_anchors_version_idx
  ON public.blockchain_service_anchors (service_name, application_id, record_version);

CREATE INDEX IF NOT EXISTS blockchain_service_anchors_application_history_idx
  ON public.blockchain_service_anchors (service_name, application_id, record_version DESC);

COMMIT;
