-- Fuel bills, approved pumps and the monthly fuel budget (docs/FUEL_BILLS.md, src/lib/fuel/bills*.ts).
-- Apply after 20270130_fuel_lagaam.sql.
--   fuel_pumps  : approved pumps per campus (name + point + radius). Soft delete with active = false.
--   fuel_bills  : refuel bill photographed live at the pump by the driver (Staff app) or the transport admin
--                 (web / app). Server time is the record time. Location match, odometer, mileage, flags, review.
--   fuel_events.source adds 'BILL' (a refuel known only from a bill, when no sensor REFUEL is within ±45 min).
--   campuses.fuel_budget_paise_month : monthly fuel budget of a campus (null = not set).
-- Service role only (RLS on, no policies), like the other fuel tables. Re-run safe.
BEGIN;

ALTER TABLE public.campuses ADD COLUMN IF NOT EXISTS fuel_budget_paise_month BIGINT NULL;
ALTER TABLE public.campuses DROP CONSTRAINT IF EXISTS campuses_fuel_budget_check;
ALTER TABLE public.campuses ADD CONSTRAINT campuses_fuel_budget_check CHECK (fuel_budget_paise_month IS NULL OR fuel_budget_paise_month > 0);

ALTER TABLE public.fuel_events DROP CONSTRAINT IF EXISTS fuel_events_source_check;
ALTER TABLE public.fuel_events ADD CONSTRAINT fuel_events_source_check CHECK (source IN ('ALARM', 'LEVEL', 'BILL'));

CREATE TABLE IF NOT EXISTS public.fuel_pumps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id TEXT NOT NULL REFERENCES public.campuses(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  radius_m INTEGER NOT NULL DEFAULT 150 CHECK (radius_m BETWEEN 25 AND 2000),
  created_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  active BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_fuel_pumps_campus ON public.fuel_pumps (campus_id) WHERE active;

CREATE TABLE IF NOT EXISTS public.fuel_bills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  campus_id TEXT NULL REFERENCES public.campuses(id) ON DELETE SET NULL,
  event_id UUID NULL REFERENCES public.fuel_events(id) ON DELETE SET NULL,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(), -- server time
  client_captured_at TIMESTAMPTZ NULL,
  captured_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  captured_role TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('app', 'web')),
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy_m NUMERIC NULL,
  distance_to_bus_m NUMERIC NULL,
  near_bus BOOLEAN NULL,
  pump_id UUID NULL REFERENCES public.fuel_pumps(id) ON DELETE SET NULL,
  place_name TEXT NULL,
  litres NUMERIC NOT NULL CHECK (litres > 0),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  price_paise_per_l INTEGER NOT NULL CHECK (price_paise_per_l > 0),
  odometer_km NUMERIC NULL,
  odometer_source TEXT NULL CHECK (odometer_source IS NULL OR odometer_source IN ('RECORDER', 'TYPED')),
  km_since_last NUMERIC NULL,
  kmpl_since_last NUMERIC NULL,
  photo_path TEXT NOT NULL, -- private Blob pathname (EVIDENCE store), never a public URL
  photo_sha256 TEXT NOT NULL,
  flags TEXT[] NOT NULL DEFAULT '{}',
  note TEXT NULL,
  reviewed_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A photo hash is unique among first uses; a re-used photo is still saved, flagged DUPLICATE_PHOTO.
CREATE UNIQUE INDEX IF NOT EXISTS uq_fuel_bills_photo_sha256 ON public.fuel_bills (photo_sha256) WHERE NOT ('DUPLICATE_PHOTO' = ANY (flags));
CREATE INDEX IF NOT EXISTS idx_fuel_bills_photo_sha256 ON public.fuel_bills (photo_sha256);
CREATE INDEX IF NOT EXISTS idx_fuel_bills_bus_at ON public.fuel_bills (bus_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_fuel_bills_campus_at ON public.fuel_bills (campus_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_fuel_bills_flagged ON public.fuel_bills (captured_at DESC) WHERE cardinality(flags) > 0;
CREATE INDEX IF NOT EXISTS idx_fuel_bills_event ON public.fuel_bills (event_id) WHERE event_id IS NOT NULL;

-- One bill and its refuel event together (src/lib/fuel/bills-server.ts captureFuelBill → .rpc):
--   p_link_event  : sensor REFUEL to link (its bill_paise is filled when empty), or null;
--   p_new_event   : a REFUEL with source 'BILL' to insert when no sensor event is linked, or null.
-- A re-used photo hits uq_fuel_bills_photo_sha256 (unique_violation); the caller retries with DUPLICATE_PHOTO.
CREATE OR REPLACE FUNCTION public.save_fuel_bill(p_bill JSONB, p_link_event UUID, p_new_event JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_event UUID := p_link_event; v_bill UUID;
BEGIN
  IF v_event IS NOT NULL THEN
    UPDATE public.fuel_events SET bill_paise = COALESCE(bill_paise, (p_bill->>'amount_paise')::BIGINT) WHERE id = v_event;
  ELSIF p_new_event IS NOT NULL THEN
    INSERT INTO public.fuel_events (bus_id, at, kind, litres, latitude, longitude, source, bill_paise)
    VALUES ((p_new_event->>'bus_id')::BIGINT, (p_new_event->>'at')::TIMESTAMPTZ, 'REFUEL', (p_new_event->>'litres')::NUMERIC,
            NULLIF(p_new_event->>'latitude', '')::DOUBLE PRECISION, NULLIF(p_new_event->>'longitude', '')::DOUBLE PRECISION,
            'BILL', (p_new_event->>'bill_paise')::BIGINT)
    ON CONFLICT (bus_id, kind, at) DO UPDATE SET bill_paise = COALESCE(public.fuel_events.bill_paise, EXCLUDED.bill_paise)
    RETURNING id INTO v_event;
  END IF;
  INSERT INTO public.fuel_bills (id, bus_id, campus_id, event_id, captured_at, client_captured_at, captured_by, captured_role, source,
    latitude, longitude, accuracy_m, distance_to_bus_m, near_bus, pump_id, place_name, litres, amount_paise, price_paise_per_l,
    odometer_km, odometer_source, km_since_last, kmpl_since_last, photo_path, photo_sha256, flags, note)
  VALUES ((p_bill->>'id')::UUID, (p_bill->>'bus_id')::BIGINT, NULLIF(p_bill->>'campus_id', ''), v_event,
    (p_bill->>'captured_at')::TIMESTAMPTZ, NULLIF(p_bill->>'client_captured_at', '')::TIMESTAMPTZ, NULLIF(p_bill->>'captured_by', ''),
    p_bill->>'captured_role', p_bill->>'source', (p_bill->>'latitude')::DOUBLE PRECISION, (p_bill->>'longitude')::DOUBLE PRECISION,
    NULLIF(p_bill->>'accuracy_m', '')::NUMERIC, NULLIF(p_bill->>'distance_to_bus_m', '')::NUMERIC, NULLIF(p_bill->>'near_bus', '')::BOOLEAN,
    NULLIF(p_bill->>'pump_id', '')::UUID, NULLIF(p_bill->>'place_name', ''), (p_bill->>'litres')::NUMERIC, (p_bill->>'amount_paise')::BIGINT,
    (p_bill->>'price_paise_per_l')::INTEGER, NULLIF(p_bill->>'odometer_km', '')::NUMERIC, NULLIF(p_bill->>'odometer_source', ''),
    NULLIF(p_bill->>'km_since_last', '')::NUMERIC, NULLIF(p_bill->>'kmpl_since_last', '')::NUMERIC, p_bill->>'photo_path',
    p_bill->>'photo_sha256', COALESCE(ARRAY(SELECT jsonb_array_elements_text(p_bill->'flags')), '{}'), NULLIF(p_bill->>'note', ''))
  RETURNING id INTO v_bill;
  RETURN jsonb_build_object('bill_id', v_bill, 'event_id', v_event);
END;
$$;
REVOKE ALL ON FUNCTION public.save_fuel_bill(JSONB, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_fuel_bill(JSONB, UUID, JSONB) TO service_role;

ALTER TABLE public.fuel_pumps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fuel_bills ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fuel_pumps, public.fuel_bills FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fuel_pumps, public.fuel_bills TO service_role;

COMMIT;
