ALTER TABLE public.philhealth_application_dependents
  DROP CONSTRAINT philhealth_application_dependents_dependent_number_check,
  ADD CONSTRAINT philhealth_application_dependents_dependent_number_check
    CHECK (dependent_number BETWEEN 1 AND 50);
