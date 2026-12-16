-- Task 5 (fleet plan): each bus's planned day (from the daily rollover, src/lib/fleet/bus-day.ts) and suggested
-- fixes when a depot or the campus parking would hold more buses than fit. Re-run safe. Apply after 20270102.
BEGIN;
CREATE TABLE IF NOT EXISTS public.bus_day_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_date DATE NOT NULL,
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('EMPTY', 'RUN', 'PARK')),
  from_place TEXT NOT NULL,
  to_place TEXT NOT NULL,
  start_min INTEGER NOT NULL,
  end_min INTEGER NOT NULL,
  route_id TEXT,
  shift_id TEXT,
  trip_id TEXT,
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (plan_date, bus_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_bus_day_plans_date ON public.bus_day_plans (plan_date, bus_id);
ALTER TABLE public.bus_day_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.bus_day_plans FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.fleet_overflow_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_date DATE NOT NULL,
  campus_id TEXT,
  place TEXT NOT NULL,          -- depot:<id> | campus:<id> (parking)
  place_name TEXT NOT NULL,
  over_by INTEGER NOT NULL CHECK (over_by > 0),
  bus_id BIGINT REFERENCES public.buses(id) ON DELETE CASCADE,
  to_place TEXT,                -- suggested depot for that bus tonight (NULL = only a warning)
  to_place_name TEXT,
  extra_empty_min INTEGER,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'DISMISSED')),
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fleet_overflow_date ON public.fleet_overflow_suggestions (plan_date, status);
ALTER TABLE public.fleet_overflow_suggestions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_overflow_suggestions FROM anon, authenticated;
COMMIT;
