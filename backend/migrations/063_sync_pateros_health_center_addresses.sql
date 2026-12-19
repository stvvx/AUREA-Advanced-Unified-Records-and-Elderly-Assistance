-- Keep facility addresses aligned with the Pateros health-center directory.
BEGIN;

UPDATE public.health_centers AS centers
SET address = locations.address
FROM (VALUES
  ('Mayor Juan R. Sanchez Health Center', 'P. Rosales St., Sta. Ana, Pateros'),
  ('Masikap Health Center', 'Masikap Complex, Sta. Ana, Pateros'),
  ('Quintin de Borja Health Center', 'G. de Borja St., Aguho, Pateros'),
  ('Mayor Moises R. Flores Health Center', 'P. Herrera St., San Pedro, Pateros'),
  ('Mayor Delfin C. Salonga Health Center', 'Emerald Ave., Emerald Subdivision, Sto. Rosario, Kanluran, Pateros')
) AS locations(name, address)
WHERE lower(trim(centers.name)) = lower(trim(locations.name));

NOTIFY pgrst, 'reload schema';
COMMIT;
