-- Task 8 (fleet plan): on an incoming run (HOME_TO_CAMPUS), a rider is marked ABSENT as soon as the bus has passed
-- their pickup stop without them boarding. Re-run safe. Apply after 20261113e and 20261114.
--
-- trips.current_stop_index is the stop the bus is at (0 = first stop of the route, in route_stops order). It moves
-- forward when the crew taps the next stop (POST /api/crew/trip SET_STOP) or when GPS shows the bus inside a
-- later stop's area (src/lib/fleet/zone-tracker.ts). Riders whose stop comes before it and who have not boarded
-- become ABSENT. A late rider can still board: the crew marks them BOARDED (crew_mark_attendance finds the row
-- whatever its status) and the door camera matches ABSENT riders too. A per-trip fare is charged once.
BEGIN;

CREATE OR REPLACE FUNCTION public.mark_missed_riders(p_trip_id TEXT, p_stop_index INT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_dir TEXT; v_route TEXT; v_n INT := 0; v_t INT := 0; v_passed TEXT[];
BEGIN
  SELECT sh.direction, tr.route_id::text INTO v_dir, v_route FROM trips tr JOIN shifts sh ON sh.id = tr.shift_id
   WHERE tr.id = p_trip_id AND tr.status = 'IN_PROGRESS';
  IF v_dir IS DISTINCT FROM 'HOME_TO_CAMPUS' OR v_route IS NULL OR p_stop_index IS NULL OR p_stop_index <= 0 THEN RETURN 0; END IF;
  SELECT array_agg(x.stop_id) INTO v_passed FROM (
    SELECT rs.stop_id::text AS stop_id FROM route_stops rs WHERE rs.route_id::text = v_route ORDER BY rs.stop_order LIMIT p_stop_index
  ) x;
  IF v_passed IS NULL THEN RETURN 0; END IF;
  UPDATE bus_reservations SET status = 'ABSENT'
   WHERE trip_id = p_trip_id AND status IN ('ASSIGNED', 'SEAT_SELECTED') AND boarded_at IS NULL
     AND boarding_stop_id::text = ANY (v_passed);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  BEGIN
    UPDATE teacher_reservations SET status = 'ABSENT'
     WHERE trip_id = p_trip_id AND status = 'ASSIGNED' AND boarded_at IS NULL AND boarding_stop_id::text = ANY (v_passed);
    GET DIAGNOSTICS v_t = ROW_COUNT;
  EXCEPTION WHEN undefined_table OR undefined_column THEN v_t := 0;
  END;
  RETURN v_n + v_t;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_trip_stop_advance()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF COALESCE(NEW.current_stop_index, 0) > COALESCE(OLD.current_stop_index, 0) THEN
    BEGIN
      PERFORM mark_missed_riders(NEW.id, NEW.current_stop_index);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'mark_missed_riders(%) failed: %', NEW.id, SQLERRM; -- moving to the next stop must never fail
    END;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_stop_advance ON public.trips;
CREATE TRIGGER trip_stop_advance AFTER UPDATE OF current_stop_index ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.trg_trip_stop_advance();

REVOKE ALL ON FUNCTION public.mark_missed_riders(TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_missed_riders(TEXT, INT) TO service_role;
REVOKE ALL ON FUNCTION public.trg_trip_stop_advance() FROM PUBLIC, anon, authenticated;
COMMIT;
