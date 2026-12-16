-- Task 10 (fleet plan): road times between places (stops, campus, depots) for outgoing combined runs, from Google
-- and kept (Google charges per pair). Re-run safe. Keys: "stop:<id>", "campus:<id>", "depot:<id>".
BEGIN;
CREATE TABLE IF NOT EXISTS public.place_road_times (
  from_key TEXT NOT NULL,
  to_key TEXT NOT NULL,
  distance_m INTEGER NOT NULL CHECK (distance_m >= 0),
  duration_min NUMERIC(8, 2) NOT NULL CHECK (duration_min >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (from_key, to_key)
);
ALTER TABLE public.place_road_times ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_road_times FROM anon, authenticated;
COMMIT;
