-- Task 3 (fleet plan): when each bus arrived at and left a campus area or rest depot (src/lib/fleet/zones.ts,
-- written from every GPS reading by src/lib/fleet/zone-tracker.ts). Re-run safe. Apply after 20270102.
BEGIN;
CREATE TABLE IF NOT EXISTS public.bus_zone_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  area_kind TEXT NOT NULL CHECK (area_kind IN ('CAMPUS_GATE', 'CAMPUS_PARKING', 'REST_DEPOT', 'STOP')),
  area_id TEXT NOT NULL,
  campus_id TEXT,
  trip_id TEXT,
  entered_at TIMESTAMPTZ NOT NULL,
  left_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bus_zone_events_bus ON public.bus_zone_events (bus_id, entered_at DESC);
CREATE INDEX IF NOT EXISTS idx_bus_zone_events_area_open ON public.bus_zone_events (area_kind, area_id) WHERE left_at IS NULL;
-- One open visit per bus and area.
CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_zone_events_open ON public.bus_zone_events (bus_id, area_kind, area_id) WHERE left_at IS NULL;
ALTER TABLE public.bus_zone_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bus_zone_events FROM anon, authenticated;
COMMIT;
