-- Fleet standby (docs/CODEMAP.md §16b "Freed bus after a live merge"). Re-run safe. Apply after 20270104 and 20270107.
--
-- A bus taken off by an incoming live merge that still has a later run today waits at its home depot instead of
-- campus. At that run's chart lock (decide_at) the 5-minute fleet cron decides: RELEASED (another bus takes the
-- run, the bus stays home) or CALLED (it drives in now). src/lib/fleet/freed-bus.ts (pure) and
-- src/lib/fleet/standby-server.ts.
BEGIN;
CREATE TABLE IF NOT EXISTS public.fleet_standby (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bus_id BIGINT NOT NULL REFERENCES public.buses(id) ON DELETE CASCADE,
  campus_id TEXT REFERENCES public.campuses(id) ON DELETE SET NULL,
  plan_date DATE NOT NULL,
  trip_id TEXT NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,  -- the later run the bus waits for
  depot_place TEXT,                                                     -- depot:<rest zone id> where it waits
  decide_at TIMESTAMPTZ NOT NULL,                                       -- chart lock of that run
  status TEXT NOT NULL DEFAULT 'STANDBY' CHECK (status IN ('STANDBY', 'CALLED', 'RELEASED', 'CANCELLED')),
  decided_at TIMESTAMPTZ,
  reason JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_fleet_standby_run ON public.fleet_standby (plan_date, bus_id, trip_id);
CREATE INDEX IF NOT EXISTS idx_fleet_standby_due ON public.fleet_standby (status, decide_at);
CREATE INDEX IF NOT EXISTS idx_fleet_standby_date ON public.fleet_standby (plan_date, campus_id);
ALTER TABLE public.fleet_standby ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fleet_standby FROM anon, authenticated;
GRANT ALL ON public.fleet_standby TO service_role;
-- Replace a bus's day-plan steps from p_from_seq on (p_steps: [{kind, from, to, start, end, routeId, shiftId, tripId}])
-- and, when p_standby is given, save the standby row, in one transaction.
CREATE OR REPLACE FUNCTION public.set_freed_bus_plan(
  p_date DATE, p_bus_id BIGINT, p_from_seq INTEGER, p_steps JSONB, p_standby JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_steps IS NOT NULL THEN
    DELETE FROM bus_day_plans WHERE plan_date = p_date AND bus_id = p_bus_id AND seq >= p_from_seq;
    INSERT INTO bus_day_plans (plan_date, bus_id, seq, kind, from_place, to_place, start_min, end_min, route_id, shift_id, trip_id)
    SELECT p_date, p_bus_id, p_from_seq + (x.n - 1)::int, x.s->>'kind', x.s->>'from', x.s->>'to',
           round((x.s->>'start')::numeric)::int, round((x.s->>'end')::numeric)::int,
           NULLIF(x.s->>'routeId', ''), NULLIF(x.s->>'shiftId', ''), NULLIF(x.s->>'tripId', '')
      FROM jsonb_array_elements(p_steps) WITH ORDINALITY AS x(s, n);
  END IF;
  IF p_standby IS NOT NULL THEN
    INSERT INTO fleet_standby (bus_id, campus_id, plan_date, trip_id, depot_place, decide_at, status, reason)
    VALUES (p_bus_id, NULLIF(p_standby->>'campus_id', ''), p_date, p_standby->>'trip_id', p_standby->>'depot_place',
            (p_standby->>'decide_at')::timestamptz, 'STANDBY', COALESCE(p_standby->'reason', '{}'::jsonb))
    ON CONFLICT (plan_date, bus_id, trip_id) DO UPDATE
      SET depot_place = EXCLUDED.depot_place, decide_at = EXCLUDED.decide_at, status = 'STANDBY',
          decided_at = NULL, reason = EXCLUDED.reason
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('ok', true, 'standbyId', v_id);
END;
$$;
-- Close a standby row (CALLED / RELEASED / CANCELLED) and replace the bus's plan tail, in one transaction.
-- Only a row still STANDBY is closed (a second caller gets ok = false).
CREATE OR REPLACE FUNCTION public.finish_fleet_standby(
  p_id UUID, p_status TEXT, p_reason JSONB, p_from_seq INTEGER, p_steps JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
BEGIN
  IF p_status NOT IN ('CALLED', 'RELEASED', 'CANCELLED') THEN RETURN jsonb_build_object('ok', false, 'error', 'bad status'); END IF;
  UPDATE fleet_standby SET status = p_status, decided_at = now(), reason = COALESCE(p_reason, '{}'::jsonb)
   WHERE id = p_id AND status = 'STANDBY'
   RETURNING * INTO r;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'already decided'); END IF;
  IF p_steps IS NOT NULL AND p_from_seq IS NOT NULL THEN
    PERFORM set_freed_bus_plan(r.plan_date, r.bus_id, p_from_seq, p_steps, NULL);
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.set_freed_bus_plan(DATE, BIGINT, INTEGER, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_fleet_standby(UUID, TEXT, JSONB, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_freed_bus_plan(DATE, BIGINT, INTEGER, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_fleet_standby(UUID, TEXT, JSONB, INTEGER, JSONB) TO service_role;
COMMIT;
