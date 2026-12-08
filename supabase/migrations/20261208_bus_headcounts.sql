-- Head counts from recorder cameras (one row per counting round while a trip is in progress).
-- Only numbers are stored, never the picture. Service role only (RLS on, no policies).
BEGIN;
CREATE TABLE IF NOT EXISTS public.bus_headcounts (
  id          BIGSERIAL PRIMARY KEY,
  bus_id      BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  trip_id     TEXT,
  people      INTEGER NOT NULL,
  boarded     INTEGER NOT NULL,
  tolerance   INTEGER NOT NULL,
  over        BOOLEAN NOT NULL,
  alerted     BOOLEAN NOT NULL DEFAULT false,
  channels    JSONB NOT NULL DEFAULT '{}'::jsonb,
  speed_kmh   DOUBLE PRECISION,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_bus_headcounts_bus_time ON public.bus_headcounts (bus_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bus_headcounts_trip ON public.bus_headcounts (trip_id, created_at DESC);
ALTER TABLE public.bus_headcounts ENABLE ROW LEVEL SECURITY;
-- Keep 30 days.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('bus-headcounts-retention', '15 3 * * *', $c$DELETE FROM public.bus_headcounts WHERE created_at < now() - interval '30 days'$c$);
  END IF;
END $$;
COMMIT;
