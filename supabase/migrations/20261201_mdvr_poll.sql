-- Lagaam CMSV6 polling (see docs/CODEMAP.md → "MDVR (Lagaam CMSV6)"). Needs 20261130_mdvr_device_config.sql.
--
-- Vercel Hobby crons run only once a day, so the database schedules the poll: pg_cron calls
-- /api/cron/mdvr-poll every minute through pg_net, with the app URL and CRON_SECRET from Vault.
--
-- BEFORE running this file, store the two values once in the SQL Editor (they are not in git):
--   select vault.create_secret('https://campusfleet.vercel.app', 'campusfleet_url');
--   select vault.create_secret('<same value as CRON_SECRET in Vercel>', 'cron_secret');

BEGIN;

ALTER TABLE public.mdvr_device_config
  ADD COLUMN IF NOT EXISTS online BOOLEAN,
  ADD COLUMN IF NOT EXISTS last_gps_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_speed_kmh DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS network TEXT,
  ADD COLUMN IF NOT EXISTS cmsv6_plate TEXT,
  -- Channel names in channel order, from Lagaam queryUserVehicle (cc/cn). Index 0 = CH1.
  ADD COLUMN IF NOT EXISTS channel_names TEXT[],
  -- Per-channel health reported by the recorder (getLoadDeviceInfo): [{"signal":bool,"recording":bool}], index 0 = CH1.
  ADD COLUMN IF NOT EXISTS channel_health JSONB,
  ADD COLUMN IF NOT EXISTS channel_health_at TIMESTAMPTZ;

-- Recorder alarms, one row per Lagaam alarm (guid) so an alarm is reported once.
CREATE TABLE IF NOT EXISTS public.mdvr_alarms (
  guid        TEXT PRIMARY KEY,
  bus_id      BIGINT REFERENCES public.buses(id) ON DELETE CASCADE,
  device_id   TEXT NOT NULL,
  alarm_type  INTEGER,
  description TEXT,
  alarm_at    TIMESTAMPTZ,
  latitude    DOUBLE PRECISION,
  longitude   DOUBLE PRECISION,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mdvr_alarms_bus_created ON public.mdvr_alarms (bus_id, created_at DESC);
ALTER TABLE public.mdvr_alarms ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mdvr_alarms FROM anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.trigger_mdvr_poll()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault
AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'campusfleet_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE NOTICE 'mdvr poll skipped: vault secrets campusfleet_url / cron_secret are not set';
    RETURN NULL;
  END IF;
  RETURN net.http_get(
    url := rtrim(v_url, '/') || '/api/cron/mdvr-poll',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.trigger_mdvr_poll() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule('mdvr-poll') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mdvr-poll');
SELECT cron.schedule('mdvr-poll', '* * * * *', $cron$SELECT public.trigger_mdvr_poll()$cron$);

COMMIT;
