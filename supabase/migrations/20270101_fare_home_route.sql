-- Task 1 (fleet plan): a per-trip fare never depends on which run or bus the student rides.
-- Re-run safe. Apply after 20261220 and 20261222.
--
-- The fare is the student's own stop distance on their HOME route: students.primary_route_id, else the route
-- of their stop. Before, the run's route was used, so a student moved to another or a combined run (merge,
-- replacement bus) paid a different fare, or nothing at all when their stop was not on that route.
BEGIN;

-- The route a student's fare is measured on.
CREATE OR REPLACE FUNCTION public.student_home_route(p_student_id TEXT)
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(s.primary_route_id::text,
                  (SELECT rs.route_id::text FROM route_stops rs
                    WHERE rs.stop_id::text = COALESCE(s.auto_assigned_stop_id, s.primary_stop_id)::text
                    ORDER BY rs.route_id LIMIT 1))
    FROM students s WHERE s.id = p_student_id;
$$;

-- Same as 20261220 except the route: the student's home route, the run's route only as a last resort.
CREATE OR REPLACE FUNCTION public._fare_open(p_res public.bus_reservations)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_route TEXT; v_fare BIGINT; v_dist INTEGER; v_cutoff TIMESTAMPTZ; v_free BIGINT; v_taken BOOLEAN;
BEGIN
  v_route := student_home_route(p_res.student_id);
  IF v_route IS NULL THEN SELECT t.route_id::text INTO v_route FROM trips t WHERE t.id = p_res.trip_id; END IF;
  SELECT ((p_res.reservation_date + sh.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
    INTO v_cutoff FROM shifts sh WHERE sh.id = p_res.shift_id;
  SELECT f.fare_paise, f.distance_m INTO v_fare, v_dist FROM ride_fare(p_res.student_id, v_route) f;
  IF v_fare IS NULL OR v_fare <= 0 THEN RETURN; END IF;
  v_taken := p_res.status IN ('BOARDED', 'ALIGHTED', 'COMPLETED');
  INSERT INTO wallets (student_id) VALUES (p_res.student_id) ON CONFLICT DO NOTHING;
  SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_res.student_id FOR UPDATE;
  v_free := v_free - wallet_dues(p_res.student_id);
  IF v_free >= v_fare THEN
    PERFORM _wallet_move(p_res.student_id, 'HOLD', v_fare, p_res.id::text, NULL, NULL, 'Ride booked');
    INSERT INTO fare_holds (reservation_id, student_id, amount_paise, distance_m, cutoff_at, status, owed)
    VALUES (p_res.id::text, p_res.student_id, v_fare, v_dist, v_cutoff, 'HELD', false)
    ON CONFLICT (reservation_id) DO UPDATE
      SET status = 'HELD', owed = false, amount_paise = EXCLUDED.amount_paise, distance_m = EXCLUDED.distance_m,
          cutoff_at = EXCLUDED.cutoff_at, settled_at = NULL, settle_reason = NULL;
    IF v_taken THEN
      PERFORM _wallet_move(p_res.student_id, 'CHARGE', v_fare, p_res.id::text, NULL, NULL, 'Ride');
      UPDATE fare_holds SET status = 'CHARGED', settled_at = now(), settle_reason = p_res.status WHERE reservation_id = p_res.id::text;
    END IF;
  ELSIF p_res.assigned_by = 'PAID_RIDE' THEN
    RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
  ELSE
    INSERT INTO fare_holds (reservation_id, student_id, amount_paise, distance_m, cutoff_at, status, owed, settle_reason)
    VALUES (p_res.id::text, p_res.student_id, v_fare, v_dist, v_cutoff, 'UNPAID', v_taken, CASE WHEN v_taken THEN p_res.status END)
    ON CONFLICT (reservation_id) DO UPDATE
      SET status = 'UNPAID', owed = EXCLUDED.owed, amount_paise = EXCLUDED.amount_paise, distance_m = EXCLUDED.distance_m,
          cutoff_at = EXCLUDED.cutoff_at, settled_at = NULL, settle_reason = EXCLUDED.settle_reason;
  END IF;
END;
$$;

-- A booked ride (PAID_RIDE) needs a known fare on the home route (same as 20261222 otherwise).
CREATE OR REPLACE FUNCTION public.trg_fare_check()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_route TEXT; v_fare BIGINT;
BEGIN
  IF NEW.status = 'CANCELLED' OR NEW.assigned_by IS DISTINCT FROM 'PAID_RIDE' THEN RETURN NEW; END IF;
  IF NOT student_pays_per_trip(NEW.student_id) THEN RETURN NEW; END IF;
  v_route := student_home_route(NEW.student_id);
  IF v_route IS NULL THEN SELECT t.route_id::text INTO v_route FROM trips t WHERE t.id = NEW.trip_id; END IF;
  SELECT f.fare_paise INTO v_fare FROM ride_fare(NEW.student_id, v_route) f;
  IF v_fare IS NULL THEN RAISE EXCEPTION 'FARE_NOT_SET'; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.student_home_route(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.student_home_route(TEXT) TO service_role;
REVOKE ALL ON FUNCTION public._fare_open(public.bus_reservations) FROM PUBLIC, anon, authenticated;
COMMIT;
