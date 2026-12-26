-- Bus door displays (ESP32 + ST7796 screen + DS3231 clock), set up by transport engineers
-- (docs/CODEMAP.md "Bus door displays", protocol in CampusFleet/campusfleet-bus-display docs/PROTOCOL.md).
--   One row per setup. key_version counts up per bus; the bus key is derived from BUS_DISPLAY_SECRET + bus + version
--   on the server and is never stored. At most one ACTIVE display per bus: activating a new one revokes the old one,
--   so a lost or replaced display stops working at once.
--   clock_*: the display clock's measured offset (engineer setup / check = anchor; student scans adjust it within a
--   bounded drift rate, src/lib/bus-display/clock.ts).
-- Service role only (RLS on, no policies), like the other server tables. Re-run safe.
BEGIN;

CREATE TABLE IF NOT EXISTS public.bus_displays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'REVOKED')),
  key_version INTEGER NOT NULL CHECK (key_version > 0),
  device_mac TEXT NOT NULL CHECK (device_mac ~ '^([0-9A-F]{2}:){5}[0-9A-F]{2}$'),
  device_public_key TEXT NOT NULL CHECK (device_public_key ~ '^[A-Za-z0-9_-]{43}$'),
  chip TEXT NOT NULL,
  firmware_version TEXT NOT NULL,
  clock_offset_ms INTEGER NOT NULL DEFAULT 0,
  clock_anchor_offset_ms INTEGER NOT NULL DEFAULT 0,
  clock_anchor_at TIMESTAMPTZ NULL,
  created_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  activated_at TIMESTAMPTZ NULL,
  last_checked_at TIMESTAMPTZ NULL,
  last_scan_at TIMESTAMPTZ NULL,
  revoked_at TIMESTAMPTZ NULL,
  revoked_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  revoke_reason TEXT NULL CHECK (revoke_reason IS NULL OR revoke_reason IN ('REPLACED', 'REMOVED', 'EXPIRED')),
  UNIQUE (bus_id, key_version),
  CHECK ((status = 'REVOKED') = (revoked_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_displays_one_active_per_bus ON public.bus_displays (bus_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_bus_displays_bus_created ON public.bus_displays (bus_id, created_at DESC);

ALTER TABLE public.bus_displays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bus_displays FROM anon, authenticated;

-- Start a setup: next key version for the bus. Unfinished setups of the same bus can no longer be finished.
CREATE OR REPLACE FUNCTION public.begin_bus_display_setup(
  p_bus_id BIGINT,
  p_device_mac TEXT,
  p_device_public_key TEXT,
  p_chip TEXT,
  p_firmware_version TEXT,
  p_actor TEXT
) RETURNS TABLE (display_id UUID, key_version INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_version INTEGER;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('bus_display:' || p_bus_id::TEXT, 0));
  UPDATE public.bus_displays d
     SET status = 'REVOKED', revoked_at = now(), revoked_by = p_actor, revoke_reason = 'EXPIRED'
   WHERE d.bus_id = p_bus_id AND d.status = 'PENDING';
  SELECT COALESCE(MAX(d.key_version), 0) + 1 INTO v_version FROM public.bus_displays d WHERE d.bus_id = p_bus_id;
  RETURN QUERY
    INSERT INTO public.bus_displays (bus_id, key_version, device_mac, device_public_key, chip, firmware_version, created_by)
    VALUES (p_bus_id, v_version, p_device_mac, p_device_public_key, p_chip, p_firmware_version, p_actor)
    RETURNING bus_displays.id, bus_displays.key_version;
END;
$$;

-- Finish a setup (the board proved it holds the key): PENDING → ACTIVE; the bus's previous display is revoked.
-- Returns no row when the setup is not pending any more or is older than 15 minutes.
CREATE OR REPLACE FUNCTION public.activate_bus_display(p_display_id UUID, p_actor TEXT)
RETURNS TABLE (display_id UUID, bus_id BIGINT, key_version INTEGER, replaced_display_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bus BIGINT;
  v_version INTEGER;
  v_replaced UUID;
BEGIN
  SELECT d.bus_id INTO v_bus FROM public.bus_displays d WHERE d.id = p_display_id;
  IF v_bus IS NULL THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bus_display:' || v_bus::TEXT, 0));
  SELECT d.key_version INTO v_version
    FROM public.bus_displays d
   WHERE d.id = p_display_id AND d.status = 'PENDING' AND d.created_at > now() - INTERVAL '15 minutes'
     FOR UPDATE;
  IF v_version IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.bus_displays d
     SET status = 'REVOKED', revoked_at = now(), revoked_by = p_actor, revoke_reason = 'REPLACED'
   WHERE d.bus_id = v_bus AND d.status = 'ACTIVE'
  RETURNING d.id INTO v_replaced;
  UPDATE public.bus_displays d
     SET status = 'ACTIVE', activated_at = now(), clock_offset_ms = 0, clock_anchor_offset_ms = 0, clock_anchor_at = now()
   WHERE d.id = p_display_id;
  RETURN QUERY SELECT p_display_id, v_bus, v_version, v_replaced;
END;
$$;

REVOKE ALL ON FUNCTION public.begin_bus_display_setup(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.activate_bus_display(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.begin_bus_display_setup(BIGINT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.activate_bus_display(UUID, TEXT) TO service_role;

COMMIT;
