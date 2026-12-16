-- Close finished trips inside boarding_chart_tick() so past runs do not stay SCHEDULED until
-- the next day's 00:05 IST rollover.
--
-- Same function as 20261228_per_trip_students_on_the_chart.sql with one addition (step 2b):
--   - SCHEDULED / DELAYED runs close to COMPLETED once their shift end_time has passed (IST).
--   - IN_PROGRESS runs close to COMPLETED 90 minutes after shift end_time (matching END_GRACE_MIN
--     in src/lib/trips/auto-run.ts) if neither the driver nor the recorder ended them.
--   - Any open run from an earlier date closes immediately.
--   Uses (t.trip_date + sh.end_time) TIMESTAMP comparison so late shifts never wrap past midnight.
-- Re-run safe. Apply in Supabase SQL Editor (project zdjooiztjzmbiwaknfir).
BEGIN;
CREATE OR REPLACE FUNCTION public.boarding_chart_tick(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '30s'
AS $$
DECLARE
  v_local TIMESTAMP := p_now AT TIME ZONE 'Asia/Kolkata';
  v_day DATE := v_local::date;
  v_time TIME := v_local::time;
  v_dow TEXT := to_char(v_local::date, 'FMDAY');
  v_provisional INT := 0;
  v_pref_provisional INT := 0;
  v_absent INT := 0;
  v_closed_trips INT := 0;
  v_flagged INT := 0;
  v_released INT := 0;
  v_locked INT := 0;
BEGIN
  -- 1a. Provisional chart for today's trips (teacher-assigned shifts — existing logic).
  INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
  SELECT DISTINCT ON (s.id, t.shift_id)
         s.id, t.id, t.bus_id,
         CASE WHEN sh.direction = 'CAMPUS_TO_HOME' THEN COALESCE(cs.id, s.stop_id) ELSE s.stop_id END,
         t.shift_id, v_day, 'AI_AUTO', 'ASSIGNED'
  FROM trips t
  JOIN shifts sh ON sh.id = t.shift_id AND sh.is_active
  JOIN (
    SELECT sf.id, sf.class_id,
           ((sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
             AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day)) AS has_pass,
           COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) AS stop_id,
           COALESCE(sf.primary_route_id,
                    (SELECT rs.route_id FROM route_stops rs
                      WHERE rs.stop_id = COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) LIMIT 1)) AS route_id
    FROM students_full sf
    WHERE NOT COALESCE(sf.transport_access_suspended, false)
      AND (((sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
            AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day))
           OR student_pays_per_trip(sf.id))
  ) s ON s.route_id = t.route_id AND s.stop_id IS NOT NULL
  JOIN class_shift_schedules css
    ON css.class_id = s.class_id AND css.day_of_week = v_dow AND NOT css.is_today_off
   AND t.shift_id IN (css.incoming_shift_id, css.outgoing_shift_id)
  LEFT JOIN LATERAL (SELECT st.id FROM stops st WHERE st.name ILIKE '%campus%' ORDER BY st.id LIMIT 1) cs ON true
  WHERE t.trip_date = v_day
    AND (s.has_pass OR (SELECT f.fare_paise FROM ride_fare(s.id, t.route_id::text) f) IS NOT NULL)
    AND t.status <> 'CANCELLED'
    AND NOT COALESCE(t.manifest_locked, false)
    AND t.bus_id IS NOT NULL
    AND sh.start_time IS NOT NULL
    AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
  ORDER BY s.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_provisional = ROW_COUNT;

  -- 1b. Preferred-shift chart: students who set a preferred incoming/outgoing shift
  --     that differs from the teacher default. Only if the preferred shift's start_time
  --     is earlier (incoming) or later (outgoing) than the teacher default.
  INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
  SELECT DISTINCT ON (stu.id, t.shift_id)
         stu.id, t.id, t.bus_id,
         CASE WHEN sh.direction = 'CAMPUS_TO_HOME' THEN COALESCE(cs.id, stu.stop_id) ELSE stu.stop_id END,
         t.shift_id, v_day, 'SHIFT_PREF', 'ASSIGNED'
  FROM students st
  JOIN (
    SELECT sf.id, sf.class_id,
           ((sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
             AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day)) AS has_pass,
           COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) AS stop_id,
           COALESCE(sf.primary_route_id,
                    (SELECT rs.route_id FROM route_stops rs
                      WHERE rs.stop_id = COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) LIMIT 1)) AS route_id
    FROM students_full sf
    WHERE NOT COALESCE(sf.transport_access_suspended, false)
      AND (((sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
            AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day))
           OR student_pays_per_trip(sf.id))
  ) stu ON stu.id = st.id
  JOIN class_shift_schedules css
    ON css.class_id = stu.class_id AND css.day_of_week = v_dow AND NOT css.is_today_off
  CROSS JOIN LATERAL (
    -- Pick the student's preferred shift id(s) that apply to today
    SELECT unnest(ARRAY[st.preferred_incoming_shift_id, st.preferred_outgoing_shift_id]) AS pref_shift_id
  ) pref
  JOIN shifts psh ON psh.id = pref.pref_shift_id AND psh.is_active
  -- Validate: incoming pref must be before teacher incoming, outgoing pref must be after teacher outgoing
  JOIN shifts css_sh ON css_sh.id = CASE
    WHEN psh.direction = 'HOME_TO_CAMPUS' THEN css.incoming_shift_id
    WHEN psh.direction = 'CAMPUS_TO_HOME' THEN css.outgoing_shift_id
  END
  JOIN trips t ON t.route_id = stu.route_id AND t.shift_id = pref.pref_shift_id
           AND t.trip_date = v_day AND t.status <> 'CANCELLED'
           AND NOT COALESCE(t.manifest_locked, false) AND t.bus_id IS NOT NULL
  JOIN shifts sh ON sh.id = t.shift_id
  LEFT JOIN LATERAL (SELECT stp.id FROM stops stp WHERE stp.name ILIKE '%campus%' ORDER BY stp.id LIMIT 1) cs ON true
  WHERE pref.pref_shift_id IS NOT NULL
    AND (stu.has_pass OR (SELECT f.fare_paise FROM ride_fare(stu.id, t.route_id::text) f) IS NOT NULL)
    -- The preference must differ from the teacher's default
    AND pref.pref_shift_id NOT IN (COALESCE(css.incoming_shift_id, ''), COALESCE(css.outgoing_shift_id, ''))
    -- Timing guard: preferred incoming starts before teacher incoming; preferred outgoing starts after teacher outgoing
    AND CASE
      WHEN psh.direction = 'HOME_TO_CAMPUS' THEN psh.start_time < css_sh.start_time
      WHEN psh.direction = 'CAMPUS_TO_HOME' THEN psh.start_time > css_sh.start_time
      ELSE false
    END
    -- Time guard: only before cutoff
    AND sh.start_time IS NOT NULL
    AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
  ORDER BY stu.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_pref_provisional = ROW_COUNT;

  v_provisional := v_provisional + v_pref_provisional;

  -- 2. Close finished shifts (today after end time, and any earlier day).
  UPDATE bus_reservations r
     SET status = 'ABSENT'
    FROM shifts sh
   WHERE r.shift_id = sh.id
     AND r.status IN ('ASSIGNED', 'SEAT_SELECTED')
     AND r.boarded_at IS NULL
     AND (r.reservation_date < v_day OR (r.reservation_date = v_day AND sh.end_time IS NOT NULL AND sh.end_time <= v_time));
  GET DIAGNOSTICS v_absent = ROW_COUNT;

  -- 2b. Close finished trips (today after end_time for unstarted runs, +90 min grace for IN_PROGRESS, and earlier days).
  UPDATE trips t
     SET status = 'COMPLETED',
         completed_at = COALESCE(t.completed_at, p_now),
         ended_by = COALESCE(t.ended_by, 'AUTO_SCHEDULE')
    FROM shifts sh
   WHERE t.shift_id = sh.id
     AND t.status IN ('SCHEDULED', 'DELAYED', 'IN_PROGRESS')
     AND (
       t.trip_date < v_day
       OR (
         t.trip_date = v_day
         AND sh.end_time IS NOT NULL
         AND (sh.start_time IS NULL OR sh.end_time > sh.start_time)
         AND (
           (t.status IN ('SCHEDULED', 'DELAYED') AND (t.trip_date + sh.end_time) <= v_local)
           OR (t.status = 'IN_PROGRESS' AND (t.trip_date + sh.end_time + interval '90 minutes') <= v_local)
         )
       )
     );
  GET DIAGNOSTICS v_closed_trips = ROW_COUNT;

  -- 3. Absent on the incoming trip → evening seat must be confirmed by the student.
  UPDATE bus_reservations o
     SET needs_confirmation = true
    FROM bus_reservations i
    JOIN shifts si ON si.id = i.shift_id AND si.direction = 'HOME_TO_CAMPUS'
   WHERE i.student_id = o.student_id
     AND i.reservation_date = v_day
     AND i.status = 'ABSENT'
     AND o.reservation_date = v_day
     AND o.shift_id <> i.shift_id
     AND o.shift_id IN (SELECT id FROM shifts WHERE direction = 'CAMPUS_TO_HOME')
     AND o.status IN ('ASSIGNED', 'SEAT_SELECTED')
     AND o.boarded_at IS NULL
     AND o.rider_confirmed_at IS NULL
     AND NOT o.needs_confirmation;
  GET DIAGNOSTICS v_flagged = ROW_COUNT;

  -- 4. Final chart for shifts whose cutoff has passed.
  WITH due AS (
    SELECT id FROM shifts
     WHERE start_time IS NOT NULL
       AND start_time > make_interval(mins => COALESCE(booking_cutoff_minutes, 30))::time
       AND v_time >= start_time - make_interval(mins => COALESCE(booking_cutoff_minutes, 30))
  )
  UPDATE bus_reservations r
     SET status = 'CANCELLED', cancelled_at = p_now, cancel_reason = 'NOT_CONFIRMED_AFTER_ABSENCE'
   WHERE r.reservation_date = v_day
     AND r.shift_id IN (SELECT id FROM due)
     AND r.needs_confirmation
     AND r.rider_confirmed_at IS NULL
     AND r.status IN ('ASSIGNED', 'SEAT_SELECTED')
     AND r.boarded_at IS NULL;
  GET DIAGNOSTICS v_released = ROW_COUNT;

  UPDATE trips t
     SET manifest_locked = true, manifest_locked_at = p_now
    FROM shifts sh
   WHERE t.shift_id = sh.id
     AND t.trip_date = v_day
     AND NOT COALESCE(t.manifest_locked, false)
     AND t.status <> 'CANCELLED'
     AND sh.start_time IS NOT NULL
     AND sh.start_time > make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))::time
     AND v_time >= sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30));
  GET DIAGNOSTICS v_locked = ROW_COUNT;

  IF v_locked > 0 OR v_released > 0 THEN
    INSERT INTO audit_logs (user_role, action, entity, entity_id, reason, new_value)
    VALUES ('system', 'BOARDING_CHART_FINALIZED', 'Trip', v_day::text,
            format('%s trip(s) locked, %s unconfirmed seat(s) released', v_locked, v_released),
            jsonb_build_object('locked', v_locked, 'released', v_released));
  END IF;

  RETURN jsonb_build_object('date', v_day, 'time', v_time, 'provisional', v_provisional,
                            'pref_provisional', v_pref_provisional,
                            'absent', v_absent, 'closed_trips', v_closed_trips,
                            'flagged', v_flagged, 'released', v_released, 'locked', v_locked);
END;
$$;

REVOKE ALL ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) TO service_role;
COMMIT;

