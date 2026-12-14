-- Runs that start and end by themselves from the bus recorder (Lagaam only sends data while the engine is on).
-- Rules live in the app (src/lib/trips/auto-run.ts); this function makes each start / end one safe step.
-- Re-run safe. Apply in the Supabase SQL Editor (project zdjooiztjzmbiwaknfir).

-- When the bus recorder went offline (NULL while online). Set by the minute poll (src/lib/mdvr/sync.ts).
ALTER TABLE public.mdvr_device_config ADD COLUMN IF NOT EXISTS offline_since TIMESTAMPTZ;

-- Who started / ended a run: DRIVER, AUTO_LAGAAM (recorder online in the run window) or AUTO_BOARDING
-- (first student boarded a run nobody had started).
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS started_by TEXT;
ALTER TABLE public.trips ADD COLUMN IF NOT EXISTS ended_by TEXT;

-- p_action: START | END. p_source: AUTO_LAGAAM | AUTO_BOARDING. p_reason: why (shown in the audit log).
-- START only from SCHEDULED / DELAYED and only while no other run of the same bus is in progress today.
-- END only from IN_PROGRESS. Returns { ok, changed, error? }.
CREATE OR REPLACE FUNCTION public.auto_run_trip(p_trip_id TEXT, p_action TEXT, p_source TEXT, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t RECORD; v_now TIMESTAMPTZ := now();
BEGIN
  IF p_action NOT IN ('START', 'END') THEN RETURN jsonb_build_object('ok', false, 'error', 'Bad action.'); END IF;
  SELECT id::text AS id, bus_id, trip_date, status::text AS status INTO t FROM trips WHERE id::text = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Run not found.'); END IF;

  IF p_action = 'START' THEN
    IF t.status NOT IN ('SCHEDULED', 'DELAYED') THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
    -- Lock the bus's runs of the day so two starts at the same moment cannot both pass this check.
    PERFORM 1 FROM trips WHERE bus_id = t.bus_id AND trip_date = t.trip_date FOR UPDATE;
    IF EXISTS (SELECT 1 FROM trips WHERE bus_id = t.bus_id AND trip_date = t.trip_date AND status::text = 'IN_PROGRESS' AND id::text <> t.id) THEN
      RETURN jsonb_build_object('ok', true, 'changed', false, 'error', 'Another run of this bus is in progress.');
    END IF;
    UPDATE trips SET status = 'IN_PROGRESS', started_at = v_now, current_stop_index = COALESCE(current_stop_index, 0), started_by = p_source
     WHERE id::text = t.id;
  ELSE
    IF t.status <> 'IN_PROGRESS' THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
    UPDATE trips SET status = 'COMPLETED', completed_at = v_now, ended_by = p_source WHERE id::text = t.id;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, actor_name, action, entity, entity_id, new_value, reason)
  VALUES ('system', 'system', CASE WHEN p_source = 'AUTO_BOARDING' THEN 'System · first boarding' ELSE 'System · Lagaam' END, CASE WHEN p_action = 'START' THEN 'TRIP_STARTED' ELSE 'TRIP_COMPLETED' END, 'Trip', t.id,
          jsonb_build_object('source', p_source, 'at', v_now), p_reason);
  RETURN jsonb_build_object('ok', true, 'changed', true);
END;
$$;
REVOKE ALL ON FUNCTION public.auto_run_trip(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_run_trip(TEXT, TEXT, TEXT, TEXT) TO service_role;
