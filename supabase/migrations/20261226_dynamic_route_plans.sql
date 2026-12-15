-- Daily run plans (schema review Dec 2026): dynamic_route_plans was created in 20261020_smart_transit_foundation
-- to keep each day's dynamic route per shift and bus, but nothing wrote to it. Now every run gets its plan when
-- its final boarding chart locks (trips.manifest_locked false → true): the route's stops in order, riders per
-- stop, and the stops the bus can skip because nobody gets on or off there. The plan is frozen from then on,
-- so the driver, the conductor and the riders all see the same stops, and it stays as history.
-- Status follows the run: PLANNED (chart locked) → ACTIVE (run started) → COMPLETED / CANCELLED.
-- Re-run safe. Apply after 20261225_schema_integrity.sql.

BEGIN;

-- One plan per run (a bus may run more than one route in a shift, so the old date/shift/bus key is dropped).
ALTER TABLE public.dynamic_route_plans DROP CONSTRAINT IF EXISTS dynamic_route_plans_plan_date_shift_id_bus_id_key;
ALTER TABLE public.dynamic_route_plans ADD COLUMN IF NOT EXISTS trip_id TEXT;
ALTER TABLE public.dynamic_route_plans ADD COLUMN IF NOT EXISTS route_id TEXT;
ALTER TABLE public.dynamic_route_plans ADD COLUMN IF NOT EXISTS skipped_stop_ids TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE public.dynamic_route_plans ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ;
ALTER TABLE public.dynamic_route_plans ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'dynamic_route_plans' AND column_name = 'bus_id') <> 'bigint' THEN
    ALTER TABLE public.dynamic_route_plans ALTER COLUMN bus_id TYPE BIGINT USING NULLIF(regexp_replace(bus_id::text, '[^0-9]', '', 'g'), '')::bigint;
  END IF;
END $$;
ALTER TABLE public.dynamic_route_plans DROP CONSTRAINT IF EXISTS dynamic_route_plans_direction_check;
ALTER TABLE public.dynamic_route_plans ADD CONSTRAINT dynamic_route_plans_direction_check
  CHECK (direction IN ('HOME_TO_CAMPUS', 'CAMPUS_TO_HOME', 'CAMPUS_TO_CAMPUS'));
CREATE UNIQUE INDEX IF NOT EXISTS dynamic_route_plans_trip_key ON public.dynamic_route_plans (trip_id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_dynamic_route_plans_trip') THEN
    ALTER TABLE public.dynamic_route_plans ADD CONSTRAINT fk_dynamic_route_plans_trip FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_dynamic_route_plans_route') THEN
    ALTER TABLE public.dynamic_route_plans ADD CONSTRAINT fk_dynamic_route_plans_route FOREIGN KEY (route_id) REFERENCES public.routes(id) ON DELETE SET NULL;
  END IF;
END $$;
ALTER TABLE public.dynamic_route_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dynamic_route_plans FROM anon, authenticated;

-- Build (or rebuild) the plan of one run. A rider's stop: where they board going to campus, their home stop
-- going home (students: auto-assigned, else chosen; teachers: their ride stop). The first and last stop of the
-- route (terminals / campus) are never skipped.
CREATE OR REPLACE FUNCTION public.build_run_plan(p_trip_id TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t RECORD; v_dir TEXT; v_seq TEXT[]; v_demand INT[] := '{}'; v_skip TEXT[] := '{}'; v_stop TEXT; v_n INT;
  v_total INT := 0; v_riders INT := 0; v_first TEXT; v_last TEXT; v_id UUID; i INT; v_rider_stops TEXT[];
BEGIN
  SELECT tr.id, tr.trip_date, tr.shift_id, tr.bus_id, tr.route_id, tr.status, sh.direction AS shift_dir, r.direction AS route_dir,
         r.total_distance_km, r.estimated_duration_mins
    INTO t
    FROM trips tr LEFT JOIN shifts sh ON sh.id = tr.shift_id LEFT JOIN routes r ON r.id = tr.route_id
   WHERE tr.id = p_trip_id;
  IF NOT FOUND OR t.route_id IS NULL OR t.bus_id IS NULL OR t.shift_id IS NULL THEN RETURN NULL; END IF;
  v_dir := COALESCE(NULLIF(t.shift_dir, ''), NULLIF(t.route_dir, ''), 'HOME_TO_CAMPUS');
  IF v_dir NOT IN ('HOME_TO_CAMPUS', 'CAMPUS_TO_HOME', 'CAMPUS_TO_CAMPUS') THEN v_dir := 'HOME_TO_CAMPUS'; END IF;

  SELECT array_agg(rs.stop_id ORDER BY rs.stop_order) INTO v_seq FROM route_stops rs WHERE rs.route_id = t.route_id AND rs.stop_id IS NOT NULL;
  IF v_seq IS NULL OR array_length(v_seq, 1) IS NULL THEN RETURN NULL; END IF;
  v_first := v_seq[1];
  v_last := v_seq[array_length(v_seq, 1)];

  -- Riders' stops on this run.
  SELECT COALESCE(array_agg(x.stop_id), '{}') INTO v_rider_stops FROM (
    SELECT CASE WHEN v_dir = 'CAMPUS_TO_HOME' THEN COALESCE(s.auto_assigned_stop_id, s.primary_stop_id, b.boarding_stop_id) ELSE b.boarding_stop_id END AS stop_id
      FROM bus_reservations b JOIN students s ON s.id = b.student_id
     WHERE b.trip_id = t.id AND b.status NOT IN ('CANCELLED', 'SWITCHED')
    UNION ALL
    SELECT CASE WHEN v_dir = 'CAMPUS_TO_HOME' THEN COALESCE(rd.stop_id, tx.boarding_stop_id) ELSE COALESCE(tx.boarding_stop_id, rd.stop_id) END
      FROM teacher_reservations tx LEFT JOIN teacher_rides rd ON rd.user_id = tx.user_id
     WHERE tx.trip_id = t.id AND tx.status <> 'CANCELLED'
  ) x;
  v_riders := COALESCE(array_length(v_rider_stops, 1), 0);

  FOR i IN 1 .. array_length(v_seq, 1) LOOP
    v_stop := v_seq[i];
    SELECT count(*) INTO v_n FROM unnest(v_rider_stops) u WHERE u = v_stop;
    v_demand := v_demand || v_n;
    v_total := v_total + v_n;
    IF v_n = 0 AND v_stop <> v_first AND v_stop <> v_last THEN v_skip := v_skip || v_stop; END IF;
  END LOOP;

  INSERT INTO dynamic_route_plans (trip_id, route_id, plan_date, shift_id, direction, bus_id, stop_sequence, demand_per_stop, skipped_stop_ids,
                                   total_demand, current_reservations, total_distance_km, estimated_duration_mins, status, locked_at, updated_at)
  VALUES (t.id, t.route_id, t.trip_date, t.shift_id, v_dir, t.bus_id, v_seq, v_demand, v_skip, v_total, v_riders,
          t.total_distance_km, t.estimated_duration_mins,
          CASE WHEN t.status = 'IN_PROGRESS' THEN 'ACTIVE' WHEN t.status = 'COMPLETED' THEN 'COMPLETED' WHEN t.status = 'CANCELLED' THEN 'CANCELLED' ELSE 'PLANNED' END,
          now(), now())
  ON CONFLICT (trip_id) DO UPDATE
    SET route_id = EXCLUDED.route_id, plan_date = EXCLUDED.plan_date, shift_id = EXCLUDED.shift_id, direction = EXCLUDED.direction,
        bus_id = EXCLUDED.bus_id, stop_sequence = EXCLUDED.stop_sequence, demand_per_stop = EXCLUDED.demand_per_stop,
        skipped_stop_ids = EXCLUDED.skipped_stop_ids, total_demand = EXCLUDED.total_demand,
        current_reservations = EXCLUDED.current_reservations, total_distance_km = EXCLUDED.total_distance_km,
        estimated_duration_mins = EXCLUDED.estimated_duration_mins, locked_at = now(), updated_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- The chart locks → freeze the plan. The run starts / ends / is cancelled → the plan follows.
CREATE OR REPLACE FUNCTION public.trg_run_plan()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.manifest_locked, false) AND NOT COALESCE(OLD.manifest_locked, false) THEN
    BEGIN
      PERFORM build_run_plan(NEW.id);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'build_run_plan(%) failed: %', NEW.id, SQLERRM; -- the chart lock itself must never fail
    END;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE dynamic_route_plans
       SET status = CASE NEW.status WHEN 'IN_PROGRESS' THEN 'ACTIVE' WHEN 'COMPLETED' THEN 'COMPLETED' WHEN 'CANCELLED' THEN 'CANCELLED' ELSE status END,
           updated_at = now()
     WHERE trip_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS run_plan ON public.trips;
CREATE TRIGGER run_plan AFTER UPDATE OF manifest_locked, status ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.trg_run_plan();

REVOKE ALL ON FUNCTION public.build_run_plan(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.build_run_plan(TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.trg_run_plan() FROM PUBLIC, anon, authenticated;

-- Runs already locked today and later get their plan now.
DO $$ DECLARE r RECORD; BEGIN
  FOR r IN SELECT id FROM trips WHERE COALESCE(manifest_locked, false) AND trip_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date LOOP
    PERFORM build_run_plan(r.id);
  END LOOP;
END $$;

COMMIT;
