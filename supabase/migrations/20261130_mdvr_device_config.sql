-- ==============================================================================
-- MDVR Hardware Configuration & 1080P Evidence Clip Request Queue
-- Supports HasH 4-channel 1080P AHD MDVR (CMSV6 / JT808 / JT1078) integration
-- and the /transport-manager/buses/[busId] command center.
-- ==============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.mdvr_device_config (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id              BIGINT NOT NULL UNIQUE REFERENCES public.buses(id) ON DELETE CASCADE,
  device_id_no        TEXT NOT NULL UNIQUE,
  plate_no            TEXT,
  server1_host        TEXT,
  server2_host        TEXT,
  cmsv6_base_url      TEXT,
  stream_live_url     TEXT,
  channels            JSONB NOT NULL DEFAULT '{"CH1":"VIDEO_LOSS","CH2":"ACTIVE","CH3":"VIDEO_LOSS","CH4":"VIDEO_LOSS"}'::jsonb,
  snapshot_interval_s INTEGER NOT NULL DEFAULT 300 CHECK (snapshot_interval_s BETWEEN 30 AND 3600),
  voltage_v           DOUBLE PRECISION,
  sd_used_gb          DOUBLE PRECISION,
  sd_total_gb         DOUBLE PRECISION,
  gps_satellites      INTEGER,
  signal_dbm          INTEGER,
  last_heartbeat      TIMESTAMPTZ,
  firmware_app        TEXT,
  firmware_mcu        TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mdvr_device_config_bus ON public.mdvr_device_config (bus_id);

ALTER TABLE public.mdvr_device_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mdvr_device_config FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.mdvr_video_clips (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id          BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  trip_id         TEXT REFERENCES public.trips(id) ON DELETE SET NULL,
  channel         TEXT NOT NULL DEFAULT 'CH2' CHECK (channel IN ('CH1', 'CH2', 'CH3', 'CH4')),
  resolution      TEXT NOT NULL DEFAULT '1080P' CHECK (resolution IN ('720P', '1080P')),
  started_at      TIMESTAMPTZ NOT NULL,
  ended_at        TIMESTAMPTZ NOT NULL,
  status          TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'DOWNLOADING', 'READY', 'FAILED')),
  blob_url        TEXT,
  file_size_bytes BIGINT,
  incident_id     UUID REFERENCES public.bus_security_incidents(id) ON DELETE SET NULL,
  requested_by    TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  notes           TEXT,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ended_at > started_at)
);

CREATE INDEX IF NOT EXISTS idx_mdvr_video_clips_bus_created ON public.mdvr_video_clips (bus_id, created_at DESC);

ALTER TABLE public.mdvr_video_clips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mdvr_video_clips FROM anon, authenticated;

COMMIT;

