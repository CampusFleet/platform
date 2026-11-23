-- Student shift preferences: a student may prefer a different incoming / outgoing shift
-- than the one the teacher assigned for their class.
--
-- Rules (enforced in the application, not here — the DB just stores the preference):
--   • preferred_incoming_shift must start BEFORE the teacher's incoming shift for that class/day
--   • preferred_outgoing_shift must start AFTER the teacher's outgoing shift for that class/day
--   • preference is "ride earlier to campus" / "ride later back home", never the reverse
--
-- The boarding chart (boarding_chart_tick) is updated to also create reservations for
-- a student's preferred shift (not just the teacher-assigned one) on the same route.
-- If the preferred shift has no trip on the student's route, the preference is silently skipped
-- and the student rides their class's default shift.

-- 1. Add columns to students table
ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS preferred_incoming_shift_id TEXT REFERENCES public.shifts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS preferred_outgoing_shift_id TEXT REFERENCES public.shifts(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.students.preferred_incoming_shift_id IS
  'Student prefers an earlier incoming shift than the teacher-assigned one. Must start before the class default.';
COMMENT ON COLUMN public.students.preferred_outgoing_shift_id IS
  'Student prefers a later outgoing shift than the teacher-assigned one. Must start after the class default.';

-- 2. Index for fast lookups during boarding chart tick
CREATE INDEX IF NOT EXISTS idx_students_shift_prefs
  ON public.students (preferred_incoming_shift_id, preferred_outgoing_shift_id)
  WHERE preferred_incoming_shift_id IS NOT NULL OR preferred_outgoing_shift_id IS NOT NULL;

-- 3. Update boarding_chart_tick to also create reservations on the student's preferred shifts.
--    The existing INSERT uses css.incoming_shift_id / css.outgoing_shift_id.
--    We add a second INSERT that handles the preferred shifts.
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
           COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) AS stop_id,
           COALESCE(sf.primary_route_id,
                    (SELECT rs.route_id FROM route_stops rs
                      WHERE rs.stop_id = COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) LIMIT 1)) AS route_id
    FROM students_full sf
    WHERE NOT COALESCE(sf.transport_access_suspended, false)
      AND (sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
      AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day)
  ) s ON s.route_id = t.route_id AND s.stop_id IS NOT NULL
  JOIN class_shift_schedules css
    ON css.class_id = s.class_id AND css.day_of_week = v_dow AND NOT css.is_today_off
   AND t.shift_id IN (css.incoming_shift_id, css.outgoing_shift_id)
  LEFT JOIN LATERAL (SELECT st.id FROM stops st WHERE st.name ILIKE '%campus%' ORDER BY st.id LIMIT 1) cs ON true
  WHERE t.trip_date = v_day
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
           COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) AS stop_id,
           COALESCE(sf.primary_route_id,
                    (SELECT rs.route_id FROM route_stops rs
                      WHERE rs.stop_id = COALESCE(sf.auto_assigned_stop_id, sf.primary_stop_id) LIMIT 1)) AS route_id
    FROM students_full sf
    WHERE NOT COALESCE(sf.transport_access_suspended, false)
      AND (sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
      AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= v_day)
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
                            'absent', v_absent, 'flagged', v_flagged, 'released', v_released, 'locked', v_locked);
END;
$$;

REVOKE ALL ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) TO service_role;

