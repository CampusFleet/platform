-- Task 7 (fleet plan): one safe way to move every rider of a run onto another run (merges, combined runs).
-- Re-run safe. Apply after 20261114 (teacher_reservations) and 20270101.
--
-- move_riders_between_runs(from, to, close_source, where_text, reason, actor):
--  * students (bus_reservations) and teachers (teacher_reservations) still riding move to the target run:
--    trip_id AND bus_id change (before only bus_id did), a chosen seat is cleared (SEAT_SELECTED → ASSIGNED);
--    boarded riders keep BOARDED (they change bus at the merge stop);
--  * refuses when the target bus has fewer free seats than the riders moving;
--  * the source run is CANCELLED (not started) or COMPLETED (already running, close_source = 'END');
--    the bus stays ACTIVE (it is never taken out of service);
--  * riders and both crews are told: "Change to Bus 4 at Kathgodam" (bus number and stop, never run ids);
--  * fares are untouched (they are measured on each student's home route, 20270101);
--  * audit row RIDERS_MOVED.
BEGIN;

CREATE OR REPLACE FUNCTION public.move_riders_between_runs(
  p_from_trip TEXT, p_to_trip TEXT, p_close_source TEXT DEFAULT 'CANCEL', p_where TEXT DEFAULT NULL, p_reason TEXT DEFAULT NULL, p_actor TEXT DEFAULT NULL
)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  f RECORD; t RECORD; v_cap INT; v_on INT; v_moving INT; v_students INT := 0; v_teachers INT := 0; v_msg TEXT; v_crew TEXT;
  live TEXT[] := ARRAY['ASSIGNED', 'SEAT_SELECTED', 'BOARDED'];
BEGIN
  IF p_from_trip = p_to_trip THEN RETURN jsonb_build_object('ok', false, 'error', 'Pick two different runs.'); END IF;
  SELECT tr.*, b.bus_number FROM trips tr LEFT JOIN buses b ON b.id = tr.bus_id WHERE tr.id = p_from_trip FOR UPDATE OF tr INTO f;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Run not found.'); END IF;
  SELECT tr.*, b.bus_number, b.capacity FROM trips tr LEFT JOIN buses b ON b.id = tr.bus_id WHERE tr.id = p_to_trip FOR UPDATE OF tr INTO t;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Target run not found.'); END IF;
  IF t.bus_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'The target run has no bus.'); END IF;
  IF t.status IN ('CANCELLED', 'COMPLETED') THEN RETURN jsonb_build_object('ok', false, 'error', 'The target run is not running.'); END IF;
  IF f.status IN ('CANCELLED', 'COMPLETED') THEN RETURN jsonb_build_object('ok', false, 'error', 'This run has already ended.'); END IF;

  v_cap := COALESCE(t.capacity, 0);
  SELECT (SELECT count(*) FROM bus_reservations WHERE trip_id = t.id AND status = ANY (live))
       + (SELECT count(*) FROM teacher_reservations WHERE trip_id = t.id AND status IN ('ASSIGNED', 'BOARDED'))
    INTO v_on;
  SELECT (SELECT count(*) FROM bus_reservations WHERE trip_id = f.id AND status = ANY (live))
       + (SELECT count(*) FROM teacher_reservations WHERE trip_id = f.id AND status IN ('ASSIGNED', 'BOARDED'))
    INTO v_moving;
  IF v_cap > 0 AND v_on + v_moving > v_cap THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_ROOM', 'error', format('Bus %s has %s free seats for %s riders.', t.bus_number, v_cap - v_on, v_moving));
  END IF;

  v_msg := 'Change to Bus ' || COALESCE(t.bus_number::text, '?') || COALESCE(' at ' || p_where, '') || '. Bus ' || COALESCE(f.bus_number::text, '?')
           || ' is not running the rest of this trip' || COALESCE(' (' || p_reason || ')', '') || '.';

  -- Riders to tell (before they move).
  INSERT INTO notifications (user_id, title, message, type, is_read, url)
  SELECT DISTINCT u, 'Your bus has changed', v_msg, 'BUS_ASSIGNMENT', false, '/portal'
    FROM (
      SELECT s.user_id AS u FROM bus_reservations r JOIN students s ON s.id = r.student_id WHERE r.trip_id = f.id AND r.status = ANY (live)
      UNION SELECT tr.user_id FROM teacher_reservations tr WHERE tr.trip_id = f.id AND tr.status IN ('ASSIGNED', 'BOARDED')
    ) x WHERE u IS NOT NULL;

  UPDATE bus_reservations SET trip_id = t.id, bus_id = t.bus_id, chosen_seat = NULL,
         status = CASE WHEN status = 'SEAT_SELECTED' THEN 'ASSIGNED' ELSE status END
   WHERE trip_id = f.id AND status = ANY (live);
  GET DIAGNOSTICS v_students = ROW_COUNT;
  UPDATE teacher_reservations SET trip_id = t.id, bus_id = t.bus_id, chosen_seat = NULL
   WHERE trip_id = f.id AND status IN ('ASSIGNED', 'BOARDED');
  GET DIAGNOSTICS v_teachers = ROW_COUNT;

  IF COALESCE(p_close_source, 'CANCEL') = 'END' OR f.status = 'IN_PROGRESS' THEN
    UPDATE trips SET status = 'COMPLETED', completed_at = now(), ended_by = COALESCE(p_actor, 'MERGE') WHERE id = f.id;
  ELSE
    UPDATE trips SET status = 'CANCELLED' WHERE id = f.id;
  END IF;

  -- Crews of both runs (staff accounts).
  v_crew := 'Bus ' || COALESCE(f.bus_number::text, '?') || ' riders (' || (v_students + v_teachers) || ') move to Bus ' || COALESCE(t.bus_number::text, '?')
            || COALESCE(' at ' || p_where, '') || '.';
  INSERT INTO notifications (user_id, title, message, type, is_read, url)
  SELECT DISTINCT st.user_id, 'Riders moved', v_crew, 'BUS_CHANGE_CREW', false, NULL
    FROM staff st WHERE st.id IN (f.driver_id, f.conductor_id, t.driver_id, t.conductor_id) AND st.user_id IS NOT NULL;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (p_actor, CASE WHEN p_actor IS NULL THEN 'system' ELSE 'staff' END, 'RIDERS_MOVED', 'Trip', f.id,
          jsonb_build_object('to_trip', t.id, 'from_bus', f.bus_number, 'to_bus', t.bus_number, 'students', v_students, 'teachers', v_teachers, 'where', p_where),
          p_reason);
  RETURN jsonb_build_object('ok', true, 'students', v_students, 'teachers', v_teachers, 'fromBus', f.bus_number, 'toBus', t.bus_number);
END;
$$;
REVOKE ALL ON FUNCTION public.move_riders_between_runs(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_riders_between_runs(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
-- Buses an old merge left in STANDBY_DISASSEMBLED were never planned again: back in service.
UPDATE public.buses SET status = 'ACTIVE' WHERE status = 'STANDBY_DISASSEMBLED';
COMMIT;
