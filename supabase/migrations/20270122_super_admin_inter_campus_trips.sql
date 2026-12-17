-- Retire Campus-to-Campus and Special shifts from Transport Admin, and add
-- Super Admin occasional Inter-Campus Trips with full trigger, cron, and RPC support.
-- Target: production Supabase project zdjooiztjzmbiwaknfir.
-- Re-run safe.

BEGIN;

-- ─── 1. Retire legacy CAMPUS_TO_CAMPUS and is_special shifts cleanly ───────────
DO $$
DECLARE
  v_retired_ids TEXT[];
BEGIN
  SELECT COALESCE(array_agg(id), '{}')
    INTO v_retired_ids
    FROM public.shifts
   WHERE direction = 'CAMPUS_TO_CAMPUS'
      OR COALESCE(is_special, false) = true;

  IF array_length(v_retired_ids, 1) IS NOT NULL THEN
    UPDATE public.shifts
       SET is_active = false,
           pending_change = NULL,
           pending_from = NULL
     WHERE id = ANY (v_retired_ids);

    UPDATE public.students
       SET preferred_incoming_shift_id = NULL
     WHERE preferred_incoming_shift_id = ANY (v_retired_ids);

    UPDATE public.students
       SET preferred_outgoing_shift_id = NULL
     WHERE preferred_outgoing_shift_id = ANY (v_retired_ids);

    UPDATE public.teacher_rides
       SET incoming_shift_id = NULL
     WHERE incoming_shift_id = ANY (v_retired_ids);

    UPDATE public.teacher_rides
       SET outgoing_shift_id = NULL
     WHERE outgoing_shift_id = ANY (v_retired_ids);

    UPDATE public.class_shift_schedules
       SET incoming_shift_id = NULL
     WHERE incoming_shift_id = ANY (v_retired_ids);

    UPDATE public.class_shift_schedules
       SET outgoing_shift_id = NULL
     WHERE outgoing_shift_id = ANY (v_retired_ids);
  END IF;

  IF to_regclass('public.special_shift_allocations') IS NOT NULL THEN
    UPDATE public.special_shift_allocations
       SET status = 'REJECTED',
           decision_reason = 'Retired: replaced by Super Admin inter-campus trips',
           decided_at = now()
     WHERE status = 'PENDING';
  END IF;
END $$;

-- ─── 2. Extend trips for standalone ad-hoc Inter-Campus runs ──────────────────
ALTER TABLE public.trips ALTER COLUMN shift_id DROP NOT NULL;

ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS trip_kind TEXT NOT NULL DEFAULT 'REGULAR',
  ADD COLUMN IF NOT EXISTS origin_campus_id TEXT,
  ADD COLUMN IF NOT EXISTS destination_campus_id TEXT,
  ADD COLUMN IF NOT EXISTS departure_time TIME,
  ADD COLUMN IF NOT EXISTS arrival_time TIME,
  ADD COLUMN IF NOT EXISTS title TEXT,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS return_trip_id TEXT,
  ADD COLUMN IF NOT EXISTS created_by TEXT;

UPDATE public.trips t
   SET trip_kind = CASE
         WHEN sub.route_kind = 'INTER_CAMPUS' THEN 'INTER_CAMPUS'
         WHEN COALESCE(t.is_special, false) THEN 'SPECIAL'
         ELSE 'REGULAR'
       END,
       origin_campus_id = CASE
         WHEN sub.route_kind = 'INTER_CAMPUS' THEN COALESCE(t.origin_campus_id, sub.origin_campus_id, sub.campus_id)
         ELSE t.origin_campus_id
       END,
       destination_campus_id = CASE
         WHEN sub.route_kind = 'INTER_CAMPUS' THEN COALESCE(t.destination_campus_id, sub.destination_campus_id)
         ELSE t.destination_campus_id
       END,
       departure_time = COALESCE(t.departure_time, sub.start_time),
       arrival_time = CASE
         WHEN COALESCE(t.arrival_time, sub.end_time, CASE WHEN sub.start_time IS NOT NULL AND sub.start_time < TIME '22:30:00' THEN sub.start_time + interval '90 minutes' ELSE NULL END)
              > COALESCE(t.departure_time, sub.start_time)
         THEN COALESCE(t.arrival_time, sub.end_time, CASE WHEN sub.start_time IS NOT NULL AND sub.start_time < TIME '22:30:00' THEN sub.start_time + interval '90 minutes' ELSE NULL END)
         ELSE NULL
       END
  FROM (
    SELECT tr.id AS tid,
           r.route_kind,
           r.origin_campus_id,
           r.destination_campus_id,
           r.campus_id,
           sh.start_time,
           sh.end_time
      FROM public.trips tr
      JOIN public.routes r ON r.id = tr.route_id
      LEFT JOIN public.shifts sh ON sh.id = tr.shift_id
     WHERE r.route_kind = 'INTER_CAMPUS' OR COALESCE(tr.is_special, false) = true
  ) sub
 WHERE t.id = sub.tid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trips_origin_campus') THEN
    ALTER TABLE public.trips ADD CONSTRAINT fk_trips_origin_campus FOREIGN KEY (origin_campus_id) REFERENCES public.campuses(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trips_destination_campus') THEN
    ALTER TABLE public.trips ADD CONSTRAINT fk_trips_destination_campus FOREIGN KEY (destination_campus_id) REFERENCES public.campuses(id) ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trips_return_trip') THEN
    ALTER TABLE public.trips ADD CONSTRAINT fk_trips_return_trip FOREIGN KEY (return_trip_id) REFERENCES public.trips(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_trips_created_by') THEN
    ALTER TABLE public.trips ADD CONSTRAINT fk_trips_created_by FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;
  END IF;
END $$;

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_trip_kind_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_trip_kind_check
  CHECK (trip_kind IN ('REGULAR', 'SPECIAL', 'INTER_CAMPUS'));

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_inter_campus_pair_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_inter_campus_pair_check
  CHECK (trip_kind <> 'INTER_CAMPUS' OR origin_campus_id IS NULL OR destination_campus_id IS NULL OR origin_campus_id <> destination_campus_id);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_inter_campus_times_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_inter_campus_times_check
  CHECK (departure_time IS NULL OR arrival_time IS NULL OR arrival_time > departure_time);

CREATE INDEX IF NOT EXISTS idx_trips_kind_date ON public.trips (trip_kind, trip_date);
CREATE INDEX IF NOT EXISTS idx_trips_origin_dest_date ON public.trips (origin_campus_id, destination_campus_id, trip_date)
  WHERE trip_kind = 'INTER_CAMPUS';

-- ─── 3. Allow nullable shift_id on reservations & run plans ─────────────────
ALTER TABLE public.bus_reservations ALTER COLUMN shift_id DROP NOT NULL;
ALTER TABLE public.teacher_reservations ALTER COLUMN shift_id DROP NOT NULL;
ALTER TABLE public.dynamic_route_plans ALTER COLUMN shift_id DROP NOT NULL;

ALTER TABLE public.bus_reservations DROP CONSTRAINT IF EXISTS bus_reservations_shift_or_trip_check;
ALTER TABLE public.bus_reservations ADD CONSTRAINT bus_reservations_shift_or_trip_check
  CHECK (shift_id IS NOT NULL OR trip_id IS NOT NULL);

ALTER TABLE public.teacher_reservations DROP CONSTRAINT IF EXISTS teacher_reservations_shift_or_trip_check;
ALTER TABLE public.teacher_reservations ADD CONSTRAINT teacher_reservations_shift_or_trip_check
  CHECK (shift_id IS NOT NULL OR trip_id IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_res_adhoc_student_trip
  ON public.bus_reservations (student_id, trip_id)
  WHERE shift_id IS NULL AND trip_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_res_adhoc_user_trip
  ON public.teacher_reservations (user_id, trip_id)
  WHERE shift_id IS NULL AND trip_id IS NOT NULL;

DO $$
DECLARE
  v_vals TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_reservations_assigned_by_check' AND conrelid = 'public.bus_reservations'::regclass) THEN
    SELECT string_agg(DISTINCT quote_literal(v), ',') INTO v_vals FROM (
      SELECT unnest(ARRAY[
        'AI_AUTO', 'MANAGER_OVERRIDE', 'SWITCH_APPROVED', 'MANUAL',
        'LEAVE_EARLY', 'SHIFT_PREF', 'PAID_RIDE', 'SUPER_ADMIN_INTER_CAMPUS'
      ]) AS v
      UNION
      SELECT DISTINCT assigned_by AS v FROM public.bus_reservations WHERE assigned_by IS NOT NULL
    ) q;
    ALTER TABLE public.bus_reservations DROP CONSTRAINT bus_reservations_assigned_by_check;
    EXECUTE format('ALTER TABLE public.bus_reservations ADD CONSTRAINT bus_reservations_assigned_by_check CHECK (assigned_by IN (%s))', v_vals);
  END IF;
END $$;

-- ─── 4. Overlap & Dispatch Safeguards (include ad-hoc INTER_CAMPUS times) ───
CREATE OR REPLACE FUNCTION public._dispatch_overlaps_window(
  p_date DATE,
  p_trip_id TEXT,
  p_start TIME,
  p_end TIME,
  p_column TEXT,
  p_value TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_hit TEXT;
  v_end TIME := COALESCE(p_end, p_start + interval '90 minutes');
BEGIN
  IF p_value IS NULL OR p_value = '' OR p_start IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_column NOT IN ('bus_id', 'driver_id', 'conductor_id') THEN
    RAISE EXCEPTION 'Invalid dispatch overlap column: %', p_column;
  END IF;
  EXECUTE format(
    'SELECT COALESCE(NULLIF(t.title, ''''), sh.name, ''another run'')
       FROM trips t
       LEFT JOIN shifts sh ON sh.id = t.shift_id
      WHERE t.trip_date = $1
        AND t.id::text <> COALESCE($2, '''')
        AND t.status::text NOT IN (''CANCELLED'', ''COMPLETED'')
        AND t.%I::text = $3
        AND COALESCE(sh.start_time, t.departure_time) IS NOT NULL
        AND COALESCE(sh.start_time, t.departure_time) < $5 + interval ''20 minutes''
        AND $4 < COALESCE(sh.end_time, t.arrival_time, COALESCE(sh.start_time, t.departure_time) + interval ''90 minutes'') + interval ''20 minutes''
      LIMIT 1',
    p_column
  ) INTO v_hit USING p_date, p_trip_id, p_value, p_start, v_end;
  RETURN v_hit;
END;
$$;

CREATE OR REPLACE FUNCTION public._dispatch_overlaps(p_date DATE, p_trip_id TEXT, p_shift_id TEXT, p_column TEXT, p_value TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_start TIME;
  v_end TIME;
BEGIN
  IF p_value IS NULL OR p_value = '' THEN RETURN NULL; END IF;
  IF NULLIF(p_shift_id, '') IS NOT NULL THEN
    SELECT start_time, COALESCE(end_time, start_time + interval '90 minutes')
      INTO v_start, v_end
      FROM shifts WHERE id::text = p_shift_id;
  END IF;
  IF v_start IS NULL AND NULLIF(p_trip_id, '') IS NOT NULL THEN
    SELECT departure_time, COALESCE(arrival_time, departure_time + interval '90 minutes')
      INTO v_start, v_end
      FROM trips WHERE id::text = p_trip_id;
  END IF;
  RETURN _dispatch_overlaps_window(p_date, p_trip_id, v_start, v_end, p_column, p_value);
END;
$$;

-- Protect Super Admin INTER_CAMPUS trips from single-campus manager edits/cancellation.
CREATE OR REPLACE FUNCTION public.manager_update_run(
  p_trip_id TEXT, p_bus_id INTEGER, p_driver_id TEXT, p_conductor_id TEXT, p_actor TEXT, p_actor_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD; v_hit TEXT; v_released INT := 0;
BEGIN
  SELECT * INTO t FROM trips WHERE id::text = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Run not found.'); END IF;
  IF COALESCE(t.trip_kind, 'REGULAR') = 'INTER_CAMPUS' AND COALESCE(p_actor_role, '') <> 'super_admin' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Inter-campus trips are managed by Super Admin.');
  END IF;
  IF t.status::text IN ('COMPLETED', 'CANCELLED') THEN RETURN jsonb_build_object('ok', false, 'error', 'This run has ended.'); END IF;

  IF p_driver_id IS NOT NULL AND p_driver_id <> '' AND NOT EXISTS (SELECT 1 FROM staff WHERE id::text = p_driver_id AND role = 'driver' AND COALESCE(is_active, true)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only an active driver can drive.');
  END IF;
  IF p_conductor_id IS NOT NULL AND p_conductor_id <> '' AND NOT EXISTS (SELECT 1 FROM staff WHERE id::text = p_conductor_id AND role IN ('conductor', 'driver') AND COALESCE(is_active, true)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only an active conductor (or driver) can be the conductor.');
  END IF;
  IF p_driver_id IS NOT NULL AND p_driver_id <> '' AND p_driver_id = p_conductor_id THEN
    RETURN jsonb_build_object('ok', false, 'error', 'The driver and the conductor must be different people.');
  END IF;

  v_hit := _dispatch_overlaps(t.trip_date, p_trip_id, t.shift_id::text, 'bus_id', p_bus_id::text);
  IF v_hit IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', format('That bus is already on %s at that time.', v_hit)); END IF;
  v_hit := _dispatch_overlaps(t.trip_date, p_trip_id, t.shift_id::text, 'driver_id', p_driver_id);
  IF v_hit IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', format('That driver is already on %s at that time.', v_hit)); END IF;
  v_hit := _dispatch_overlaps(t.trip_date, p_trip_id, t.shift_id::text, 'conductor_id', p_conductor_id);
  IF v_hit IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'error', format('That conductor is already on %s at that time.', v_hit)); END IF;

  IF p_bus_id IS DISTINCT FROM t.bus_id THEN
    IF t.status::text = 'IN_PROGRESS' THEN RETURN jsonb_build_object('ok', false, 'error', 'Change the bus before the run starts.'); END IF;
    UPDATE bus_reservations SET bus_id = p_bus_id, chosen_seat = CASE WHEN status = 'BOARDED' THEN chosen_seat ELSE NULL END
     WHERE trip_id::text = p_trip_id AND status NOT IN ('CANCELLED');
    GET DIAGNOSTICS v_released = ROW_COUNT;
    UPDATE teacher_reservations SET bus_id = p_bus_id, chosen_seat = CASE WHEN status = 'BOARDED' THEN chosen_seat ELSE NULL END
     WHERE trip_id = p_trip_id AND status <> 'CANCELLED';
  END IF;

  UPDATE trips SET bus_id = p_bus_id,
                   driver_id = NULLIF(p_driver_id, ''),
                   conductor_id = NULLIF(p_conductor_id, '')
   WHERE id::text = p_trip_id;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value, reason)
  VALUES (p_actor, p_actor_role, 'RUN_UPDATED', 'Trip', p_trip_id,
          jsonb_build_object('bus_id', t.bus_id, 'driver_id', t.driver_id, 'conductor_id', t.conductor_id),
          jsonb_build_object('bus_id', p_bus_id, 'driver_id', p_driver_id, 'conductor_id', p_conductor_id),
          'Bus / crew changed by transport manager');
  RETURN jsonb_build_object('ok', true, 'reseated', v_released);
END;
$$;

CREATE OR REPLACE FUNCTION public.manager_cancel_run(p_trip_id TEXT, p_reason TEXT, p_actor TEXT, p_actor_role TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD; v_released INT := 0;
BEGIN
  SELECT * INTO t FROM trips WHERE id::text = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Run not found.'); END IF;
  IF COALESCE(t.trip_kind, 'REGULAR') = 'INTER_CAMPUS' AND COALESCE(p_actor_role, '') <> 'super_admin' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Inter-campus trips are managed by Super Admin.');
  END IF;
  IF t.status::text <> 'SCHEDULED' AND t.status::text <> 'DELAYED' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Only a run that has not started can be cancelled.');
  END IF;
  UPDATE trips SET status = 'CANCELLED' WHERE id::text = p_trip_id;
  UPDATE bus_reservations SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'RUN_CANCELLED', chosen_seat = NULL
   WHERE trip_id::text = p_trip_id AND status NOT IN ('CANCELLED', 'BOARDED');
  GET DIAGNOSTICS v_released = ROW_COUNT;
  UPDATE teacher_reservations SET status = 'CANCELLED', chosen_seat = NULL WHERE trip_id = p_trip_id AND status = 'ASSIGNED';
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
  VALUES (p_actor, p_actor_role, 'RUN_CANCELLED', 'Trip', p_trip_id, COALESCE(NULLIF(p_reason, ''), 'Cancelled by transport manager'));
  RETURN jsonb_build_object('ok', true, 'released', v_released);
END;
$$;

-- ─── 5. Update notifications, wallet guard, crons & run-plan builder ──────────
CREATE OR REPLACE FUNCTION public._ride_label(p_trip_id TEXT, p_stop_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT concat_ws(' · ',
           CASE WHEN b.bus_number IS NOT NULL THEN 'Bus ' || b.bus_number ELSE 'Bus not assigned yet' END,
           COALESCE(NULLIF(sh.name, ''), NULLIF(t.title, ''), CASE WHEN t.trip_kind = 'INTER_CAMPUS' THEN 'Inter-campus shuttle' END),
           NULLIF(r.name, ''),
           CASE WHEN COALESCE(sh.start_time, t.departure_time) IS NOT NULL THEN
             concat('leaves ', COALESCE(st.name || ' ', ''), 'at ',
                    to_char(COALESCE(sh.start_time, t.departure_time) + make_interval(mins => COALESCE(rs.arrival_offset_minutes, 0)), 'HH12:MI AM'))
           END)
  FROM trips t
  LEFT JOIN buses b ON b.id = t.bus_id
  LEFT JOIN shifts sh ON sh.id = t.shift_id
  LEFT JOIN routes r ON r.id = t.route_id
  LEFT JOIN stops st ON st.id = p_stop_id
  LEFT JOIN LATERAL (
    SELECT x.arrival_offset_minutes FROM route_stops x
     WHERE x.route_id = t.route_id AND x.stop_id = p_stop_id
     ORDER BY x.stop_order LIMIT 1
  ) rs ON true
  WHERE t.id = p_trip_id;
$$;

-- Skip per-trip wallet holds/charges for Super Admin institutional inter-campus shuttles.
CREATE OR REPLACE FUNCTION public.trg_fare_hold()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IN ('CANCELLED', 'SWITCHED') THEN RETURN NEW; END IF;
  IF NEW.assigned_by = 'SUPER_ADMIN_INTER_CAMPUS'
     OR (NEW.trip_id IS NOT NULL AND EXISTS (SELECT 1 FROM trips t WHERE t.id = NEW.trip_id AND t.trip_kind = 'INTER_CAMPUS')) THEN
    RETURN NEW;
  END IF;
  IF NOT student_pays_per_trip(NEW.student_id) THEN RETURN NEW; END IF;
  PERFORM _fare_open(NEW);
  RETURN NEW;
END;
$$;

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
  -- 1a. Provisional chart for today's regular commuter trips.
  INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
  SELECT DISTINCT ON (s.id, t.shift_id)
         s.id, t.id, t.bus_id,
         CASE WHEN sh.direction = 'CAMPUS_TO_HOME' THEN COALESCE(cs.id, s.stop_id) ELSE s.stop_id END,
         t.shift_id, v_day, 'AI_AUTO', 'ASSIGNED'
  FROM trips t
  JOIN shifts sh ON sh.id = t.shift_id AND sh.is_active AND NOT COALESCE(sh.is_special, false) AND sh.direction <> 'CAMPUS_TO_CAMPUS'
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
    AND COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS'
    AND (s.has_pass OR (SELECT f.fare_paise FROM ride_fare(s.id, t.route_id::text) f) IS NOT NULL)
    AND t.status <> 'CANCELLED'
    AND NOT COALESCE(t.manifest_locked, false)
    AND t.bus_id IS NOT NULL
    AND sh.start_time IS NOT NULL
    AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
  ORDER BY s.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_provisional = ROW_COUNT;

  -- 1b. Preferred-shift chart for students who chose another active regular shift.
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
    SELECT unnest(ARRAY[st.preferred_incoming_shift_id, st.preferred_outgoing_shift_id]) AS pref_shift_id
  ) pref
  JOIN shifts psh ON psh.id = pref.pref_shift_id AND psh.is_active AND NOT COALESCE(psh.is_special, false) AND psh.direction <> 'CAMPUS_TO_CAMPUS'
  JOIN shifts css_sh ON css_sh.id = CASE
    WHEN psh.direction = 'HOME_TO_CAMPUS' THEN css.incoming_shift_id
    WHEN psh.direction = 'CAMPUS_TO_HOME' THEN css.outgoing_shift_id
  END
  JOIN trips t ON t.route_id = stu.route_id AND t.shift_id = pref.pref_shift_id
           AND COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS'
           AND t.trip_date = v_day AND t.status <> 'CANCELLED'
           AND NOT COALESCE(t.manifest_locked, false) AND t.bus_id IS NOT NULL
  JOIN shifts sh ON sh.id = t.shift_id
  LEFT JOIN LATERAL (SELECT stp.id FROM stops stp WHERE stp.name ILIKE '%campus%' ORDER BY stp.id LIMIT 1) cs ON true
  WHERE pref.pref_shift_id IS NOT NULL
    AND (stu.has_pass OR (SELECT f.fare_paise FROM ride_fare(stu.id, t.route_id::text) f) IS NOT NULL)
    AND pref.pref_shift_id NOT IN (COALESCE(css.incoming_shift_id, ''), COALESCE(css.outgoing_shift_id, ''))
    AND CASE
      WHEN psh.direction = 'HOME_TO_CAMPUS' THEN psh.start_time < css_sh.start_time
      WHEN psh.direction = 'CAMPUS_TO_HOME' THEN psh.start_time > css_sh.start_time
      ELSE false
    END
    AND sh.start_time IS NOT NULL
    AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
  ORDER BY stu.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_pref_provisional = ROW_COUNT;

  v_provisional := v_provisional + v_pref_provisional;

  -- 2. Mark unboarded students ABSENT after shift or inter-campus trip end time.
  UPDATE bus_reservations r
     SET status = 'ABSENT'
    FROM (
      SELECT br.id AS res_id,
             COALESCE(sh.end_time, t.arrival_time) AS eff_end
        FROM bus_reservations br
        LEFT JOIN trips t ON t.id = br.trip_id
        LEFT JOIN shifts sh ON sh.id = COALESCE(br.shift_id, t.shift_id)
       WHERE br.status IN ('ASSIGNED', 'SEAT_SELECTED')
         AND br.boarded_at IS NULL
    ) x
   WHERE r.id = x.res_id
     AND (r.reservation_date < v_day OR (r.reservation_date = v_day AND x.eff_end IS NOT NULL AND x.eff_end <= v_time));
  GET DIAGNOSTICS v_absent = ROW_COUNT;

  -- 2b. Close finished trips (including ad-hoc INTER_CAMPUS trips without a recurring shift).
  UPDATE trips t
     SET status = 'COMPLETED',
         completed_at = COALESCE(t.completed_at, p_now),
         ended_by = COALESCE(t.ended_by, 'AUTO_SCHEDULE')
    FROM (
      SELECT tr.id AS tid,
             COALESCE(sh.start_time, tr.departure_time) AS eff_start,
             COALESCE(sh.end_time, tr.arrival_time) AS eff_end
        FROM trips tr
        LEFT JOIN shifts sh ON sh.id = tr.shift_id
       WHERE tr.status IN ('SCHEDULED', 'DELAYED', 'IN_PROGRESS')
    ) x
   WHERE t.id = x.tid
     AND (
       t.trip_date < v_day
       OR (
         t.trip_date = v_day
         AND x.eff_end IS NOT NULL
         AND (x.eff_start IS NULL OR x.eff_end > x.eff_start)
         AND (
           (t.status IN ('SCHEDULED', 'DELAYED') AND (t.trip_date + x.eff_end) <= v_local)
           OR (t.status = 'IN_PROGRESS' AND (t.trip_date + x.eff_end + interval '90 minutes') <= v_local)
         )
       )
     );
  GET DIAGNOSTICS v_closed_trips = ROW_COUNT;

  -- 3. Absent on incoming morning commute -> outgoing seat requires confirmation.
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

  -- 4. Lock boarding charts at cutoff (for both regular shifts and ad-hoc inter-campus runs).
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
    FROM (
      SELECT tr.id AS tid,
             COALESCE(sh.start_time, tr.departure_time) AS eff_start,
             COALESCE(sh.booking_cutoff_minutes, 30) AS eff_cutoff
        FROM trips tr
        LEFT JOIN shifts sh ON sh.id = tr.shift_id
       WHERE tr.trip_date = v_day
         AND NOT COALESCE(tr.manifest_locked, false)
         AND tr.status <> 'CANCELLED'
    ) x
   WHERE t.id = x.tid
     AND x.eff_start IS NOT NULL
     AND x.eff_start > make_interval(mins => x.eff_cutoff)::time
     AND v_time >= x.eff_start - make_interval(mins => x.eff_cutoff);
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

CREATE OR REPLACE FUNCTION public.teacher_chart_tick(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '15s'
AS $$
DECLARE
  v_local TIMESTAMP := p_now AT TIME ZONE 'Asia/Kolkata';
  v_day DATE := v_local::date;
  v_time TIME := v_local::time;
  v_dow TEXT := to_char(v_local::date, 'FMDAY');
  v_added INT := 0;
  v_absent INT := 0;
BEGIN
  -- 1. Add teachers to today's active regular commuter trips.
  INSERT INTO teacher_reservations (user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id)
  SELECT DISTINCT ON (tr.user_id, t.shift_id)
         tr.user_id, t.id, t.bus_id, t.shift_id, v_day, tr.stop_id
  FROM teacher_rides tr
  JOIN trips t ON t.route_id = tr.route_id
              AND t.shift_id IN (tr.incoming_shift_id, tr.outgoing_shift_id)
              AND COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS'
  JOIN shifts sh ON sh.id = t.shift_id AND sh.is_active AND NOT COALESCE(sh.is_special, false)
  WHERE tr.is_active
    AND v_dow = ANY (tr.days)
    AND t.trip_date = v_day
    AND t.status <> 'CANCELLED'
    AND t.bus_id IS NOT NULL
    AND NOT COALESCE(t.manifest_locked, false)
    AND sh.start_time IS NOT NULL
    AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
  ORDER BY tr.user_id, t.shift_id, t.id
  ON CONFLICT (user_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  -- 2. After shift/trip end, unboarded teachers are ABSENT (including ad-hoc INTER_CAMPUS trips).
  UPDATE teacher_reservations r
     SET status = 'ABSENT'
    FROM (
      SELECT tr.id AS res_id,
             COALESCE(sh.end_time, t.arrival_time) AS eff_end
        FROM teacher_reservations tr
        LEFT JOIN trips t ON t.id = tr.trip_id
        LEFT JOIN shifts sh ON sh.id = COALESCE(tr.shift_id, t.shift_id)
       WHERE tr.status = 'ASSIGNED'
    ) x
   WHERE r.id = x.res_id
     AND (r.reservation_date < v_day OR (r.reservation_date = v_day AND x.eff_end IS NOT NULL AND v_time > x.eff_end));
  GET DIAGNOSTICS v_absent = ROW_COUNT;

  RETURN jsonb_build_object('added', v_added, 'absent', v_absent);
END;
$$;

CREATE OR REPLACE FUNCTION public.build_run_plan(p_trip_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t RECORD; v_dir TEXT; v_seq TEXT[]; v_demand INT[] := '{}'; v_skip TEXT[] := '{}'; v_stop TEXT; v_n INT;
  v_total INT := 0; v_riders INT := 0; v_first TEXT; v_last TEXT; v_id UUID; i INT; v_rider_stops TEXT[];
  v_reverse BOOLEAN;
BEGIN
  SELECT tr.id, tr.trip_date, tr.shift_id, tr.bus_id, tr.route_id, tr.status, tr.trip_kind,
         tr.origin_campus_id AS trip_origin, tr.destination_campus_id AS trip_dest,
         sh.direction AS shift_dir, r.route_kind, r.origin_campus_id AS route_origin, r.destination_campus_id AS route_dest,
         r.total_distance_km, r.estimated_duration_mins
    INTO t
    FROM trips tr LEFT JOIN shifts sh ON sh.id = tr.shift_id LEFT JOIN routes r ON r.id = tr.route_id
   WHERE tr.id = p_trip_id;
  IF NOT FOUND OR t.route_id IS NULL OR t.bus_id IS NULL THEN RETURN NULL; END IF;
  IF t.shift_id IS NULL AND COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS' THEN RETURN NULL; END IF;

  v_dir := COALESCE(
    NULLIF(t.shift_dir, ''),
    CASE WHEN COALESCE(t.trip_kind, '') = 'INTER_CAMPUS' OR COALESCE(t.route_kind, 'COMMUTER') = 'INTER_CAMPUS'
         THEN 'CAMPUS_TO_CAMPUS' ELSE 'HOME_TO_CAMPUS' END
  );
  IF v_dir NOT IN ('HOME_TO_CAMPUS', 'CAMPUS_TO_HOME', 'CAMPUS_TO_CAMPUS') THEN v_dir := 'HOME_TO_CAMPUS'; END IF;

  v_reverse := (v_dir = 'CAMPUS_TO_HOME' AND COALESCE(t.route_kind, 'COMMUTER') = 'COMMUTER')
            OR (COALESCE(t.trip_kind, '') = 'INTER_CAMPUS' AND t.trip_origin IS NOT NULL AND t.route_origin IS NOT NULL
                AND t.trip_origin = t.route_dest AND t.trip_dest = t.route_origin);

  IF v_reverse THEN
    SELECT array_agg(rs.stop_id ORDER BY rs.stop_order DESC)
      INTO v_seq
      FROM route_stops rs
     WHERE rs.route_id = t.route_id AND rs.stop_id IS NOT NULL;
  ELSE
    SELECT array_agg(rs.stop_id ORDER BY rs.stop_order ASC)
      INTO v_seq
      FROM route_stops rs
     WHERE rs.route_id = t.route_id AND rs.stop_id IS NOT NULL;
  END IF;
  IF v_seq IS NULL OR array_length(v_seq, 1) IS NULL THEN RETURN NULL; END IF;
  v_first := v_seq[1];
  v_last := v_seq[array_length(v_seq, 1)];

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
$function$;

-- ─── 6. Super Admin Atomic RPCs for Occasional Inter-Campus Trips ─────────────
CREATE OR REPLACE FUNCTION public._insert_one_inter_campus_leg(
  p_leg JSONB,
  p_return_trip_id TEXT,
  p_actor_id TEXT,
  p_actor_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip_id TEXT := NULLIF(trim(COALESCE(p_leg->>'tripId', '')), '');
  v_trip_code TEXT := NULLIF(trim(COALESCE(p_leg->>'tripCode', '')), '');
  v_title TEXT := NULLIF(trim(COALESCE(p_leg->>'title', '')), '');
  v_notes TEXT := NULLIF(trim(COALESCE(p_leg->>'notes', '')), '');
  v_date DATE := (p_leg->>'tripDate')::date;
  v_dep TIME := (p_leg->>'departureTime')::time;
  v_arr TIME := (p_leg->>'arrivalTime')::time;
  v_orig TEXT := NULLIF(trim(COALESCE(p_leg->>'originCampusId', '')), '');
  v_dest TEXT := NULLIF(trim(COALESCE(p_leg->>'destinationCampusId', '')), '');
  v_route_id TEXT := NULLIF(trim(COALESCE(p_leg->>'routeId', '')), '');
  v_bus_id BIGINT := (p_leg->>'busId')::bigint;
  v_driver_id TEXT := NULLIF(trim(COALESCE(p_leg->>'driverId', '')), '');
  v_conductor_id TEXT := NULLIF(trim(COALESCE(p_leg->>'conductorId', '')), '');
  v_stop_id TEXT := NULLIF(trim(COALESCE(p_leg->>'boardingStopId', '')), '');
  v_student_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_leg->'studentIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');
  v_teacher_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_leg->'teacherIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');
  v_bus RECORD;
  v_total INT := COALESCE(array_length(v_student_ids, 1), 0) + COALESCE(array_length(v_teacher_ids, 1), 0);
  v_hit TEXT;
  v_count INT;
BEGIN
  IF v_trip_id IS NULL OR v_trip_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Trip id and code are required.');
  END IF;
  IF v_orig IS NULL OR v_dest IS NULL OR v_orig = v_dest THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Origin and destination campuses must differ.');
  END IF;
  IF v_date IS NULL OR v_dep IS NULL OR v_arr IS NULL OR v_arr <= v_dep THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Invalid trip date or time window.');
  END IF;
  IF v_total < 1 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Assign at least one student or teacher.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM routes WHERE id = v_route_id AND COALESCE(is_active, true)) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Allocated route is missing or inactive.');
  END IF;
  IF v_stop_id IS NULL OR NOT EXISTS (SELECT 1 FROM stops WHERE id = v_stop_id) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Origin boarding stop is missing.');
  END IF;

  SELECT id, bus_number, capacity, status INTO v_bus FROM buses WHERE id = v_bus_id FOR UPDATE;
  IF NOT FOUND OR COALESCE(v_bus.status, 'ACTIVE') <> 'ACTIVE' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'BUS_UNAVAILABLE', 'error', 'Allocated bus is not active.');
  END IF;
  IF COALESCE(v_bus.capacity, 0) < v_total THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'CAPACITY_EXCEEDED',
      'error', format('Bus %s has %s seats, which cannot fit %s assigned riders.', v_bus.bus_number, COALESCE(v_bus.capacity, 0), v_total));
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('ic_bus:' || v_bus_id::text || ':' || v_date::text));
  v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, v_arr, 'bus_id', v_bus_id::text);
  IF v_hit IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'BUS_CONFLICT',
      'error', format('Bus %s overlaps with %s at that time.', v_bus.bus_number, v_hit));
  END IF;
  IF v_driver_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM staff WHERE id = v_driver_id AND role = 'driver' AND COALESCE(is_active, true)) THEN
      v_driver_id := NULL;
    ELSE
      v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, v_arr, 'driver_id', v_driver_id);
      IF v_hit IS NOT NULL THEN v_driver_id := NULL; END IF;
    END IF;
  END IF;
  IF v_conductor_id IS NOT NULL THEN
    IF v_conductor_id = v_driver_id OR NOT EXISTS (SELECT 1 FROM staff WHERE id = v_conductor_id AND role IN ('conductor', 'driver') AND COALESCE(is_active, true)) THEN
      v_conductor_id := NULL;
    ELSE
      v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, v_arr, 'conductor_id', v_conductor_id);
      IF v_hit IS NOT NULL THEN v_conductor_id := NULL; END IF;
    END IF;
  END IF;

  IF COALESCE(array_length(v_student_ids, 1), 0) > 0 THEN
    SELECT count(*) INTO v_count FROM students WHERE id = ANY (v_student_ids);
    IF v_count <> array_length(v_student_ids, 1) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'One or more selected students no longer exist.');
    END IF;
  END IF;
  IF COALESCE(array_length(v_teacher_ids, 1), 0) > 0 THEN
    SELECT count(*) INTO v_count FROM users WHERE id = ANY (v_teacher_ids) AND role = 'teacher';
    IF v_count <> array_length(v_teacher_ids, 1) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'One or more selected teachers are invalid.');
    END IF;
  END IF;

  INSERT INTO trips (
    id, trip_code, route_id, bus_id, shift_id, driver_id, conductor_id,
    trip_date, status, is_special, trip_kind,
    origin_campus_id, destination_campus_id, departure_time, arrival_time,
    title, notes, return_trip_id, created_by, delay_minutes, manifest_locked, current_stop_index
  ) VALUES (
    v_trip_id, v_trip_code, v_route_id, v_bus_id, NULL, v_driver_id, v_conductor_id,
    v_date, 'SCHEDULED', true, 'INTER_CAMPUS',
    v_orig, v_dest, v_dep, v_arr,
    v_title, v_notes, p_return_trip_id, p_actor_id, 0, false, 0
  );

  IF COALESCE(array_length(v_student_ids, 1), 0) > 0 THEN
    INSERT INTO bus_reservations (
      student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status
    )
    SELECT sid, v_trip_id, v_bus_id, v_stop_id, NULL, v_date, 'SUPER_ADMIN_INTER_CAMPUS', 'ASSIGNED'
      FROM unnest(v_student_ids) sid;
  END IF;

  IF COALESCE(array_length(v_teacher_ids, 1), 0) > 0 THEN
    INSERT INTO teacher_reservations (
      user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, status
    )
    SELECT tid, v_trip_id, v_bus_id, NULL, v_date, v_stop_id, 'ASSIGNED'
      FROM unnest(v_teacher_ids) tid;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor_id, p_actor_role, 'INTER_CAMPUS_TRIP_CREATED', 'Trip', v_trip_id,
    jsonb_build_object(
      'originCampusId', v_orig,
      'destinationCampusId', v_dest,
      'routeId', v_route_id,
      'busId', v_bus_id,
      'driverId', v_driver_id,
      'conductorId', v_conductor_id,
      'tripDate', v_date,
      'departureTime', v_dep::text,
      'arrivalTime', v_arr::text,
      'students', COALESCE(array_length(v_student_ids, 1), 0),
      'teachers', COALESCE(array_length(v_teacher_ids, 1), 0)
    ),
    COALESCE(v_title, 'Occasional inter-campus trip scheduled by Super Admin')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'tripId', v_trip_id,
    'busId', v_bus_id,
    'driverId', v_driver_id,
    'conductorId', v_conductor_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.super_admin_create_inter_campus_trip(
  p_outbound JSONB,
  p_return JSONB DEFAULT NULL,
  p_actor_id TEXT DEFAULT NULL,
  p_actor_role TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out JSONB;
  v_ret JSONB := NULL;
  v_ret_id TEXT := NULL;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can schedule inter-campus trips.');
  END IF;

  v_out := _insert_one_inter_campus_leg(p_outbound, NULL, p_actor_id, p_actor_role);
  IF NOT COALESCE((v_out->>'ok')::boolean, false) THEN
    RETURN v_out;
  END IF;

  IF p_return IS NOT NULL AND jsonb_typeof(p_return) = 'object' THEN
    v_ret_id := NULLIF(trim(COALESCE(p_return->>'tripId', '')), '');
    v_ret := _insert_one_inter_campus_leg(p_return, NULL, p_actor_id, p_actor_role);
    IF NOT COALESCE((v_ret->>'ok')::boolean, false) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(v_ret->>'error', 'Could not create return leg');
    END IF;
    UPDATE trips SET return_trip_id = v_ret_id WHERE id = (v_out->>'tripId');
  END IF;

  RETURN jsonb_build_object('ok', true, 'outbound', v_out, 'returnLeg', v_ret);
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE = 'P0001' THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'RETURN_CONFLICT', 'error', SQLERRM);
  END IF;
  RAISE;
END;
$$;

CREATE OR REPLACE FUNCTION public.super_admin_update_inter_campus_riders(
  p_trip_id TEXT,
  p_boarding_stop_id TEXT,
  p_student_ids TEXT[],
  p_teacher_ids TEXT[],
  p_actor_id TEXT,
  p_actor_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD;
  v_bus_cap INT;
  v_sids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_student_ids, '{}')) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');
  v_tids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_teacher_ids, '{}')) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');
  v_total INT := COALESCE(array_length(v_sids, 1), 0) + COALESCE(array_length(v_tids, 1), 0);
  v_count INT;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can update inter-campus riders.');
  END IF;

  SELECT * INTO t FROM trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS' THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Inter-campus trip not found.');
  END IF;
  IF t.status IN ('COMPLETED', 'CANCELLED') THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'This trip has already ended or been cancelled.');
  END IF;
  IF v_total < 1 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'At least one student or teacher must remain on the trip.');
  END IF;

  SELECT capacity INTO v_bus_cap FROM buses WHERE id = t.bus_id;
  IF COALESCE(v_bus_cap, 0) < v_total THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'CAPACITY_EXCEEDED',
      'error', format('Allocated bus has %s seats; remove %s rider(s) or schedule another trip.', COALESCE(v_bus_cap, 0), v_total - COALESCE(v_bus_cap, 0)));
  END IF;

  IF COALESCE(array_length(v_sids, 1), 0) > 0 THEN
    SELECT count(*) INTO v_count FROM students WHERE id = ANY (v_sids);
    IF v_count <> array_length(v_sids, 1) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'One or more students are invalid.');
    END IF;
  END IF;
  IF COALESCE(array_length(v_tids, 1), 0) > 0 THEN
    SELECT count(*) INTO v_count FROM users WHERE id = ANY (v_tids) AND role = 'teacher';
    IF v_count <> array_length(v_tids, 1) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'One or more teachers are invalid.');
    END IF;
  END IF;

  -- Preserve already-boarded riders safely.
  IF EXISTS (
    SELECT 1 FROM bus_reservations
     WHERE trip_id = p_trip_id AND status IN ('BOARDED', 'ALIGHTED', 'COMPLETED')
       AND NOT (student_id = ANY (v_sids))
  ) OR EXISTS (
    SELECT 1 FROM teacher_reservations
     WHERE trip_id = p_trip_id AND status = 'BOARDED'
       AND NOT (user_id = ANY (v_tids))
  ) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Riders who already boarded cannot be removed.');
  END IF;

  UPDATE bus_reservations
     SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'REMOVED_BY_SUPER_ADMIN', chosen_seat = NULL
   WHERE trip_id = p_trip_id
     AND status IN ('ASSIGNED', 'SEAT_SELECTED')
     AND NOT (student_id = ANY (v_sids));

  IF COALESCE(array_length(v_sids, 1), 0) > 0 THEN
    INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
    SELECT sid, p_trip_id, t.bus_id, p_boarding_stop_id, NULL, t.trip_date, 'SUPER_ADMIN_INTER_CAMPUS', 'ASSIGNED'
      FROM unnest(v_sids) sid
    ON CONFLICT (student_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
      SET status = CASE WHEN bus_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE bus_reservations.status END,
          cancelled_at = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancelled_at END,
          cancel_reason = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancel_reason END,
          boarding_stop_id = EXCLUDED.boarding_stop_id;
  END IF;

  UPDATE teacher_reservations
     SET status = 'CANCELLED', chosen_seat = NULL
   WHERE trip_id = p_trip_id
     AND status = 'ASSIGNED'
     AND NOT (user_id = ANY (v_tids));

  IF COALESCE(array_length(v_tids, 1), 0) > 0 THEN
    INSERT INTO teacher_reservations (user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, status)
    SELECT tid, p_trip_id, t.bus_id, NULL, t.trip_date, p_boarding_stop_id, 'ASSIGNED'
      FROM unnest(v_tids) tid
    ON CONFLICT (user_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
      SET status = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE teacher_reservations.status END,
          boarding_stop_id = EXCLUDED.boarding_stop_id;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor_id, p_actor_role, 'INTER_CAMPUS_RIDERS_UPDATED', 'Trip', p_trip_id,
    jsonb_build_object('students', COALESCE(array_length(v_sids, 1), 0), 'teachers', COALESCE(array_length(v_tids, 1), 0)),
    'Inter-campus passenger roster updated by Super Admin'
  );

  RETURN jsonb_build_object('ok', true, 'tripId', p_trip_id, 'busId', t.bus_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.super_admin_cancel_inter_campus_trip(
  p_trip_id TEXT,
  p_reason TEXT,
  p_actor_id TEXT,
  p_actor_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD;
  v_released INT := 0;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can cancel inter-campus trips.');
  END IF;

  SELECT * INTO t FROM trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS' THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Inter-campus trip not found.');
  END IF;
  IF t.status IN ('IN_PROGRESS', 'COMPLETED', 'CANCELLED') THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Only a scheduled trip that has not started can be cancelled.');
  END IF;

  UPDATE trips SET status = 'CANCELLED' WHERE id = p_trip_id;
  UPDATE bus_reservations
     SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'RUN_CANCELLED', chosen_seat = NULL
   WHERE trip_id = p_trip_id AND status NOT IN ('CANCELLED', 'BOARDED', 'ALIGHTED', 'COMPLETED');
  GET DIAGNOSTICS v_released = ROW_COUNT;
  UPDATE teacher_reservations
     SET status = 'CANCELLED', chosen_seat = NULL
   WHERE trip_id = p_trip_id AND status = 'ASSIGNED';
  UPDATE dynamic_route_plans SET status = 'CANCELLED', updated_at = now() WHERE trip_id = p_trip_id;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
  VALUES (
    p_actor_id, p_actor_role, 'INTER_CAMPUS_TRIP_CANCELLED', 'Trip', p_trip_id,
    COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Inter-campus trip cancelled by Super Admin')
  );

  RETURN jsonb_build_object('ok', true, 'tripId', p_trip_id, 'released', v_released);
END;
$$;

REVOKE ALL ON FUNCTION public._dispatch_overlaps_window(DATE, TEXT, TIME, TIME, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dispatch_overlaps(DATE, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._insert_one_inter_campus_leg(JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
