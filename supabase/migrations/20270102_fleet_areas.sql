-- Task 2 (fleet plan): places are areas, and both ends of a bus's day are data. Re-run safe.
-- Apply after 20261103 (rest_zones) and 20261225.
--
-- * Campus: the gate / terminal area (latitude, longitude, geofence_radius, optional GeoJSON polygon in
--   geofence) and the campus PARKING area where buses wait between shifts (parking_* columns, capacity =
--   parking_bays).
-- * Rest depot (rest_zones): an area too (geofence_radius, geofence); capacity = fleet_capacity.
-- * routes.rest_zone_id: the depot at the far end of the route (filled from the route's last stop).
-- * buses.home_rest_zone_id: where the bus sleeps (filled from its route's depot).
-- * depot_drive_times: empty-drive time and distance between a campus and a depot (Google road data, saved).
-- Minimum sizes (stop 100 m, depot 150 m, campus 200 m) are applied in code (src/lib/fleet/areas.ts), so no
-- saved value is changed here.
BEGIN;

ALTER TABLE public.campuses
  ADD COLUMN IF NOT EXISTS geofence JSONB,
  ADD COLUMN IF NOT EXISTS parking_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS parking_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS parking_radius_m INTEGER CHECK (parking_radius_m IS NULL OR parking_radius_m BETWEEN 30 AND 5000),
  ADD COLUMN IF NOT EXISTS parking_geofence JSONB;

ALTER TABLE public.rest_zones
  ADD COLUMN IF NOT EXISTS geofence_radius INTEGER CHECK (geofence_radius IS NULL OR geofence_radius BETWEEN 30 AND 5000),
  ADD COLUMN IF NOT EXISTS geofence JSONB;

ALTER TABLE public.routes ADD COLUMN IF NOT EXISTS rest_zone_id TEXT;
ALTER TABLE public.buses ADD COLUMN IF NOT EXISTS home_rest_zone_id TEXT;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_routes_rest_zone_id') THEN
    ALTER TABLE public.routes ADD CONSTRAINT fk_routes_rest_zone_id FOREIGN KEY (rest_zone_id) REFERENCES public.rest_zones(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_buses_home_rest_zone_id') THEN
    ALTER TABLE public.buses ADD CONSTRAINT fk_buses_home_rest_zone_id FOREIGN KEY (home_rest_zone_id) REFERENCES public.rest_zones(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_routes_rest_zone ON public.routes (rest_zone_id);
CREATE INDEX IF NOT EXISTS idx_buses_home_rest_zone ON public.buses (home_rest_zone_id);

-- The route's depot: its last stop is the depot (Transit Studio saves it as stop-<rest zone id>, or with the
-- depot's code), else the depot within 400 m of the last stop.
WITH last_stop AS (
  SELECT DISTINCT ON (rs.route_id) rs.route_id, s.id AS stop_id, s.code, s.latitude, s.longitude
    FROM route_stops rs JOIN stops s ON s.id = rs.stop_id
   ORDER BY rs.route_id, rs.stop_order DESC
), pick AS (
  SELECT ls.route_id,
         (SELECT rz.id FROM rest_zones rz
           WHERE rz.is_active IS NOT FALSE
             AND (ls.stop_id = 'stop-' || rz.id OR (ls.code IS NOT NULL AND upper(ls.code) = upper(rz.code))
                  OR (ls.latitude IS NOT NULL AND
                      6371000 * 2 * asin(sqrt(power(sin(radians(rz.latitude - ls.latitude) / 2), 2) +
                        cos(radians(ls.latitude)) * cos(radians(rz.latitude)) * power(sin(radians(rz.longitude - ls.longitude) / 2), 2))) <= 400))
           ORDER BY (ls.stop_id = 'stop-' || rz.id) DESC, rz.id LIMIT 1) AS rz_id
    FROM last_stop ls
)
UPDATE routes r SET rest_zone_id = p.rz_id FROM pick p
 WHERE r.id = p.route_id AND r.rest_zone_id IS NULL AND p.rz_id IS NOT NULL;

UPDATE buses b SET home_rest_zone_id = r.rest_zone_id FROM routes r
 WHERE b.current_route_id = r.id AND b.home_rest_zone_id IS NULL AND r.rest_zone_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.depot_drive_times (
  campus_id TEXT NOT NULL REFERENCES public.campuses(id) ON DELETE CASCADE,
  rest_zone_id TEXT NOT NULL REFERENCES public.rest_zones(id) ON DELETE CASCADE,
  distance_m INTEGER NOT NULL CHECK (distance_m >= 0),
  duration_min INTEGER NOT NULL CHECK (duration_min >= 0),
  source TEXT NOT NULL DEFAULT 'google',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (campus_id, rest_zone_id)
);
ALTER TABLE public.depot_drive_times ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.depot_drive_times FROM anon, authenticated;

COMMIT;
