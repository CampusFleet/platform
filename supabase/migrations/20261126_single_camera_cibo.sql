-- ==============================================================================
-- Phase 1 & 2: Single-Camera Cabin Gate + CIBO (Check-In / Be-Out) Support
-- Enables reusing the existing student-facing bus camera (1 camera per bus)
-- alongside the existing 2-camera (IN / OUT) setup.
-- ==============================================================================
BEGIN;

-- 1. gate_captures: allow door = 'CABIN' and store edge motion / speed hints
ALTER TABLE public.gate_captures DROP CONSTRAINT IF EXISTS gate_captures_door_check;
ALTER TABLE public.gate_captures ADD CONSTRAINT gate_captures_door_check
  CHECK (door IN ('IN', 'OUT', 'CABIN'));

ALTER TABLE public.gate_captures
  ADD COLUMN IF NOT EXISTS motion_hint TEXT,
  ADD COLUMN IF NOT EXISTS speed_kmh DOUBLE PRECISION;

ALTER TABLE public.gate_captures DROP CONSTRAINT IF EXISTS gate_captures_motion_hint_check;
ALTER TABLE public.gate_captures ADD CONSTRAINT gate_captures_motion_hint_check
  CHECK (motion_hint IS NULL OR motion_hint IN ('ENTERING', 'EXITING', 'PRESENCE'));

-- 2. gate_devices: allow MDVR_STREAM kind and CABIN door mode
ALTER TABLE public.gate_devices DROP CONSTRAINT IF EXISTS gate_devices_kind_check;
ALTER TABLE public.gate_devices ADD CONSTRAINT gate_devices_kind_check
  CHECK (kind IN ('PI_GATE', 'ESP32_RFID', 'PHONE', 'MDVR_STREAM'));

ALTER TABLE public.gate_devices DROP CONSTRAINT IF EXISTS gate_devices_door_check;
ALTER TABLE public.gate_devices ADD CONSTRAINT gate_devices_door_check
  CHECK (door IN ('IN', 'OUT', 'BOTH', 'CABIN'));

-- 3. bus_gate_events: allow GATE_CABIN alongside GATE_IN / GATE_OUT
ALTER TABLE public.bus_gate_events DROP CONSTRAINT IF EXISTS bus_gate_events_gate_type_check;
ALTER TABLE public.bus_gate_events ADD CONSTRAINT bus_gate_events_gate_type_check
  CHECK (gate_type IN ('GATE_IN', 'GATE_OUT', 'GATE_CABIN'));

-- 4. bus_reservations: presence tracking + CIBO alighting confidence
ALTER TABLE public.bus_reservations
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_seen_stop_id TEXT REFERENCES public.stops(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS alighting_confidence TEXT;

ALTER TABLE public.bus_reservations DROP CONSTRAINT IF EXISTS bus_reservations_alighting_confidence_check;
ALTER TABLE public.bus_reservations ADD CONSTRAINT bus_reservations_alighting_confidence_check
  CHECK (alighting_confidence IS NULL OR alighting_confidence IN ('CONFIRMED_EXIT', 'INFERRED_CIBO', 'TRIP_END', 'MANUAL'));

CREATE INDEX IF NOT EXISTS idx_bus_reservations_trip_status
  ON public.bus_reservations (trip_id, status);

COMMIT;

