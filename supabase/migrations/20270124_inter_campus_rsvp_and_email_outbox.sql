-- Inter-campus trip RSVP invitations (Email + in-app + Push), durable paced email outbox,
-- deferred regular-ride override on ACCEPT, and cutoff bus right-sizing/optimization.
-- Target: production Supabase project zdjooiztjzmbiwaknfir.
-- Re-run safe.

BEGIN;

-- ─── 1. Extend trips for RSVP lifecycle & deferred override plan ─────────────
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS rsvp_required BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rsvp_cutoff_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_optimized_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_optimization_note TEXT,
  ADD COLUMN IF NOT EXISTS override_mode TEXT NOT NULL DEFAULT 'SMART',
  ADD COLUMN IF NOT EXISTS override_entries JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_override_mode_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_override_mode_check
  CHECK (override_mode IN ('SMART', 'FULL_DAY'));

CREATE INDEX IF NOT EXISTS idx_trips_rsvp_due
  ON public.trips (rsvp_cutoff_at)
  WHERE trip_kind = 'INTER_CAMPUS' AND rsvp_required = true AND status IN ('SCHEDULED', 'DELAYED');

-- ─── 2. Extend reservations for RSVP status & hashed single-purpose tokens ───
ALTER TABLE public.bus_reservations
  ADD COLUMN IF NOT EXISTS rsvp_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN IF NOT EXISTS rsvp_responded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS rsvp_token_expires_at TIMESTAMPTZ;

ALTER TABLE public.bus_reservations DROP CONSTRAINT IF EXISTS bus_reservations_rsvp_status_check;
ALTER TABLE public.bus_reservations ADD CONSTRAINT bus_reservations_rsvp_status_check
  CHECK (rsvp_status IN ('NOT_REQUIRED', 'INVITED', 'ACCEPTED', 'DECLINED', 'EXPIRED'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_bus_res_rsvp_token_hash
  ON public.bus_reservations (rsvp_token_hash)
  WHERE rsvp_token_hash IS NOT NULL;

ALTER TABLE public.teacher_reservations
  ADD COLUMN IF NOT EXISTS rsvp_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN IF NOT EXISTS rsvp_responded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rsvp_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS rsvp_token_expires_at TIMESTAMPTZ;

ALTER TABLE public.teacher_reservations DROP CONSTRAINT IF EXISTS teacher_reservations_rsvp_status_check;
ALTER TABLE public.teacher_reservations ADD CONSTRAINT teacher_reservations_rsvp_status_check
  CHECK (rsvp_status IN ('NOT_REQUIRED', 'INVITED', 'ACCEPTED', 'DECLINED', 'EXPIRED'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_res_rsvp_token_hash
  ON public.teacher_reservations (rsvp_token_hash)
  WHERE rsvp_token_hash IS NOT NULL;

-- ─── 3. Durable paced email outbox (protects Gmail SMTP / serverless) ────────
CREATE TABLE IF NOT EXISTS public.notification_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key TEXT NOT NULL UNIQUE,
  trip_group_id TEXT NULL,
  recipient_user_id TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  template TEXT NOT NULL CHECK (template IN ('IC_INVITE', 'IC_REMINDER', 'IC_FINAL_BUS', 'IC_CANCELLED')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- AES-256-GCM encrypted RSVP token while PENDING/SENDING; scrubbed to NULL once SENT or CANCELLED.
  encrypted_token TEXT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED')),
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT NULL,
  sent_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notification_emails_due
  ON public.notification_emails (next_attempt_at)
  WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS idx_notification_emails_group
  ON public.notification_emails (trip_group_id)
  WHERE trip_group_id IS NOT NULL;

ALTER TABLE public.notification_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_emails FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.notification_emails TO service_role;

-- Atomic batch claim helper (FOR UPDATE SKIP LOCKED prevents duplicate sends across overlapping ticks).
CREATE OR REPLACE FUNCTION public.claim_notification_emails(p_limit INT DEFAULT 12)
RETURNS SETOF public.notification_emails
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Recover any stuck SENDING rows older than 10 minutes.
  UPDATE public.notification_emails
     SET status = 'PENDING', next_attempt_at = now()
   WHERE status = 'SENDING'
     AND next_attempt_at < now() - interval '10 minutes';

  RETURN QUERY
  WITH picked AS (
    SELECT id
      FROM public.notification_emails
     WHERE status = 'PENDING'
       AND next_attempt_at <= now()
     ORDER BY next_attempt_at, created_at
     LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 12), 25))
     FOR UPDATE SKIP LOCKED
  )
  UPDATE public.notification_emails ne
     SET status = 'SENDING',
         attempts = ne.attempts + 1,
         next_attempt_at = now()
    FROM picked p
   WHERE ne.id = p.id
  RETURNING ne.*;
END;
$$;

-- ─── 4. Update _insert_one_inter_campus_leg to support RSVP metadata ─────────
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
  v_trip_group_id TEXT := COALESCE(NULLIF(trim(COALESCE(p_leg->>'tripGroupId', '')), ''), v_trip_id);
  v_trip_leg TEXT := COALESCE(NULLIF(trim(COALESCE(p_leg->>'tripLeg', '')), ''), 'SINGLE');
  v_hold_until DATE := NULLIF(trim(COALESCE(p_leg->>'holdFleetUntilDate', '')), '')::date;
  v_rsvp_required BOOLEAN := COALESCE((p_leg->>'rsvpRequired')::boolean, false);
  v_rsvp_cutoff TIMESTAMPTZ := NULLIF(trim(COALESCE(p_leg->>'rsvpCutoffAt', '')), '')::timestamptz;
  v_override_mode TEXT := CASE WHEN p_leg->>'overrideMode' = 'FULL_DAY' THEN 'FULL_DAY' ELSE 'SMART' END;
  v_override_entries JSONB := CASE WHEN jsonb_typeof(p_leg->'overrideEntries') = 'array' THEN p_leg->'overrideEntries' ELSE '[]'::jsonb END;
  v_stu_hashes JSONB := CASE WHEN jsonb_typeof(p_leg->'studentTokenHashes') = 'object' THEN p_leg->'studentTokenHashes' ELSE '{}'::jsonb END;
  v_tea_hashes JSONB := CASE WHEN jsonb_typeof(p_leg->'teacherTokenHashes') = 'object' THEN p_leg->'teacherTokenHashes' ELSE '{}'::jsonb END;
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
  v_student_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_leg->'studentIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_teacher_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_leg->'teacherIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_bus RECORD;
  v_total INT := COALESCE(array_length(v_student_ids, 1), 0) + COALESCE(array_length(v_teacher_ids, 1), 0);
  v_hit TEXT;
  v_count INT;
  v_lock_key TEXT;
  v_lock_date DATE;
  v_init_rsvp TEXT := CASE WHEN v_rsvp_required THEN 'INVITED' ELSE 'NOT_REQUIRED' END;
BEGIN
  IF v_trip_id IS NULL OR v_trip_code IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Trip id and code are required.');
  END IF;
  IF v_trip_leg NOT IN ('SINGLE', 'OUTBOUND', 'RETURN') THEN
    v_trip_leg := 'SINGLE';
  END IF;
  IF v_orig IS NULL OR v_dest IS NULL OR v_orig = v_dest THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Origin and destination campuses must differ.');
  END IF;
  IF v_date IS NULL OR v_dep IS NULL OR v_arr IS NULL OR v_arr <= v_dep THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Invalid trip date or time window.');
  END IF;
  IF v_hold_until IS NOT NULL AND (v_hold_until < v_date OR v_hold_until > v_date + 30) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Return/hold date must be within 30 days of departure.');
  END IF;
  IF v_rsvp_required AND v_rsvp_cutoff IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'RSVP cutoff time is required when confirmation is enabled.');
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

  -- Sorted advisory locks to prevent deadlocks under concurrent scheduling.
  FOR v_lock_key IN
    SELECT DISTINCT k FROM (
      SELECT 'ic_bus:' || v_bus_id::text || ':' || d::date::text AS k
        FROM generate_series(v_date, COALESCE(v_hold_until, v_date), interval '1 day') d
      UNION ALL
      SELECT 'ic_stu:' || sid || ':' || v_date::text FROM unnest(v_student_ids) sid
      UNION ALL
      SELECT 'ic_tea:' || tid || ':' || v_date::text FROM unnest(v_teacher_ids) tid
    ) keys
    ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));
  END LOOP;

  v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, CASE WHEN v_hold_until IS NOT NULL AND v_hold_until > v_date THEN TIME '23:59:59' ELSE v_arr END, 'bus_id', v_bus_id::text, v_trip_group_id);
  IF v_hit IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'BUS_CONFLICT',
      'error', format('Bus %s overlaps with %s on %s.', v_bus.bus_number, v_hit, v_date::text));
  END IF;

  IF v_hold_until IS NOT NULL AND v_hold_until > v_date THEN
    FOR v_lock_date IN
      SELECT d::date FROM generate_series(v_date + 1, v_hold_until - 1, interval '1 day') d
    LOOP
      v_hit := _dispatch_overlaps_window(v_lock_date, v_trip_id, TIME '00:00:00', TIME '23:59:59', 'bus_id', v_bus_id::text, v_trip_group_id);
      IF v_hit IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'BUS_CONFLICT',
          'error', format('Bus %s is already scheduled for %s on %s.', v_bus.bus_number, v_hit, v_lock_date::text));
      END IF;
    END LOOP;
  END IF;

  IF v_trip_leg = 'RETURN' AND EXISTS (
    SELECT 1 FROM public.trips o
     WHERE o.trip_group_id = v_trip_group_id
       AND o.trip_leg = 'OUTBOUND'
       AND o.hold_fleet_until_date = v_date
       AND o.trip_date < v_date
       AND o.bus_id = v_bus_id
  ) THEN
    v_hit := _dispatch_overlaps_window(v_date, v_trip_id, TIME '00:00:00', v_arr, 'bus_id', v_bus_id::text, v_trip_group_id);
    IF v_hit IS NOT NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'BUS_CONFLICT',
        'error', format('Bus %s is already scheduled for %s before return arrival on %s.', v_bus.bus_number, v_hit, v_date::text));
    END IF;
  END IF;

  IF v_driver_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM staff WHERE id = v_driver_id AND role = 'driver' AND COALESCE(is_active, true)) THEN
      v_driver_id := NULL;
    ELSE
      v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, v_arr, 'driver_id', v_driver_id, v_trip_group_id);
      IF v_hit IS NOT NULL THEN v_driver_id := NULL; END IF;
    END IF;
  END IF;
  IF v_conductor_id IS NOT NULL THEN
    IF v_conductor_id = v_driver_id OR NOT EXISTS (SELECT 1 FROM staff WHERE id = v_conductor_id AND role IN ('conductor', 'driver') AND COALESCE(is_active, true)) THEN
      v_conductor_id := NULL;
    ELSE
      v_hit := _dispatch_overlaps_window(v_date, v_trip_id, v_dep, v_arr, 'conductor_id', v_conductor_id, v_trip_group_id);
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

  v_hit := _inter_campus_rider_conflict(v_trip_group_id, v_date, v_dep, v_arr, v_student_ids, v_teacher_ids);
  IF v_hit IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'RIDER_CONFLICT', 'error', v_hit);
  END IF;

  INSERT INTO trips (
    id, trip_code, route_id, bus_id, shift_id, driver_id, conductor_id,
    trip_date, status, is_special, trip_kind,
    origin_campus_id, destination_campus_id, departure_time, arrival_time,
    title, notes, return_trip_id, trip_group_id, trip_leg, hold_fleet_until_date,
    rsvp_required, rsvp_cutoff_at, override_mode, override_entries,
    created_by, delay_minutes, manifest_locked, current_stop_index
  ) VALUES (
    v_trip_id, v_trip_code, v_route_id, v_bus_id, NULL, v_driver_id, v_conductor_id,
    v_date, 'SCHEDULED', true, 'INTER_CAMPUS',
    v_orig, v_dest, v_dep, v_arr,
    v_title, v_notes, p_return_trip_id, v_trip_group_id, v_trip_leg, v_hold_until,
    v_rsvp_required, CASE WHEN v_rsvp_required THEN v_rsvp_cutoff ELSE NULL END, v_override_mode, v_override_entries,
    p_actor_id, 0, false, 0
  );

  IF COALESCE(array_length(v_student_ids, 1), 0) > 0 THEN
    INSERT INTO bus_reservations (
      student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status,
      rsvp_status, rsvp_token_hash, rsvp_token_expires_at
    )
    SELECT sid, v_trip_id, v_bus_id, v_stop_id, NULL, v_date, 'SUPER_ADMIN_INTER_CAMPUS', 'ASSIGNED',
           v_init_rsvp,
           CASE WHEN v_rsvp_required THEN NULLIF(trim(COALESCE(v_stu_hashes->>sid, '')), '') ELSE NULL END,
           CASE WHEN v_rsvp_required THEN v_rsvp_cutoff ELSE NULL END
      FROM unnest(v_student_ids) sid;
  END IF;

  IF COALESCE(array_length(v_teacher_ids, 1), 0) > 0 THEN
    INSERT INTO teacher_reservations (
      user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, status,
      rsvp_status, rsvp_token_hash, rsvp_token_expires_at
    )
    SELECT tid, v_trip_id, v_bus_id, NULL, v_date, v_stop_id, 'ASSIGNED',
           v_init_rsvp,
           CASE WHEN v_rsvp_required THEN NULLIF(trim(COALESCE(v_tea_hashes->>tid, '')), '') ELSE NULL END,
           CASE WHEN v_rsvp_required THEN v_rsvp_cutoff ELSE NULL END
      FROM unnest(v_teacher_ids) tid;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor_id, p_actor_role, 'INTER_CAMPUS_TRIP_CREATED', 'Trip', v_trip_id,
    jsonb_build_object(
      'tripGroupId', v_trip_group_id,
      'tripLeg', v_trip_leg,
      'holdFleetUntilDate', v_hold_until,
      'rsvpRequired', v_rsvp_required,
      'rsvpCutoffAt', v_rsvp_cutoff,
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
    'tripGroupId', v_trip_group_id,
    'busId', v_bus_id,
    'driverId', v_driver_id,
    'conductorId', v_conductor_id
  );
END;
$$;

-- ─── 5. Update super_admin_create_inter_campus_trip (defer override when RSVP) ─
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
  v_out_id TEXT;
  v_group_id TEXT;
  v_rsvp_required BOOLEAN := COALESCE((p_outbound->>'rsvpRequired')::boolean, false);
  v_out_date DATE := (p_outbound->>'tripDate')::date;
  v_ret_date DATE := CASE WHEN p_return IS NOT NULL AND jsonb_typeof(p_return) = 'object' THEN (p_return->>'tripDate')::date ELSE NULL END;
  v_student_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_outbound->'studentIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_teacher_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_outbound->'teacherIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_override_entries JSONB := COALESCE(p_outbound->'overrideEntries', '[]'::jsonb);
  v_entry JSONB;
  v_ov_date DATE;
  v_ov_scope TEXT;
  v_cancel_summary JSONB := jsonb_build_object('studentsCancelled', 0, 'teachersCancelled', 0, 'deferredUntilAccept', v_rsvp_required);
  v_lock_key TEXT;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can schedule inter-campus trips.');
  END IF;

  IF v_ret_date IS NOT NULL AND (v_ret_date < v_out_date OR v_ret_date > v_out_date + 30) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Return trip date must be between departure date and 30 days later.');
  END IF;

  v_out := _insert_one_inter_campus_leg(p_outbound, NULL, p_actor_id, p_actor_role);
  IF NOT COALESCE((v_out->>'ok')::boolean, false) THEN
    RETURN v_out;
  END IF;
  v_out_id := v_out->>'tripId';
  v_group_id := v_out->>'tripGroupId';

  IF p_return IS NOT NULL AND jsonb_typeof(p_return) = 'object' THEN
    v_ret_id := NULLIF(trim(COALESCE(p_return->>'tripId', '')), '');
    v_ret := _insert_one_inter_campus_leg(p_return, NULL, p_actor_id, p_actor_role);
    IF NOT COALESCE((v_ret->>'ok')::boolean, false) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(v_ret->>'error', 'Could not create return leg');
    END IF;
    UPDATE trips SET return_trip_id = v_ret_id WHERE id = v_out_id;
  END IF;

  -- When RSVP is required, daily rides stay intact until each rider taps ACCEPT.
  -- Mandatory trips (rsvp_required = false) apply overrides immediately.
  IF NOT v_rsvp_required THEN
    IF v_ret_date IS NOT NULL AND v_ret_date > v_out_date + 1 THEN
      FOR v_lock_key IN
        SELECT DISTINCT k FROM (
          SELECT 'ic_stu:' || sid || ':' || d::date::text AS k
            FROM unnest(v_student_ids) sid,
                 generate_series(v_out_date + 1, v_ret_date - 1, interval '1 day') d
          UNION ALL
          SELECT 'ic_tea:' || tid || ':' || d::date::text AS k
            FROM unnest(v_teacher_ids) tid,
                 generate_series(v_out_date + 1, v_ret_date - 1, interval '1 day') d
        ) keys
        ORDER BY k
      LOOP
        PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));
      END LOOP;
    END IF;

    IF jsonb_typeof(v_override_entries) = 'array' AND jsonb_array_length(v_override_entries) > 0 THEN
      FOR v_entry IN SELECT * FROM jsonb_array_elements(v_override_entries) LOOP
        v_ov_date := (v_entry->>'date')::date;
        v_ov_scope := v_entry->>'scope';
        IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN
          CONTINUE;
        END IF;

        IF v_ov_date > v_out_date AND (v_ret_date IS NULL OR v_ov_date < v_ret_date) THEN
          IF EXISTS (
            SELECT 1 FROM public.trip_rider_overrides o
             WHERE o.is_active = true
               AND o.trip_group_id <> v_group_id
               AND o.override_date = v_ov_date
               AND (
                 (o.rider_kind = 'STUDENT' AND o.student_id = ANY (v_student_ids))
                 OR (o.rider_kind = 'TEACHER' AND o.user_id = ANY (v_teacher_ids))
               )
          ) THEN
            RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = format('One or more riders are already away on another inter-campus trip on %s.', v_ov_date::text);
          END IF;
        END IF;

        IF COALESCE(array_length(v_student_ids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_out_id, 'STUDENT', sid, NULL, v_ov_date, v_ov_scope, true,
                 COALESCE(NULLIF(trim(COALESCE(p_outbound->>'title', '')), ''), 'Inter-campus shuttle'),
                 p_actor_id
            FROM unnest(v_student_ids) sid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL, reason = EXCLUDED.reason;
        END IF;

        IF COALESCE(array_length(v_teacher_ids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_out_id, 'TEACHER', NULL, tid, v_ov_date, v_ov_scope, true,
                 COALESCE(NULLIF(trim(COALESCE(p_outbound->>'title', '')), ''), 'Inter-campus shuttle'),
                 p_actor_id
            FROM unnest(v_teacher_ids) tid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL, reason = EXCLUDED.reason;
        END IF;
      END LOOP;
    END IF;

    v_cancel_summary := _cancel_overridden_regular_rides(v_group_id, v_student_ids, v_teacher_ids);

    IF COALESCE((v_cancel_summary->>'studentsCancelled')::int, 0) > 0
       OR COALESCE((v_cancel_summary->>'teachersCancelled')::int, 0) > 0 THEN
      INSERT INTO public.audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
      VALUES (
        p_actor_id, p_actor_role, 'INTER_CAMPUS_DAILY_RIDE_OVERRIDDEN', 'Trip', v_out_id,
        v_cancel_summary || jsonb_build_object('tripGroupId', v_group_id),
        'Paused regular daily rides for inter-campus shuttle riders'
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'outbound', v_out,
    'returnLeg', v_ret,
    'overrides', v_cancel_summary
  );
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE IN ('P0001', 'P0002') THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', CASE WHEN SQLSTATE = 'P0002' THEN 'RIDER_CONFLICT' ELSE 'RETURN_CONFLICT' END, 'error', SQLERRM);
  END IF;
  RAISE;
END;
$$;

-- ─── 6. Atomic RSVP Accept / Decline RPC (serializes against cutoff lock) ────
CREATE OR REPLACE FUNCTION public.respond_inter_campus_rsvp(
  p_trip_group_id TEXT,
  p_rider_kind TEXT,
  p_rider_id TEXT,
  p_decision TEXT,
  p_actor_user_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_primary RECORD;
  v_decision TEXT := upper(trim(COALESCE(p_decision, '')));
  v_entry JSONB;
  v_ov_date DATE;
  v_ov_scope TEXT;
  v_override_summary JSONB := '{}'::jsonb;
  v_restore_summary JSONB := '{}'::jsonb;
  v_legs_updated INT := 0;
BEGIN
  IF p_rider_kind NOT IN ('STUDENT', 'TEACHER') OR v_decision NOT IN ('ACCEPT', 'DECLINE') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Invalid RSVP decision.');
  END IF;

  -- Lock every trip in this group in deterministic order so cutoff cron & rider tap serialize cleanly.
  PERFORM 1 FROM public.trips
    WHERE COALESCE(trip_group_id, id) = p_trip_group_id
    ORDER BY trip_date, departure_time
    FOR UPDATE;

  SELECT * INTO v_primary
    FROM public.trips
   WHERE COALESCE(trip_group_id, id) = p_trip_group_id
     AND COALESCE(trip_kind, 'REGULAR') = 'INTER_CAMPUS'
   ORDER BY CASE WHEN trip_leg = 'OUTBOUND' THEN 0 WHEN trip_leg = 'SINGLE' THEN 0 ELSE 1 END, trip_date
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Invitation not found.');
  END IF;
  IF NOT COALESCE(v_primary.rsvp_required, false) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'NOT_RSVP', 'error', 'This shuttle does not require RSVP confirmation.');
  END IF;
  IF v_primary.status IN ('CANCELLED', 'COMPLETED') THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'TRIP_CANCELLED', 'error', 'This shuttle is no longer accepting responses.');
  END IF;
  IF COALESCE(v_primary.manifest_locked, false) OR (v_primary.rsvp_cutoff_at IS NOT NULL AND now() >= v_primary.rsvp_cutoff_at) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'CUTOFF_PASSED', 'error', 'The RSVP cutoff has passed. Your regular daily bus was kept unchanged unless you already accepted.');
  END IF;

  IF p_rider_kind = 'STUDENT' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.bus_reservations br
       JOIN public.trips t ON t.id = br.trip_id
      WHERE COALESCE(t.trip_group_id, t.id) = p_trip_group_id
        AND br.student_id = p_rider_id
        AND br.rsvp_status IN ('INVITED', 'ACCEPTED', 'DECLINED')
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Invitation not found for this rider.');
    END IF;

    IF v_decision = 'ACCEPT' THEN
      UPDATE public.bus_reservations br
         SET rsvp_status = 'ACCEPTED',
             rsvp_responded_at = now(),
             status = 'ASSIGNED',
             cancelled_at = NULL,
             cancel_reason = NULL
        FROM public.trips t
       WHERE t.id = br.trip_id
         AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
         AND t.status IN ('SCHEDULED', 'DELAYED')
         AND br.student_id = p_rider_id;
      GET DIAGNOSTICS v_legs_updated = ROW_COUNT;

      IF jsonb_typeof(v_primary.override_entries) = 'array' THEN
        FOR v_entry IN SELECT * FROM jsonb_array_elements(v_primary.override_entries) LOOP
          v_ov_date := (v_entry->>'date')::date;
          v_ov_scope := v_entry->>'scope';
          IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN CONTINUE; END IF;
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          ) VALUES (
            p_trip_group_id, v_primary.id, 'STUDENT', p_rider_id, NULL, v_ov_date, v_ov_scope, true,
            COALESCE(v_primary.title, 'Inter-campus shuttle'), p_actor_user_id
          )
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL;
        END LOOP;
      END IF;

      v_override_summary := _cancel_overridden_regular_rides(p_trip_group_id, ARRAY[p_rider_id], '{}'::text[]);
    ELSE
      UPDATE public.bus_reservations br
         SET rsvp_status = 'DECLINED',
             rsvp_responded_at = now(),
             status = 'CANCELLED',
             cancelled_at = now(),
             cancel_reason = 'RIDER_DECLINED',
             chosen_seat = NULL
        FROM public.trips t
       WHERE t.id = br.trip_id
         AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
         AND t.status IN ('SCHEDULED', 'DELAYED')
         AND br.student_id = p_rider_id;
      GET DIAGNOSTICS v_legs_updated = ROW_COUNT;

      UPDATE public.trip_rider_overrides
         SET is_active = false, cleared_at = now()
       WHERE trip_group_id = p_trip_group_id
         AND is_active = true
         AND rider_kind = 'STUDENT'
         AND student_id = p_rider_id;

      v_restore_summary := _restore_overridden_regular_rides(p_trip_group_id, ARRAY[p_rider_id], '{}'::text[]);
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.teacher_reservations tr
       JOIN public.trips t ON t.id = tr.trip_id
      WHERE COALESCE(t.trip_group_id, t.id) = p_trip_group_id
        AND tr.user_id = p_rider_id
        AND tr.rsvp_status IN ('INVITED', 'ACCEPTED', 'DECLINED')
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 404, 'error', 'Invitation not found for this rider.');
    END IF;

    IF v_decision = 'ACCEPT' THEN
      UPDATE public.teacher_reservations tr
         SET rsvp_status = 'ACCEPTED',
             rsvp_responded_at = now(),
             status = 'ASSIGNED',
             cancelled_at = NULL,
             cancel_reason = NULL
        FROM public.trips t
       WHERE t.id = tr.trip_id
         AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
         AND t.status IN ('SCHEDULED', 'DELAYED')
         AND tr.user_id = p_rider_id;
      GET DIAGNOSTICS v_legs_updated = ROW_COUNT;

      IF jsonb_typeof(v_primary.override_entries) = 'array' THEN
        FOR v_entry IN SELECT * FROM jsonb_array_elements(v_primary.override_entries) LOOP
          v_ov_date := (v_entry->>'date')::date;
          v_ov_scope := v_entry->>'scope';
          IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN CONTINUE; END IF;
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          ) VALUES (
            p_trip_group_id, v_primary.id, 'TEACHER', NULL, p_rider_id, v_ov_date, v_ov_scope, true,
            COALESCE(v_primary.title, 'Inter-campus shuttle'), p_actor_user_id
          )
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL;
        END LOOP;
      END IF;

      v_override_summary := _cancel_overridden_regular_rides(p_trip_group_id, '{}'::text[], ARRAY[p_rider_id]);
    ELSE
      UPDATE public.teacher_reservations tr
         SET rsvp_status = 'DECLINED',
             rsvp_responded_at = now(),
             status = 'CANCELLED',
             cancelled_at = now(),
             cancel_reason = 'RIDER_DECLINED',
             chosen_seat = NULL
        FROM public.trips t
       WHERE t.id = tr.trip_id
         AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
         AND t.status IN ('SCHEDULED', 'DELAYED')
         AND tr.user_id = p_rider_id;
      GET DIAGNOSTICS v_legs_updated = ROW_COUNT;

      UPDATE public.trip_rider_overrides
         SET is_active = false, cleared_at = now()
       WHERE trip_group_id = p_trip_group_id
         AND is_active = true
         AND rider_kind = 'TEACHER'
         AND user_id = p_rider_id;

      v_restore_summary := _restore_overridden_regular_rides(p_trip_group_id, '{}'::text[], ARRAY[p_rider_id]);
    END IF;
  END IF;

  INSERT INTO public.audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor_user_id,
    lower(p_rider_kind),
    CASE WHEN v_decision = 'ACCEPT' THEN 'INTER_CAMPUS_RSVP_ACCEPTED' ELSE 'INTER_CAMPUS_RSVP_DECLINED' END,
    'Trip',
    v_primary.id,
    jsonb_build_object(
      'tripGroupId', p_trip_group_id,
      'legsUpdated', v_legs_updated,
      'overrides', v_override_summary,
      'restored', v_restore_summary
    ),
    format('Rider %s inter-campus invitation', CASE WHEN v_decision = 'ACCEPT' THEN 'accepted' ELSE 'declined' END)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'decision', v_decision,
    'tripGroupId', p_trip_group_id,
    'legsUpdated', v_legs_updated,
    'overrides', v_override_summary,
    'restored', v_restore_summary
  );
END;
$$;

-- ─── 7. Cutoff expiry + lock claim RPC ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.expire_inter_campus_invites(p_trip_group_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stu_expired INT := 0;
  v_tea_expired INT := 0;
  v_confirmed_stu INT := 0;
  v_confirmed_tea INT := 0;
  v_locked_ids TEXT[] := '{}';
BEGIN
  -- Lock all legs in deterministic order; only proceed if not yet optimized.
  IF NOT EXISTS (
    SELECT 1 FROM public.trips
     WHERE COALESCE(trip_group_id, id) = p_trip_group_id
       AND COALESCE(trip_kind, 'REGULAR') = 'INTER_CAMPUS'
       AND rsvp_required = true
       AND rsvp_optimized_at IS NULL
       AND status IN ('SCHEDULED', 'DELAYED')
       FOR UPDATE
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_OPTIMIZED');
  END IF;

  -- Expire remaining INVITED student & teacher rows and scrub their RSVP tokens.
  UPDATE public.bus_reservations br
     SET rsvp_status = 'EXPIRED',
         status = 'CANCELLED',
         cancelled_at = now(),
         cancel_reason = 'RSVP_EXPIRED',
         rsvp_token_hash = NULL,
         chosen_seat = NULL
    FROM public.trips t
   WHERE t.id = br.trip_id
     AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND br.rsvp_status = 'INVITED';
  GET DIAGNOSTICS v_stu_expired = ROW_COUNT;

  UPDATE public.teacher_reservations tr
     SET rsvp_status = 'EXPIRED',
         status = 'CANCELLED',
         cancelled_at = now(),
         cancel_reason = 'RSVP_EXPIRED',
         rsvp_token_hash = NULL,
         chosen_seat = NULL
    FROM public.trips t
   WHERE t.id = tr.trip_id
     AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND tr.rsvp_status = 'INVITED';
  GET DIAGNOSTICS v_tea_expired = ROW_COUNT;

  -- Scrub tokens on already-responded rows too (cutoff has passed).
  UPDATE public.bus_reservations br
     SET rsvp_token_hash = NULL
    FROM public.trips t
   WHERE t.id = br.trip_id
     AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND br.rsvp_token_hash IS NOT NULL;

  UPDATE public.teacher_reservations tr
     SET rsvp_token_hash = NULL
    FROM public.trips t
   WHERE t.id = tr.trip_id
     AND COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND tr.rsvp_token_hash IS NOT NULL;

  -- Cancel any unsent invite/reminder emails for this trip group and scrub encrypted tokens.
  UPDATE public.notification_emails
     SET status = 'CANCELLED',
         encrypted_token = NULL,
         last_error = 'RSVP cutoff reached'
   WHERE trip_group_id = p_trip_group_id
     AND template IN ('IC_INVITE', 'IC_REMINDER')
     AND status = 'PENDING';

  SELECT count(DISTINCT br.student_id) INTO v_confirmed_stu
    FROM public.bus_reservations br
    JOIN public.trips t ON t.id = br.trip_id
   WHERE COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND br.status NOT IN ('CANCELLED', 'SWITCHED')
     AND br.rsvp_status IN ('ACCEPTED', 'NOT_REQUIRED');

  SELECT count(DISTINCT tr.user_id) INTO v_confirmed_tea
    FROM public.teacher_reservations tr
    JOIN public.trips t ON t.id = tr.trip_id
   WHERE COALESCE(t.trip_group_id, t.id) = p_trip_group_id
     AND tr.status <> 'CANCELLED'
     AND tr.rsvp_status IN ('ACCEPTED', 'NOT_REQUIRED');

  -- Lock manifest immediately so late RSVP taps fail cleanly.
  UPDATE public.trips
     SET manifest_locked = true,
         manifest_locked_at = COALESCE(manifest_locked_at, now())
   WHERE COALESCE(trip_group_id, id) = p_trip_group_id
     AND status IN ('SCHEDULED', 'DELAYED');

  SELECT COALESCE(array_agg(id), '{}') INTO v_locked_ids
    FROM public.trips
   WHERE COALESCE(trip_group_id, id) = p_trip_group_id
     AND status IN ('SCHEDULED', 'DELAYED');

  RETURN jsonb_build_object(
    'ok', true,
    'tripIds', v_locked_ids,
    'studentsExpired', v_stu_expired,
    'teachersExpired', v_tea_expired,
    'confirmedStudents', v_confirmed_stu,
    'confirmedTeachers', v_confirmed_tea,
    'confirmedTotal', v_confirmed_stu + v_confirmed_tea
  );
END;
$$;

-- ─── 8. Update boarding_chart_tick so RSVP inter-campus trips skip generic lock/absent ─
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
    AND NOT EXISTS (
      SELECT 1 FROM public.trip_rider_overrides o
       WHERE o.is_active = true
         AND o.rider_kind = 'STUDENT'
         AND o.student_id = s.id
         AND o.override_date = v_day
         AND o.scope IN ('FULL_DAY', sh.direction)
    )
  ORDER BY s.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_provisional = ROW_COUNT;

  -- 1b. Preferred-shift chart.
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
    AND NOT EXISTS (
      SELECT 1 FROM public.trip_rider_overrides o
       WHERE o.is_active = true
         AND o.rider_kind = 'STUDENT'
         AND o.student_id = stu.id
         AND o.override_date = v_day
         AND o.scope IN ('FULL_DAY', sh.direction)
    )
  ORDER BY stu.id, t.shift_id, t.id
  ON CONFLICT (student_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_pref_provisional = ROW_COUNT;

  v_provisional := v_provisional + v_pref_provisional;

  -- 2. Mark unboarded confirmed students ABSENT after shift/trip end (skip INVITED rows).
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
         AND COALESCE(br.rsvp_status, 'NOT_REQUIRED') <> 'INVITED'
    ) x
   WHERE r.id = x.res_id
     AND (r.reservation_date < v_day OR (r.reservation_date = v_day AND x.eff_end IS NOT NULL AND x.eff_end <= v_time));
  GET DIAGNOSTICS v_absent = ROW_COUNT;

  -- 2b. Close finished trips.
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

  -- 3. Absent on morning bus -> outgoing seat requires confirmation.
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

  -- 4. Lock boarding charts at cutoff (skip RSVP inter-campus runs so optimizeDueInterCampusTrips handles them).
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
         AND NOT COALESCE(tr.rsvp_required, false)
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

-- Cancel unsent outbox emails when a trip is cancelled via super_admin_cancel_inter_campus_trip (done in app + cleanup trigger).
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
    AND NOT EXISTS (
      SELECT 1 FROM public.trip_rider_overrides o
       WHERE o.is_active = true
         AND o.rider_kind = 'TEACHER'
         AND o.user_id = tr.user_id
         AND o.override_date = v_day
         AND o.scope IN ('FULL_DAY', sh.direction)
    )
  ORDER BY tr.user_id, t.shift_id, t.id
  ON CONFLICT (user_id, shift_id, reservation_date) DO NOTHING;
  GET DIAGNOSTICS v_added = ROW_COUNT;

  UPDATE teacher_reservations r
     SET status = 'ABSENT'
    FROM (
      SELECT tr.id AS res_id,
             COALESCE(sh.end_time, t.arrival_time) AS eff_end
        FROM teacher_reservations tr
        LEFT JOIN trips t ON t.id = tr.trip_id
        LEFT JOIN shifts sh ON sh.id = COALESCE(tr.shift_id, t.shift_id)
       WHERE tr.status = 'ASSIGNED'
         AND COALESCE(tr.rsvp_status, 'NOT_REQUIRED') <> 'INVITED'
    ) x
   WHERE r.id = x.res_id
     AND (r.reservation_date < v_day OR (r.reservation_date = v_day AND x.eff_end IS NOT NULL AND v_time > x.eff_end));
  GET DIAGNOSTICS v_absent = ROW_COUNT;

  RETURN jsonb_build_object('added', v_added, 'absent', v_absent);
END;
$$;

REVOKE ALL ON FUNCTION public.teacher_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_chart_tick(TIMESTAMPTZ) TO service_role;

REVOKE ALL ON FUNCTION public.claim_notification_emails(INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.respond_inter_campus_rsvp(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.expire_inter_campus_invites(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._insert_one_inter_campus_leg(JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.claim_notification_emails(INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.respond_inter_campus_rsvp(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_inter_campus_invites(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) TO service_role;

COMMIT;
