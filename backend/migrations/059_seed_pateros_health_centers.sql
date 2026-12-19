-- Seed the five health centers listed in the Municipality of Pateros Citizen's Charter.
-- Rename the existing barangay-based labels where the facility identity is clear,
-- preserving their UUIDs and any existing staff assignments.
BEGIN;

UPDATE public.health_centers AS centers
SET name = 'Quintin de Borja Health Center',
    address = 'G. de Borja St., Aguho, Pateros'
WHERE lower(trim(centers.name)) = 'aguho health center'
  AND NOT EXISTS (
    SELECT 1 FROM public.health_centers AS existing
    WHERE lower(trim(existing.name)) = 'quintin de borja health center'
  );

UPDATE public.health_centers AS centers
SET name = 'Mayor Moises R. Flores Health Center',
    address = 'P. Herrera St., San Pedro, Pateros'
WHERE lower(trim(centers.name)) = 'san pedro health center'
  AND NOT EXISTS (
    SELECT 1 FROM public.health_centers AS existing
    WHERE lower(trim(existing.name)) = 'mayor moises r. flores health center'
  );

UPDATE public.health_centers AS centers
SET name = 'Mayor Juan R. Sanchez Health Center',
    address = 'P. Rosales St., Sta. Ana, Pateros'
WHERE lower(trim(centers.name)) = 'santa ana health center'
  AND NOT EXISTS (
    SELECT 1 FROM public.health_centers AS existing
    WHERE lower(trim(existing.name)) = 'mayor juan r. sanchez health center'
  );

INSERT INTO public.health_centers (id, name, address, is_active)
SELECT gen_random_uuid(), seed.name, seed.address, TRUE
FROM (VALUES
  ('Mayor Juan R. Sanchez Health Center', 'P. Rosales St., Sta. Ana, Pateros'),
  ('Masikap Health Center', 'Masikap Complex, Sta. Ana, Pateros'),
  ('Quintin de Borja Health Center', 'G. de Borja St., Aguho, Pateros'),
  ('Mayor Moises R. Flores Health Center', 'P. Herrera St., San Pedro, Pateros'),
  ('Mayor Delfin C. Salonga Health Center', 'Emerald Ave., Emerald Subdivision, Sto. Rosario, Pateros')
) AS seed(name, address)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.health_centers AS existing
  WHERE lower(trim(existing.name)) = lower(trim(seed.name))
);

NOTIFY pgrst, 'reload schema';
COMMIT;
