-- Teachers on a cancelled run move to another run like students do (PLAN Phase D "teacher re-homing").
-- Re-run safe. Apply in the Supabase SQL Editor after 20261114, 20261115 and 20261118.
-- A teacher seat cancelled because its run was cancelled (the run's status is CANCELLED) is moved to another
-- run on the same route, shift and day whose final chart is not locked and whose booking cutoff has not
-- passed (any time for a later day). The run with the most free seats wins. The teacher is told.

BEGIN;

CREATE OR REPLACE FUNCTION public.rehome_cancelled_teachers()
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_local TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  r RECORD; v_target RECORD; v_moved INT := 0;
BEGIN
  FOR r IN
    SELECT tr.id, tr.user_id, tr.trip_id, tr.shift_id, tr.reservation_date, tr.boarding_stop_id, t.route_id::text AS route_id
      FROM teacher_reservations tr
      JOIN trips t ON t.id::text = tr.trip_id AND t.status::text = 'CANCELLED'
     WHERE tr.status = 'CANCELLED' AND tr.boarded_at IS NULL AND tr.reservation_date >= v_local::date
     ORDER BY tr.reservation_date
     FOR UPDATE OF tr SKIP LOCKED
  LOOP
    SELECT t.id::text AS id, t.bus_id INTO v_target
      FROM trips t
      JOIN shifts sh ON sh.id = t.shift_id
      LEFT JOIN buses b ON b.id = t.bus_id
     WHERE t.route_id::text = r.route_id
       AND t.shift_id::text = r.shift_id::text
       AND t.trip_date = r.reservation_date
       AND t.id::text <> r.trip_id
       AND t.status::text <> 'CANCELLED'
       AND NOT COALESCE(t.manifest_locked, false)
       AND t.bus_id IS NOT NULL
       AND (r.reservation_date > v_local::date
            OR (sh.start_time IS NOT NULL
                AND v_local::time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))))
     ORDER BY COALESCE(b.capacity, 0)
              - (SELECT count(*) FROM bus_reservations x WHERE x.trip_id = t.id::text AND x.status NOT IN ('CANCELLED', 'SWITCHED'))
              - (SELECT count(*) FROM teacher_reservations y WHERE y.trip_id = t.id::text AND y.status <> 'CANCELLED') DESC,
              t.id
     LIMIT 1;
    CONTINUE WHEN NOT FOUND;
    UPDATE teacher_reservations SET trip_id = v_target.id, bus_id = v_target.bus_id, status = 'ASSIGNED', chosen_seat = NULL WHERE id = r.id;
    v_moved := v_moved + 1;
    BEGIN
      INSERT INTO notifications (user_id, title, message, type, is_read, url)
      VALUES (r.user_id, 'You''ve been moved to another bus',
              'Your run was cancelled, so you''re now on ' || COALESCE(_ride_label(v_target.id, r.boarding_stop_id), 'another bus') || '.',
              'SEAT_MOVED', false, '/teacher/commute');
    EXCEPTION WHEN OTHERS THEN NULL; -- a notification never blocks the move
    END;
  END LOOP;
  RETURN v_moved;
END;
$$;

-- Same moments as the students: a run is added or gets a bus, plus the 5-minute backup.
CREATE OR REPLACE FUNCTION public._rehome_after_trip_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM rehome_cancelled_riders();
  PERFORM rehome_cancelled_teachers();
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.rehome_cancelled_teachers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rehome_cancelled_teachers() TO service_role;

SELECT cron.unschedule('rehome-cancelled-teachers') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'rehome-cancelled-teachers');
SELECT cron.schedule('rehome-cancelled-teachers', '*/5 * * * *', $cron$SELECT public.rehome_cancelled_teachers()$cron$);

COMMIT;
