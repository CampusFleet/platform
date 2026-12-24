-- Fuel from Lagaam (src/lib/fuel/*, docs/CODEMAP.md "Fuel"). Fuel sensors are wired to the Lagaam MDVR recorders;
-- the 1-minute poll (/api/cron/mdvr-poll → pollMdvr) reads fuel, odometer and ignition from CMSV6 getDeviceStatus
-- and the recorder's fuel alarms (46 add, 47 reduce). Transport admins own fuel for their campus; super admins read.
--   buses.fuel_type / tank_capacity_l / expected_kmpl : per-bus fuel settings (all optional).
--   bus_fuel_readings : level / odometer / ignition, written only on change or every 15 min. Kept 400 days.
--   fuel_events       : REFUEL / DROP found from the level or the recorder's alarm; bill + receipt + review.
--   fuel_prices       : price per litre per campus and fuel type from a date (history kept).
--   bus_fuel_days     : nightly per-bus IST-day totals (km, litres, km/L, cost, anomaly) from /api/cron/fuel-daily.
-- Service role only (RLS on, no policies), like the other server tables. Re-run safe.
BEGIN;

ALTER TABLE public.buses ADD COLUMN IF NOT EXISTS fuel_type TEXT NULL;
ALTER TABLE public.buses ADD COLUMN IF NOT EXISTS tank_capacity_l NUMERIC NULL;
ALTER TABLE public.buses ADD COLUMN IF NOT EXISTS expected_kmpl NUMERIC NULL;
ALTER TABLE public.buses DROP CONSTRAINT IF EXISTS buses_fuel_type_check;
ALTER TABLE public.buses ADD CONSTRAINT buses_fuel_type_check CHECK (fuel_type IS NULL OR fuel_type IN ('DIESEL', 'PETROL', 'CNG', 'EV'));
ALTER TABLE public.buses DROP CONSTRAINT IF EXISTS buses_tank_capacity_l_check;
ALTER TABLE public.buses ADD CONSTRAINT buses_tank_capacity_l_check CHECK (tank_capacity_l IS NULL OR tank_capacity_l > 0);
ALTER TABLE public.buses DROP CONSTRAINT IF EXISTS buses_expected_kmpl_check;
ALTER TABLE public.buses ADD CONSTRAINT buses_expected_kmpl_check CHECK (expected_kmpl IS NULL OR expected_kmpl > 0);

CREATE TABLE IF NOT EXISTS public.bus_fuel_readings (
  id BIGSERIAL PRIMARY KEY,
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL,
  fuel_l NUMERIC NULL,
  odometer_km NUMERIC NULL,
  engine_on BOOLEAN NULL
);
CREATE INDEX IF NOT EXISTS idx_bus_fuel_readings_bus_at ON public.bus_fuel_readings (bus_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_bus_fuel_readings_at ON public.bus_fuel_readings (at);

CREATE TABLE IF NOT EXISTS public.fuel_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('REFUEL', 'DROP')),
  litres NUMERIC NULL CHECK (litres IS NULL OR litres >= 0),
  fuel_before NUMERIC NULL,
  fuel_after NUMERIC NULL,
  latitude DOUBLE PRECISION NULL,
  longitude DOUBLE PRECISION NULL,
  source TEXT NOT NULL CHECK (source IN ('ALARM', 'LEVEL')),
  bill_paise BIGINT NULL CHECK (bill_paise IS NULL OR bill_paise > 0),
  bill_receipt_url TEXT NULL, -- private Blob pathname (EVIDENCE store), never a public URL
  note TEXT NULL,
  reviewed_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (bus_id, kind, at)
);
CREATE INDEX IF NOT EXISTS idx_fuel_events_at ON public.fuel_events (at DESC);
CREATE INDEX IF NOT EXISTS idx_fuel_events_bus_at ON public.fuel_events (bus_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_fuel_events_unreviewed ON public.fuel_events (at DESC) WHERE reviewed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.fuel_prices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id TEXT NOT NULL REFERENCES public.campuses(id) ON DELETE CASCADE,
  fuel_type TEXT NOT NULL CHECK (fuel_type IN ('DIESEL', 'PETROL', 'CNG', 'EV')),
  price_paise_per_l INTEGER NOT NULL CHECK (price_paise_per_l > 0),
  effective_from DATE NOT NULL,
  set_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (campus_id, fuel_type, effective_from)
);

CREATE TABLE IF NOT EXISTS public.bus_fuel_days (
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  day DATE NOT NULL,
  km NUMERIC NULL,
  km_source TEXT NULL CHECK (km_source IS NULL OR km_source IN ('ODOMETER', 'PLANNED')),
  litres_used NUMERIC NULL,
  refuel_litres NUMERIC NOT NULL DEFAULT 0,
  drop_litres NUMERIC NOT NULL DEFAULT 0,
  kmpl NUMERIC NULL,
  cost_paise BIGINT NULL,
  anomaly BOOLEAN NOT NULL DEFAULT false,
  anomaly_reason TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bus_id, day)
);
CREATE INDEX IF NOT EXISTS idx_bus_fuel_days_day ON public.bus_fuel_days (day);

ALTER TABLE public.bus_fuel_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuel_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuel_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_fuel_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.bus_fuel_readings, public.fuel_events, public.fuel_prices, public.bus_fuel_days FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.bus_fuel_readings_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.bus_fuel_readings, public.fuel_events, public.fuel_prices, public.bus_fuel_days TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.bus_fuel_readings_id_seq TO service_role;

-- Nightly totals: one call writes all of a day's rows together (src/lib/fuel/daily-server.ts → .rpc).
CREATE OR REPLACE FUNCTION public.save_bus_fuel_days(p_rows JSONB)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_count INTEGER;
BEGIN
  INSERT INTO public.bus_fuel_days AS d (bus_id, day, km, km_source, litres_used, refuel_litres, drop_litres, kmpl, cost_paise, anomaly, anomaly_reason, updated_at)
  SELECT (r->>'bus_id')::BIGINT, (r->>'day')::DATE, NULLIF(r->>'km', '')::NUMERIC, NULLIF(r->>'km_source', ''),
         NULLIF(r->>'litres_used', '')::NUMERIC, COALESCE(NULLIF(r->>'refuel_litres', '')::NUMERIC, 0),
         COALESCE(NULLIF(r->>'drop_litres', '')::NUMERIC, 0), NULLIF(r->>'kmpl', '')::NUMERIC,
         NULLIF(r->>'cost_paise', '')::BIGINT, COALESCE((r->>'anomaly')::BOOLEAN, false), NULLIF(r->>'anomaly_reason', ''), now()
  FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) AS r
  ON CONFLICT (bus_id, day) DO UPDATE SET
    km = EXCLUDED.km, km_source = EXCLUDED.km_source, litres_used = EXCLUDED.litres_used,
    refuel_litres = EXCLUDED.refuel_litres, drop_litres = EXCLUDED.drop_litres, kmpl = EXCLUDED.kmpl,
    cost_paise = EXCLUDED.cost_paise, anomaly = EXCLUDED.anomaly, anomaly_reason = EXCLUDED.anomaly_reason, updated_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.save_bus_fuel_days(JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_bus_fuel_days(JSONB) TO service_role;

-- 00:30 IST every night (19:00 UTC) pg_cron calls /api/cron/fuel-daily through pg_net: yesterday's totals and the
-- 400-day purge of readings. Same Vault secrets as 20261201_mdvr_poll.sql / 20270109_fleet_cron.sql.
CREATE OR REPLACE FUNCTION public.trigger_fuel_daily()
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault AS $$
DECLARE v_url TEXT; v_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'campusfleet_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE NOTICE 'fuel daily skipped: vault secrets campusfleet_url / cron_secret are not set';
    RETURN NULL;
  END IF;
  RETURN net.http_get(
    url := rtrim(v_url, '/') || '/api/cron/fuel-daily',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 120000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.trigger_fuel_daily() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule('fuel-daily') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'fuel-daily');
SELECT cron.schedule('fuel-daily', '0 19 * * *', $cron$SELECT public.trigger_fuel_daily()$cron$);

COMMIT;
