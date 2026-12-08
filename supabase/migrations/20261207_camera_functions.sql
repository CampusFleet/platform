-- Per-camera functions for Lagaam recorders (set by transport admins on the Buses page).
-- camera_functions: {"CH1": {"face": true, "headcount": true, "intervalS": 60, "crewAllowance": 0}, ...}
BEGIN;
ALTER TABLE public.mdvr_device_config
  ADD COLUMN IF NOT EXISTS camera_functions JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS headcount_tolerance INTEGER NOT NULL DEFAULT 2 CHECK (headcount_tolerance BETWEEN 0 AND 10);
COMMIT;
