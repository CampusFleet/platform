-- Multi-day Return Trip Date & Regular Daily Trip Override for Super Admin Inter-Campus Trips.
-- Target: production Supabase project zdjooiztjzmbiwaknfir.
-- Re-run safe.

BEGIN;

-- ─── 1. Extend trips for paired round-trip legs & multi-day fleet holds ──────
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS trip_group_id TEXT,
  ADD COLUMN IF NOT EXISTS trip_leg TEXT NOT NULL DEFAULT 'SINGLE',
  ADD COLUMN IF NOT EXISTS hold_fleet_until_date DATE;

-- Backfill existing paired inter-campus round trips cleanly (never alias target inside FROM).
UPDATE public.trips t
   SET trip_group_id = COALESCE(t.trip_group_id, t.id),
       trip_leg = CASE WHEN t.return_trip_id IS NOT NULL THEN 'OUTBOUND' ELSE 'SINGLE' END
 WHERE t.trip_kind = 'INTER_CAMPUS'
   AND t.trip_group_id IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM public.trips o WHERE o.return_trip_id = t.id
   );

UPDATE public.trips r
   SET trip_group_id = sub.group_id,
       trip_leg = 'RETURN'
  FROM (
    SELECT o.return_trip_id AS ret_id,
           COALESCE(o.trip_group_id, o.id) AS group_id
      FROM public.trips o
     WHERE o.trip_kind = 'INTER_CAMPUS'
       AND o.return_trip_id IS NOT NULL
  ) sub
 WHERE r.id = sub.ret_id
   AND (r.trip_group_id IS NULL OR r.trip_leg = 'SINGLE');

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_trip_leg_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_trip_leg_check
  CHECK (trip_leg IN ('SINGLE', 'OUTBOUND', 'RETURN'));

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_hold_fleet_until_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_hold_fleet_until_check
  CHECK (hold_fleet_until_date IS NULL OR hold_fleet_until_date >= trip_date);

CREATE INDEX IF NOT EXISTS idx_trips_group_id ON public.trips (trip_group_id)
  WHERE trip_group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trips_fleet_hold_window ON public.trips (trip_date, hold_fleet_until_date)
  WHERE trip_kind = 'INTER_CAMPUS' AND hold_fleet_until_date IS NOT NULL;

-- ─── 2. Track override ownership on regular reservations ─────────────────────
ALTER TABLE public.bus_reservations
  ADD COLUMN IF NOT EXISTS override_trip_group_id TEXT;

CREATE INDEX IF NOT EXISTS idx_bus_res_override_group
  ON public.bus_reservations (override_trip_group_id)
  WHERE override_trip_group_id IS NOT NULL;

ALTER TABLE public.teacher_reservations
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS override_trip_group_id TEXT;

CREATE INDEX IF NOT EXISTS idx_teacher_res_override_group
  ON public.teacher_reservations (override_trip_group_id)
  WHERE override_trip_group_id IS NOT NULL;

-- ─── 3. Durable ledger: public.trip_rider_overrides ──────────────────────────
CREATE TABLE IF NOT EXISTS public.trip_rider_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_group_id TEXT NOT NULL,
  trip_id TEXT NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  rider_kind TEXT NOT NULL CHECK (rider_kind IN ('STUDENT', 'TEACHER')),
  student_id TEXT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  user_id TEXT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  override_date DATE NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  reason TEXT NULL,
  created_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleared_at TIMESTAMPTZ NULL,
  CONSTRAINT trip_rider_overrides_target_check CHECK (
    (rider_kind = 'STUDENT' AND student_id IS NOT NULL AND user_id IS NULL)
    OR (rider_kind = 'TEACHER' AND user_id IS NOT NULL AND student_id IS NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_trip_rider_overrides_leg
  ON public.trip_rider_overrides (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope);

CREATE INDEX IF NOT EXISTS idx_trip_rider_overrides_student_active
  ON public.trip_rider_overrides (student_id, override_date, scope)
  WHERE is_active = true AND rider_kind = 'STUDENT';

CREATE INDEX IF NOT EXISTS idx_trip_rider_overrides_teacher_active
  ON public.trip_rider_overrides (user_id, override_date, scope)
  WHERE is_active = true AND rider_kind = 'TEACHER';

CREATE INDEX IF NOT EXISTS idx_trip_rider_overrides_group_active
  ON public.trip_rider_overrides (trip_group_id)
  WHERE is_active = true;

ALTER TABLE public.trip_rider_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trip_rider_overrides FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_rider_overrides TO service_role;

-- ─── 4. Multi-day-aware dispatch overlap helper ──────────────────────────────
DROP FUNCTION IF EXISTS public._dispatch_overlaps_window(DATE, TEXT, TIME, TIME, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public._dispatch_overlaps_window(
  p_date DATE,
  p_trip_id TEXT,
  p_start TIME,
  p_end TIME,
  p_column TEXT,
  p_value TEXT,
  p_exclude_group_id TEXT DEFAULT NULL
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
       LEFT JOIN trips ret ON ret.id = t.return_trip_id
      WHERE t.id::text <> COALESCE($2, '''')
        AND ($6 IS NULL OR COALESCE(t.trip_group_id, t.id) <> $6)
        AND t.status::text <> ''CANCELLED''
        AND t.%I::text = $3
        AND (
          (
            t.trip_date = $1
            AND t.status::text <> ''COMPLETED''
            AND COALESCE(sh.start_time, t.departure_time) IS NOT NULL
            AND COALESCE(sh.start_time, t.departure_time) < $5 + interval ''20 minutes''
            AND $4 < (
              CASE
                WHEN t.trip_kind = ''INTER_CAMPUS''
                 AND t.hold_fleet_until_date IS NOT NULL
                 AND t.hold_fleet_until_date > t.trip_date
                  THEN TIME ''23:59:59''
                ELSE COALESCE(sh.end_time, t.arrival_time, COALESCE(sh.start_time, t.departure_time) + interval ''90 minutes'')
              END
            ) + interval ''20 minutes''
          )
          OR (
            t.trip_kind = ''INTER_CAMPUS''
            AND t.hold_fleet_until_date IS NOT NULL
            AND t.trip_date < $1
            AND t.hold_fleet_until_date > $1
            AND COALESCE(ret.status::text, ''SCHEDULED'') NOT IN (''CANCELLED'', ''COMPLETED'')
          )
          OR (
            t.trip_kind = ''INTER_CAMPUS''
            AND t.hold_fleet_until_date IS NOT NULL
            AND t.trip_date < $1
            AND t.hold_fleet_until_date = $1
            AND COALESCE(ret.status::text, ''SCHEDULED'') NOT IN (''CANCELLED'', ''COMPLETED'')
            AND $4 < COALESCE(ret.arrival_time, ret.departure_time + interval ''90 minutes'', TIME ''23:59:59'') + interval ''20 minutes''
          )
        )
      LIMIT 1',
    p_column
  ) INTO v_hit USING p_date, p_trip_id, p_value, p_start, v_end, NULLIF(trim(COALESCE(p_exclude_group_id, '')), '');
  RETURN v_hit;
END;
$$;

-- ─── 5. Shared internal helpers for applying / restoring daily ride overrides ─
CREATE OR REPLACE FUNCTION public._cancel_overridden_regular_rides(
  p_group_id TEXT,
  p_student_ids TEXT[],
  p_teacher_ids TEXT[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stu_cancelled INT := 0;
  v_tea_cancelled INT := 0;
  v_stu_already_boarded INT := 0;
  v_tea_already_boarded INT := 0;
  v_released_paise BIGINT := 0;
BEGIN
  -- Count already-boarded regular student rides that overlap an active override (never cancel retroactively).
  IF COALESCE(array_length(p_student_ids, 1), 0) > 0 THEN
    SELECT count(*)
      INTO v_stu_already_boarded
      FROM public.bus_reservations br
      JOIN public.shifts sh ON sh.id = br.shift_id
      JOIN public.trip_rider_overrides o
        ON o.is_active = true
       AND o.rider_kind = 'STUDENT'
       AND o.trip_group_id = p_group_id
       AND o.student_id = br.student_id
       AND o.override_date = br.reservation_date
       AND (o.scope = 'FULL_DAY' OR o.scope = sh.direction)
     WHERE br.student_id = ANY (p_student_ids)
       AND br.shift_id IS NOT NULL
       AND br.status IN ('BOARDED', 'ALIGHTED', 'COMPLETED');

    -- Sum any HELD wallet funds that trg_fare_settle() is about to release cleanly.
    SELECT COALESCE(sum(fh.amount_paise), 0)
      INTO v_released_paise
      FROM public.fare_holds fh
      JOIN public.bus_reservations br ON br.id::text = fh.reservation_id
      JOIN public.shifts sh ON sh.id = br.shift_id
      JOIN public.trip_rider_overrides o
        ON o.is_active = true
       AND o.rider_kind = 'STUDENT'
       AND o.trip_group_id = p_group_id
       AND o.student_id = br.student_id
       AND o.override_date = br.reservation_date
       AND (o.scope = 'FULL_DAY' OR o.scope = sh.direction)
     WHERE fh.status = 'HELD'
       AND br.student_id = ANY (p_student_ids)
       AND br.shift_id IS NOT NULL
       AND br.status IN ('ASSIGNED', 'SEAT_SELECTED')
       AND br.boarded_at IS NULL;

    -- Cancel unboarded regular daily reservations; trg_fare_settle releases HELD/non-owed UNPAID funds.
    UPDATE public.bus_reservations br
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'OVERRIDDEN_BY_INTER_CAMPUS',
           override_trip_group_id = p_group_id,
           chosen_seat = NULL,
           needs_confirmation = false
      FROM (
        SELECT b.id AS res_id
          FROM public.bus_reservations b
          JOIN public.shifts sh ON sh.id = b.shift_id
         WHERE b.student_id = ANY (p_student_ids)
           AND b.shift_id IS NOT NULL
           AND b.status IN ('ASSIGNED', 'SEAT_SELECTED')
           AND b.boarded_at IS NULL
           AND EXISTS (
             SELECT 1
               FROM public.trip_rider_overrides o
              WHERE o.is_active = true
                AND o.rider_kind = 'STUDENT'
                AND o.trip_group_id = p_group_id
                AND o.student_id = b.student_id
                AND o.override_date = b.reservation_date
                AND (o.scope = 'FULL_DAY' OR o.scope = sh.direction)
           )
      ) sub
     WHERE br.id = sub.res_id;
    GET DIAGNOSTICS v_stu_cancelled = ROW_COUNT;
  END IF;

  IF COALESCE(array_length(p_teacher_ids, 1), 0) > 0 THEN
    SELECT count(*)
      INTO v_tea_already_boarded
      FROM public.teacher_reservations tr
      JOIN public.shifts sh ON sh.id = tr.shift_id
      JOIN public.trip_rider_overrides o
        ON o.is_active = true
       AND o.rider_kind = 'TEACHER'
       AND o.trip_group_id = p_group_id
       AND o.user_id = tr.user_id
       AND o.override_date = tr.reservation_date
       AND (o.scope = 'FULL_DAY' OR o.scope = sh.direction)
     WHERE tr.user_id = ANY (p_teacher_ids)
       AND tr.shift_id IS NOT NULL
       AND tr.status = 'BOARDED';

    UPDATE public.teacher_reservations tr
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'OVERRIDDEN_BY_INTER_CAMPUS',
           override_trip_group_id = p_group_id,
           chosen_seat = NULL
      FROM (
        SELECT r.id AS res_id
          FROM public.teacher_reservations r
          JOIN public.shifts sh ON sh.id = r.shift_id
         WHERE r.user_id = ANY (p_teacher_ids)
           AND r.shift_id IS NOT NULL
           AND r.status = 'ASSIGNED'
           AND r.boarded_at IS NULL
           AND EXISTS (
             SELECT 1
               FROM public.trip_rider_overrides o
              WHERE o.is_active = true
                AND o.rider_kind = 'TEACHER'
                AND o.trip_group_id = p_group_id
                AND o.user_id = r.user_id
                AND o.override_date = r.reservation_date
                AND (o.scope = 'FULL_DAY' OR o.scope = sh.direction)
           )
      ) sub
     WHERE tr.id = sub.res_id;
    GET DIAGNOSTICS v_tea_cancelled = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'studentsCancelled', v_stu_cancelled,
    'teachersCancelled', v_tea_cancelled,
    'studentsAlreadyBoarded', v_stu_already_boarded,
    'teachersAlreadyBoarded', v_tea_already_boarded,
    'releasedPaise', v_released_paise
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._restore_overridden_regular_rides(
  p_group_id TEXT,
  p_student_ids TEXT[] DEFAULT NULL,
  p_teacher_ids TEXT[] DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_local TIMESTAMP := now() AT TIME ZONE 'Asia/Kolkata';
  v_day DATE := v_local::date;
  v_stu_restored INT := 0;
  v_tea_restored INT := 0;
  v_stu_skipped INT := 0;
  v_tea_skipped INT := 0;
  r RECORD;
  v_taken INT;
  v_cap INT;
BEGIN
  -- Restore eligible student daily reservations (only before shift cutoff, unstarted run, spare capacity).
  FOR r IN
    SELECT br.id, br.student_id, br.trip_id, br.bus_id, br.reservation_date, sh.direction, sh.start_time,
           COALESCE(sh.booking_cutoff_minutes, 30) AS cutoff_mins,
           t.status AS trip_status, COALESCE(t.manifest_locked, false) AS locked,
           b.capacity
      FROM public.bus_reservations br
      JOIN public.shifts sh ON sh.id = br.shift_id
      JOIN public.trips t ON t.id = br.trip_id
      LEFT JOIN public.buses b ON b.id = br.bus_id
     WHERE br.override_trip_group_id = p_group_id
       AND br.cancel_reason = 'OVERRIDDEN_BY_INTER_CAMPUS'
       AND br.status = 'CANCELLED'
       AND (p_student_ids IS NULL OR br.student_id = ANY (p_student_ids))
     ORDER BY br.reservation_date, sh.start_time
  LOOP
    -- Skip if another active override still covers this rider/date/shift.
    IF EXISTS (
      SELECT 1 FROM public.trip_rider_overrides o
       WHERE o.is_active = true
         AND o.rider_kind = 'STUDENT'
         AND o.student_id = r.student_id
         AND o.override_date = r.reservation_date
         AND o.scope IN ('FULL_DAY', r.direction)
    ) THEN
      CONTINUE;
    END IF;

    v_cap := COALESCE(r.capacity, 9999);
    SELECT count(*) INTO v_taken
      FROM public.bus_reservations x
     WHERE x.trip_id = r.trip_id AND x.status NOT IN ('CANCELLED', 'SWITCHED', 'ABSENT');

    IF r.reservation_date >= v_day
       AND r.trip_status IN ('SCHEDULED', 'DELAYED')
       AND NOT r.locked
       AND r.start_time IS NOT NULL
       AND now() < ((r.reservation_date + r.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => r.cutoff_mins)
       AND v_taken < v_cap THEN
      UPDATE public.bus_reservations
         SET status = 'ASSIGNED',
             cancelled_at = NULL,
             cancel_reason = NULL,
             override_trip_group_id = NULL,
             needs_confirmation = false
       WHERE id = r.id;
      v_stu_restored := v_stu_restored + 1;
    ELSE
      UPDATE public.bus_reservations
         SET override_trip_group_id = NULL
       WHERE id = r.id;
      v_stu_skipped := v_stu_skipped + 1;
    END IF;
  END LOOP;

  -- Restore eligible teacher daily reservations.
  FOR r IN
    SELECT tr.id, tr.user_id, tr.trip_id, tr.reservation_date, sh.direction, sh.start_time,
           COALESCE(sh.booking_cutoff_minutes, 30) AS cutoff_mins,
           t.status AS trip_status, COALESCE(t.manifest_locked, false) AS locked
      FROM public.teacher_reservations tr
      JOIN public.shifts sh ON sh.id = tr.shift_id
      JOIN public.trips t ON t.id = tr.trip_id
     WHERE tr.override_trip_group_id = p_group_id
       AND tr.cancel_reason = 'OVERRIDDEN_BY_INTER_CAMPUS'
       AND tr.status = 'CANCELLED'
       AND (p_teacher_ids IS NULL OR tr.user_id = ANY (p_teacher_ids))
     ORDER BY tr.reservation_date, sh.start_time
  LOOP
    IF EXISTS (
      SELECT 1 FROM public.trip_rider_overrides o
       WHERE o.is_active = true
         AND o.rider_kind = 'TEACHER'
         AND o.user_id = r.user_id
         AND o.override_date = r.reservation_date
         AND o.scope IN ('FULL_DAY', r.direction)
    ) THEN
      CONTINUE;
    END IF;

    IF r.reservation_date >= v_day
       AND r.trip_status IN ('SCHEDULED', 'DELAYED')
       AND NOT r.locked
       AND r.start_time IS NOT NULL
       AND now() < ((r.reservation_date + r.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => r.cutoff_mins) THEN
      UPDATE public.teacher_reservations
         SET status = 'ASSIGNED',
             cancelled_at = NULL,
             cancel_reason = NULL,
             override_trip_group_id = NULL
       WHERE id = r.id;
      v_tea_restored := v_tea_restored + 1;
    ELSE
      UPDATE public.teacher_reservations
         SET override_trip_group_id = NULL
       WHERE id = r.id;
      v_tea_skipped := v_tea_skipped + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'studentsRestored', v_stu_restored,
    'teachersRestored', v_tea_restored,
    'studentsSkipped', v_stu_skipped,
    'teachersSkipped', v_tea_skipped
  );
END;
$$;

-- ─── 6. Check overlapping inter-campus assignments for riders ────────────────
CREATE OR REPLACE FUNCTION public._inter_campus_rider_conflict(
  p_exclude_group_id TEXT,
  p_date DATE,
  p_start TIME,
  p_end TIME,
  p_student_ids TEXT[],
  p_teacher_ids TEXT[]
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_hit TEXT;
BEGIN
  IF COALESCE(array_length(p_student_ids, 1), 0) > 0 THEN
    SELECT format('A selected student is already assigned to "%s" on %s.', COALESCE(NULLIF(t.title, ''), 'another inter-campus trip'), t.trip_date::text)
      INTO v_hit
      FROM public.bus_reservations br
      JOIN public.trips t ON t.id = br.trip_id
     WHERE br.student_id = ANY (p_student_ids)
       AND br.status NOT IN ('CANCELLED', 'SWITCHED')
       AND COALESCE(t.trip_kind, 'REGULAR') = 'INTER_CAMPUS'
       AND t.status NOT IN ('CANCELLED', 'COMPLETED')
       AND COALESCE(t.trip_group_id, t.id) <> COALESCE(p_exclude_group_id, '')
       AND t.trip_date = p_date
       AND t.departure_time IS NOT NULL
       AND t.departure_time < COALESCE(p_end, p_start + interval '90 minutes') + interval '20 minutes'
       AND p_start < COALESCE(t.arrival_time, t.departure_time + interval '90 minutes') + interval '20 minutes'
     LIMIT 1;
    IF v_hit IS NOT NULL THEN RETURN v_hit; END IF;

    -- Also block assigning a student who is already away all day on another multi-day inter-campus trip.
    SELECT format('A selected student is already away on "%s" on %s.', COALESCE(NULLIF(t.title, ''), 'another inter-campus trip'), o.override_date::text)
      INTO v_hit
      FROM public.trip_rider_overrides o
      JOIN public.trips t ON t.id = o.trip_id
      LEFT JOIN public.trips ret ON ret.id = t.return_trip_id
     WHERE o.is_active = true
       AND o.rider_kind = 'STUDENT'
       AND o.student_id = ANY (p_student_ids)
       AND o.override_date = p_date
       AND o.scope = 'FULL_DAY'
       AND o.trip_group_id <> COALESCE(p_exclude_group_id, '')
       AND t.status <> 'CANCELLED'
       AND COALESCE(ret.status, 'SCHEDULED') NOT IN ('CANCELLED', 'COMPLETED')
       AND t.trip_date <> p_date
     LIMIT 1;
    IF v_hit IS NOT NULL THEN RETURN v_hit; END IF;
  END IF;

  IF COALESCE(array_length(p_teacher_ids, 1), 0) > 0 THEN
    SELECT format('A selected teacher is already assigned to "%s" on %s.', COALESCE(NULLIF(t.title, ''), 'another inter-campus trip'), t.trip_date::text)
      INTO v_hit
      FROM public.teacher_reservations tr
      JOIN public.trips t ON t.id = tr.trip_id
     WHERE tr.user_id = ANY (p_teacher_ids)
       AND tr.status <> 'CANCELLED'
       AND COALESCE(t.trip_kind, 'REGULAR') = 'INTER_CAMPUS'
       AND t.status NOT IN ('CANCELLED', 'COMPLETED')
       AND COALESCE(t.trip_group_id, t.id) <> COALESCE(p_exclude_group_id, '')
       AND t.trip_date = p_date
       AND t.departure_time IS NOT NULL
       AND t.departure_time < COALESCE(p_end, p_start + interval '90 minutes') + interval '20 minutes'
       AND p_start < COALESCE(t.arrival_time, t.departure_time + interval '90 minutes') + interval '20 minutes'
     LIMIT 1;
    IF v_hit IS NOT NULL THEN RETURN v_hit; END IF;

    SELECT format('A selected teacher is already away on "%s" on %s.', COALESCE(NULLIF(t.title, ''), 'another inter-campus trip'), o.override_date::text)
      INTO v_hit
      FROM public.trip_rider_overrides o
      JOIN public.trips t ON t.id = o.trip_id
      LEFT JOIN public.trips ret ON ret.id = t.return_trip_id
     WHERE o.is_active = true
       AND o.rider_kind = 'TEACHER'
       AND o.user_id = ANY (p_teacher_ids)
       AND o.override_date = p_date
       AND o.scope = 'FULL_DAY'
       AND o.trip_group_id <> COALESCE(p_exclude_group_id, '')
       AND t.status <> 'CANCELLED'
       AND COALESCE(ret.status, 'SCHEDULED') NOT IN ('CANCELLED', 'COMPLETED')
       AND t.trip_date <> p_date
     LIMIT 1;
    IF v_hit IS NOT NULL THEN RETURN v_hit; END IF;
  END IF;

  RETURN NULL;
END;
$$;

-- ─── 7. Update boarding_chart_tick, teacher_chart_tick & fare functions ──────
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
  -- 1a. Provisional chart for today's regular commuter trips (skip riders overridden by an inter-campus trip).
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

  -- 1b. Preferred-shift chart (skip riders overridden by an inter-campus trip).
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
  -- 1. Add teachers to today's active regular commuter trips (skip riders overridden by an inter-campus trip).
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

CREATE OR REPLACE FUNCTION public.auto_book_paid_rides(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_local TIMESTAMP := p_now AT TIME ZONE 'Asia/Kolkata';
  v_day DATE := v_local::date;
  v_time TIME := v_local::time;
  v_dow TEXT := to_char(v_local::date, 'FMDAY');
  r RECORD; v_booked INT := 0; v_short INT := 0; v_res JSONB;
BEGIN
  FOR r IN
    SELECT DISTINCT ON (s.id, t.shift_id) s.id AS student_id, t.id::text AS trip_id
      FROM students s
      JOIN class_shift_schedules css ON css.class_id = s.class_id AND css.day_of_week = v_dow AND NOT css.is_today_off
      JOIN trips t ON t.trip_date = v_day AND t.status <> 'CANCELLED' AND t.bus_id IS NOT NULL AND NOT COALESCE(t.manifest_locked, false)
                  AND COALESCE(t.trip_kind, 'REGULAR') <> 'INTER_CAMPUS'
                  AND t.shift_id IN (css.incoming_shift_id, css.outgoing_shift_id)
                  AND t.route_id = COALESCE(s.primary_route_id, (SELECT rs.route_id FROM route_stops rs WHERE rs.stop_id = COALESCE(s.auto_assigned_stop_id, s.primary_stop_id) LIMIT 1))
      JOIN shifts sh ON sh.id = t.shift_id AND sh.is_active AND sh.start_time IS NOT NULL
     WHERE s.auto_book_rides AND s.billing_mode = 'PER_TRIP' AND NOT COALESCE(s.transport_access_suspended, false)
       AND COALESCE(s.auto_assigned_stop_id, s.primary_stop_id) IS NOT NULL
       AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
       AND NOT EXISTS (SELECT 1 FROM bus_reservations b WHERE b.student_id = s.id AND b.shift_id = t.shift_id AND b.reservation_date = v_day)
       AND NOT EXISTS (
         SELECT 1 FROM public.trip_rider_overrides o
          WHERE o.is_active = true
            AND o.rider_kind = 'STUDENT'
            AND o.student_id = s.id
            AND o.override_date = v_day
            AND o.scope IN ('FULL_DAY', sh.direction)
       )
       AND student_pays_per_trip(s.id)
     ORDER BY s.id, t.shift_id, t.id
  LOOP
    BEGIN
      v_res := book_paid_ride(r.student_id, r.trip_id);
      IF (v_res->>'ok')::BOOLEAN THEN v_booked := v_booked + 1; ELSIF v_res->>'code' = 'INSUFFICIENT_BALANCE' THEN v_short := v_short + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_short := v_short + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object('booked', v_booked, 'short', v_short);
END;
$$;

CREATE OR REPLACE FUNCTION public.book_paid_ride(p_student_id TEXT, p_trip_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t RECORD; s RECORD; v_id TEXT; v_fare BIGINT; v_free BIGINT; v_dues BIGINT; v_board TEXT; v_taken INT;
BEGIN
  IF NOT student_pays_per_trip(p_student_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_PER_TRIP', 'error', 'You are not on pay per trip.'); END IF;
  SELECT id, COALESCE(auto_assigned_stop_id, primary_stop_id)::text AS stop_id, COALESCE(transport_access_suspended, false) AS suspended
    INTO s FROM students WHERE id = p_student_id;
  IF s.suspended THEN RETURN jsonb_build_object('ok', false, 'code', 'SUSPENDED', 'error', 'Your transport access is suspended. Contact the transport office.'); END IF;
  IF s.stop_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_STOP', 'error', 'Set your stop first.'); END IF;
  SELECT tr.id, tr.bus_id, tr.shift_id, tr.trip_date, tr.route_id::text AS route_id, tr.status::text AS status, COALESCE(tr.manifest_locked, false) AS locked,
         sh.start_time, sh.booking_cutoff_minutes, sh.direction, b.capacity
    INTO t FROM trips tr LEFT JOIN shifts sh ON sh.id = tr.shift_id LEFT JOIN buses b ON b.id = tr.bus_id
   WHERE tr.id::text = p_trip_id;
  IF NOT FOUND OR t.status IN ('CANCELLED', 'COMPLETED') OR t.bus_id IS NULL OR t.locked THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_RIDE', 'error', 'This ride is not available.');
  END IF;
  IF t.direction IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.trip_rider_overrides o
     WHERE o.is_active = true
       AND o.rider_kind = 'STUDENT'
       AND o.student_id = p_student_id
       AND o.override_date = t.trip_date
       AND o.scope IN ('FULL_DAY', t.direction)
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'OVERRIDDEN_BY_INTER_CAMPUS',
      'error', 'You are assigned to an inter-campus shuttle during this time, so your regular ride is paused.');
  END IF;
  IF t.start_time IS NULL OR now() >= ((t.trip_date + t.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => COALESCE(t.booking_cutoff_minutes, 30)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CUTOFF', 'error', 'Booking for this ride has closed.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM route_stops rs WHERE rs.route_id::text = t.route_id AND rs.stop_id::text = s.stop_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_RIDE', 'error', 'This bus does not stop at your stop.');
  END IF;
  IF EXISTS (SELECT 1 FROM bus_reservations WHERE student_id = p_student_id AND shift_id = t.shift_id AND reservation_date = t.trip_date AND status NOT IN ('CANCELLED', 'SWITCHED')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY', 'error', 'You already have a ride in this shift.');
  END IF;
  IF t.capacity IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM bus_reservations WHERE trip_id = t.id AND status NOT IN ('CANCELLED', 'SWITCHED', 'ABSENT');
    IF v_taken >= t.capacity THEN RETURN jsonb_build_object('ok', false, 'code', 'FULL', 'error', 'This bus is full.'); END IF;
  END IF;
  SELECT f.fare_paise INTO v_fare FROM ride_fare(p_student_id, t.route_id) f;
  IF v_fare IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'FARE_NOT_SET', 'error', 'The fare for your stop is not set yet. Contact the transport office.'); END IF;
  SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_student_id;
  v_dues := wallet_dues(p_student_id);
  IF COALESCE(v_free, 0) - v_dues < v_fare THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE', 'error', 'Not enough money in your wallet.',
      'farePaise', v_fare, 'duesPaise', v_dues, 'shortPaise', v_fare + v_dues - GREATEST(COALESCE(v_free, 0), 0));
  END IF;
  IF t.direction = 'CAMPUS_TO_HOME' THEN
    SELECT st.id::text INTO v_board FROM stops st WHERE st.name ILIKE '%campus%' ORDER BY st.id LIMIT 1;
  END IF;
  v_board := COALESCE(v_board, s.stop_id);
  BEGIN
    INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
    VALUES (p_student_id, t.id, t.bus_id, v_board, t.shift_id, t.trip_date, 'PAID_RIDE', 'ASSIGNED')
    ON CONFLICT (student_id, shift_id, reservation_date) DO UPDATE
      SET status = 'ASSIGNED', trip_id = EXCLUDED.trip_id, bus_id = EXCLUDED.bus_id, boarding_stop_id = EXCLUDED.boarding_stop_id,
          assigned_by = 'PAID_RIDE', cancelled_at = NULL, cancel_reason = NULL, override_trip_group_id = NULL, chosen_seat = NULL
      WHERE bus_reservations.status IN ('CANCELLED', 'SWITCHED')
    RETURNING id::text INTO v_id;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'INSUFFICIENT_BALANCE' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE', 'error', 'Not enough money in your wallet.', 'farePaise', v_fare);
    END IF;
    IF SQLERRM = 'FARE_NOT_SET' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'FARE_NOT_SET', 'error', 'The fare for your stop is not set yet. Contact the transport office.');
    END IF;
    RAISE;
  END;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'ALREADY', 'error', 'You already have a ride in this shift.'); END IF;
  RETURN jsonb_build_object('ok', true, 'reservationId', v_id, 'farePaise', v_fare);
END;
$$;

-- ─── 8. Updated Super Admin Atomic RPCs (multi-day + sorted locks + overrides)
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

  -- Acquire sorted advisory locks to prevent deadlocks under concurrent scheduling.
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

  -- Check bus overlap across trip date and every held intermediate date (excluding legs in the same trip group).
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

  -- If this is a multi-day return leg sharing the same bus from outbound, verify the bus is also free from 00:00 until return arrival.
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

  -- Block assigning a rider who is already on another overlapping active inter-campus trip.
  v_hit := _inter_campus_rider_conflict(v_trip_group_id, v_date, v_dep, v_arr, v_student_ids, v_teacher_ids);
  IF v_hit IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'RIDER_CONFLICT', 'error', v_hit);
  END IF;

  INSERT INTO trips (
    id, trip_code, route_id, bus_id, shift_id, driver_id, conductor_id,
    trip_date, status, is_special, trip_kind,
    origin_campus_id, destination_campus_id, departure_time, arrival_time,
    title, notes, return_trip_id, trip_group_id, trip_leg, hold_fleet_until_date,
    created_by, delay_minutes, manifest_locked, current_stop_index
  ) VALUES (
    v_trip_id, v_trip_code, v_route_id, v_bus_id, NULL, v_driver_id, v_conductor_id,
    v_date, 'SCHEDULED', true, 'INTER_CAMPUS',
    v_orig, v_dest, v_dep, v_arr,
    v_title, v_notes, p_return_trip_id, v_trip_group_id, v_trip_leg, v_hold_until,
    p_actor_id, 0, false, 0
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
      'tripGroupId', v_trip_group_id,
      'tripLeg', v_trip_leg,
      'holdFleetUntilDate', v_hold_until,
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
  v_out_date DATE := (p_outbound->>'tripDate')::date;
  v_ret_date DATE := CASE WHEN p_return IS NOT NULL AND jsonb_typeof(p_return) = 'object' THEN (p_return->>'tripDate')::date ELSE NULL END;
  v_student_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_outbound->'studentIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_teacher_ids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(p_outbound->'teacherIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_override_entries JSONB := COALESCE(p_outbound->'overrideEntries', '[]'::jsonb);
  v_entry JSONB;
  v_ov_date DATE;
  v_ov_scope TEXT;
  v_cancel_summary JSONB;
  v_lock_key TEXT;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can schedule inter-campus trips.');
  END IF;

  IF v_ret_date IS NOT NULL AND (v_ret_date < v_out_date OR v_ret_date > v_out_date + 30) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Return trip date must be between departure date and 30 days later.');
  END IF;

  -- Insert outbound leg first (atomic transaction).
  v_out := _insert_one_inter_campus_leg(p_outbound, NULL, p_actor_id, p_actor_role);
  IF NOT COALESCE((v_out->>'ok')::boolean, false) THEN
    RETURN v_out;
  END IF;
  v_out_id := v_out->>'tripId';
  v_group_id := v_out->>'tripGroupId';

  -- Insert optional return leg (possibly on a different date).
  IF p_return IS NOT NULL AND jsonb_typeof(p_return) = 'object' THEN
    v_ret_id := NULLIF(trim(COALESCE(p_return->>'tripId', '')), '');
    v_ret := _insert_one_inter_campus_leg(p_return, NULL, p_actor_id, p_actor_role);
    IF NOT COALESCE((v_ret->>'ok')::boolean, false) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(v_ret->>'error', 'Could not create return leg');
    END IF;
    UPDATE trips SET return_trip_id = v_ret_id WHERE id = v_out_id;
  END IF;

  -- Check & lock rider override dates in sorted order for intermediate away days too.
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

  -- Persist durable daily-ride override rows for every (date, scope) planned by the server.
  IF jsonb_typeof(v_override_entries) = 'array' AND jsonb_array_length(v_override_entries) > 0 THEN
    FOR v_entry IN SELECT * FROM jsonb_array_elements(v_override_entries) LOOP
      v_ov_date := (v_entry->>'date')::date;
      v_ov_scope := v_entry->>'scope';
      IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN
        CONTINUE;
      END IF;

      -- Refuse if another active inter-campus trip puts the rider on a conflicting leg on an intermediate day.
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

-- Replace update & cancel signatures cleanly (no ambiguous overloads in PostgREST).
DROP FUNCTION IF EXISTS public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.super_admin_update_inter_campus_riders(
  p_trip_id TEXT,
  p_boarding_stop_id TEXT,
  p_student_ids TEXT[],
  p_teacher_ids TEXT[],
  p_actor_id TEXT,
  p_actor_role TEXT,
  p_apply_paired BOOLEAN DEFAULT true,
  p_paired_boarding_stop_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD;
  v_group_id TEXT;
  v_target RECORD;
  v_bus_cap INT;
  v_sids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_student_ids, '{}')) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_tids TEXT[] := COALESCE(ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_teacher_ids, '{}')) x WHERE NULLIF(trim(x), '') IS NOT NULL ORDER BY x), '{}');
  v_total INT := COALESCE(array_length(v_sids, 1), 0) + COALESCE(array_length(v_tids, 1), 0);
  v_count INT;
  v_hit TEXT;
  v_stop_id TEXT;
  v_updated_trip_ids TEXT[] := '{}';
  v_removed_sids TEXT[] := '{}';
  v_removed_tids TEXT[] := '{}';
  v_added_sids TEXT[] := '{}';
  v_added_tids TEXT[] := '{}';
  v_old_sids TEXT[] := '{}';
  v_old_tids TEXT[] := '{}';
  v_ov_entries RECORD;
  v_cancel_summary JSONB := '{}'::jsonb;
  v_restore_summary JSONB := '{}'::jsonb;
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
  v_group_id := COALESCE(t.trip_group_id, t.id);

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

  -- Snapshot old riders on this trip before updating.
  SELECT COALESCE(array_agg(DISTINCT student_id), '{}') INTO v_old_sids
    FROM bus_reservations WHERE trip_id = p_trip_id AND status NOT IN ('CANCELLED', 'SWITCHED');
  SELECT COALESCE(array_agg(DISTINCT user_id), '{}') INTO v_old_tids
    FROM teacher_reservations WHERE trip_id = p_trip_id AND status <> 'CANCELLED';

  SELECT COALESCE(array_agg(x), '{}') INTO v_removed_sids FROM unnest(v_old_sids) x WHERE NOT (x = ANY (v_sids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_removed_tids FROM unnest(v_old_tids) x WHERE NOT (x = ANY (v_tids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_added_sids FROM unnest(v_sids) x WHERE NOT (x = ANY (v_old_sids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_added_tids FROM unnest(v_tids) x WHERE NOT (x = ANY (v_old_tids));

  FOR v_target IN
    SELECT * FROM trips tr
     WHERE (tr.id = p_trip_id OR (p_apply_paired AND tr.trip_group_id = v_group_id))
       AND COALESCE(tr.trip_kind, 'REGULAR') = 'INTER_CAMPUS'
       AND tr.status NOT IN ('COMPLETED', 'CANCELLED')
     ORDER BY tr.trip_date, tr.departure_time
     FOR UPDATE
  LOOP
    SELECT capacity INTO v_bus_cap FROM buses WHERE id = v_target.bus_id;
    IF COALESCE(v_bus_cap, 0) < v_total THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'CAPACITY_EXCEEDED',
        'error', format('Allocated bus has %s seats; remove %s rider(s) or schedule another trip.', COALESCE(v_bus_cap, 0), v_total - COALESCE(v_bus_cap, 0)));
    END IF;

    IF EXISTS (
      SELECT 1 FROM bus_reservations
       WHERE trip_id = v_target.id AND status IN ('BOARDED', 'ALIGHTED', 'COMPLETED')
         AND NOT (student_id = ANY (v_sids))
    ) OR EXISTS (
      SELECT 1 FROM teacher_reservations
       WHERE trip_id = v_target.id AND status = 'BOARDED'
         AND NOT (user_id = ANY (v_tids))
    ) THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Riders who already boarded cannot be removed.');
    END IF;

    -- Prevent double-booking newly added riders on overlapping inter-campus trips.
    IF (COALESCE(array_length(v_added_sids, 1), 0) > 0 OR COALESCE(array_length(v_added_tids, 1), 0) > 0) THEN
      v_hit := _inter_campus_rider_conflict(v_group_id, v_target.trip_date, v_target.departure_time, v_target.arrival_time, v_added_sids, v_added_tids);
      IF v_hit IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'RIDER_CONFLICT', 'error', v_hit);
      END IF;
    END IF;

    v_stop_id := CASE
      WHEN v_target.id = p_trip_id THEN p_boarding_stop_id
      ELSE COALESCE(NULLIF(p_paired_boarding_stop_id, ''), p_boarding_stop_id)
    END;

    UPDATE bus_reservations
       SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'REMOVED_BY_SUPER_ADMIN', chosen_seat = NULL
     WHERE trip_id = v_target.id
       AND status IN ('ASSIGNED', 'SEAT_SELECTED')
       AND NOT (student_id = ANY (v_sids));

    IF COALESCE(array_length(v_sids, 1), 0) > 0 THEN
      INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
      SELECT sid, v_target.id, v_target.bus_id, v_stop_id, NULL, v_target.trip_date, 'SUPER_ADMIN_INTER_CAMPUS', 'ASSIGNED'
        FROM unnest(v_sids) sid
      ON CONFLICT (student_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
        SET status = CASE WHEN bus_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE bus_reservations.status END,
            cancelled_at = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancelled_at END,
            cancel_reason = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancel_reason END,
            boarding_stop_id = EXCLUDED.boarding_stop_id;
    END IF;

    UPDATE teacher_reservations
       SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'REMOVED_BY_SUPER_ADMIN', chosen_seat = NULL
     WHERE trip_id = v_target.id
       AND status = 'ASSIGNED'
       AND NOT (user_id = ANY (v_tids));

    IF COALESCE(array_length(v_tids, 1), 0) > 0 THEN
      INSERT INTO teacher_reservations (user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, status)
      SELECT tid, v_target.id, v_target.bus_id, NULL, v_target.trip_date, v_stop_id, 'ASSIGNED'
        FROM unnest(v_tids) tid
      ON CONFLICT (user_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
        SET status = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE teacher_reservations.status END,
            cancelled_at = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN NULL ELSE teacher_reservations.cancelled_at END,
            cancel_reason = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN NULL ELSE teacher_reservations.cancel_reason END,
            boarding_stop_id = EXCLUDED.boarding_stop_id;
    END IF;

    v_updated_trip_ids := array_append(v_updated_trip_ids, v_target.id);
  END LOOP;

  -- Sync overrides when updating the whole trip group (or the single leg).
  IF p_apply_paired THEN
    -- Deactivate overrides for removed riders & restore their eligible daily rides.
    IF COALESCE(array_length(v_removed_sids, 1), 0) > 0 THEN
      UPDATE public.trip_rider_overrides
         SET is_active = false, cleared_at = now()
       WHERE trip_group_id = v_group_id AND is_active = true
         AND rider_kind = 'STUDENT' AND student_id = ANY (v_removed_sids);
    END IF;
    IF COALESCE(array_length(v_removed_tids, 1), 0) > 0 THEN
      UPDATE public.trip_rider_overrides
         SET is_active = false, cleared_at = now()
       WHERE trip_group_id = v_group_id AND is_active = true
         AND rider_kind = 'TEACHER' AND user_id = ANY (v_removed_tids);
    END IF;
    IF COALESCE(array_length(v_removed_sids, 1), 0) > 0 OR COALESCE(array_length(v_removed_tids, 1), 0) > 0 THEN
      v_restore_summary := _restore_overridden_regular_rides(v_group_id, v_removed_sids, v_removed_tids);
    END IF;

    -- Clone this group's distinct (override_date, scope) template onto newly added riders.
    IF COALESCE(array_length(v_added_sids, 1), 0) > 0 OR COALESCE(array_length(v_added_tids, 1), 0) > 0 THEN
      FOR v_ov_entries IN
        SELECT DISTINCT override_date, scope, trip_id, reason
          FROM public.trip_rider_overrides
         WHERE trip_group_id = v_group_id AND is_active = true
      LOOP
        IF COALESCE(array_length(v_added_sids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_ov_entries.trip_id, 'STUDENT', sid, NULL, v_ov_entries.override_date, v_ov_entries.scope, true, v_ov_entries.reason, p_actor_id
            FROM unnest(v_added_sids) sid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL;
        END IF;
        IF COALESCE(array_length(v_added_tids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_ov_entries.trip_id, 'TEACHER', NULL, tid, v_ov_entries.override_date, v_ov_entries.scope, true, v_ov_entries.reason, p_actor_id
            FROM unnest(v_added_tids) tid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL;
        END IF;
      END LOOP;
      v_cancel_summary := _cancel_overridden_regular_rides(v_group_id, v_added_sids, v_added_tids);
    END IF;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor_id, p_actor_role, 'INTER_CAMPUS_RIDERS_UPDATED', 'Trip', p_trip_id,
    jsonb_build_object(
      'tripGroupId', v_group_id,
      'updatedTripIds', v_updated_trip_ids,
      'students', COALESCE(array_length(v_sids, 1), 0),
      'teachers', COALESCE(array_length(v_tids, 1), 0),
      'overrides', v_cancel_summary,
      'restored', v_restore_summary
    ),
    'Inter-campus passenger roster updated by Super Admin'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'tripId', p_trip_id,
    'tripGroupId', v_group_id,
    'updatedTripIds', v_updated_trip_ids,
    'busId', t.bus_id,
    'overrides', v_cancel_summary,
    'restored', v_restore_summary
  );
END;
$$;

DROP FUNCTION IF EXISTS public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.super_admin_cancel_inter_campus_trip(
  p_trip_id TEXT,
  p_reason TEXT,
  p_actor_id TEXT,
  p_actor_role TEXT,
  p_cancel_paired BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t RECORD;
  v_group_id TEXT;
  v_target RECORD;
  v_released INT := 0;
  v_cnt INT := 0;
  v_cancelled_ids TEXT[] := '{}';
  v_remaining_active INT := 0;
  v_restore_summary JSONB := '{}'::jsonb;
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
  v_group_id := COALESCE(t.trip_group_id, t.id);

  FOR v_target IN
    SELECT * FROM trips tr
     WHERE (tr.id = p_trip_id OR (p_cancel_paired AND tr.trip_group_id = v_group_id))
       AND COALESCE(tr.trip_kind, 'REGULAR') = 'INTER_CAMPUS'
       AND tr.status IN ('SCHEDULED', 'DELAYED')
     ORDER BY tr.trip_date, tr.departure_time
     FOR UPDATE
  LOOP
    UPDATE trips SET status = 'CANCELLED', hold_fleet_until_date = NULL WHERE id = v_target.id;
    UPDATE bus_reservations
       SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'RUN_CANCELLED', chosen_seat = NULL
     WHERE trip_id = v_target.id AND status NOT IN ('CANCELLED', 'BOARDED', 'ALIGHTED', 'COMPLETED');
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    v_released := v_released + v_cnt;

    UPDATE teacher_reservations
       SET status = 'CANCELLED', cancelled_at = now(), cancel_reason = 'RUN_CANCELLED', chosen_seat = NULL
     WHERE trip_id = v_target.id AND status = 'ASSIGNED';

    UPDATE dynamic_route_plans SET status = 'CANCELLED', updated_at = now() WHERE trip_id = v_target.id;

    v_cancelled_ids := array_append(v_cancelled_ids, v_target.id);

    INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
    VALUES (
      p_actor_id, p_actor_role, 'INTER_CAMPUS_TRIP_CANCELLED', 'Trip', v_target.id,
      COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Inter-campus trip cancelled by Super Admin')
    );
  END LOOP;

  -- Check if any active leg remains in this trip group.
  SELECT count(*) INTO v_remaining_active
    FROM trips
   WHERE trip_group_id = v_group_id
     AND status NOT IN ('CANCELLED', 'COMPLETED');

  IF v_remaining_active = 0 THEN
    -- Whole trip (single or round-trip) is cancelled -> deactivate all overrides & restore eligible daily rides.
    UPDATE public.trip_rider_overrides
       SET is_active = false, cleared_at = now()
     WHERE trip_group_id = v_group_id AND is_active = true;

    v_restore_summary := _restore_overridden_regular_rides(v_group_id, NULL, NULL);

    IF COALESCE((v_restore_summary->>'studentsRestored')::int, 0) > 0
       OR COALESCE((v_restore_summary->>'teachersRestored')::int, 0) > 0 THEN
      INSERT INTO public.audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
      VALUES (
        p_actor_id, p_actor_role, 'INTER_CAMPUS_DAILY_RIDE_RESTORED', 'Trip', p_trip_id,
        v_restore_summary || jsonb_build_object('tripGroupId', v_group_id),
        'Restored eligible regular daily rides after inter-campus trip cancellation'
      );
    END IF;
  ELSIF t.trip_leg = 'RETURN' THEN
    -- Return leg cancelled alone -> clear the multi-day fleet hold on outbound leg.
    UPDATE trips SET hold_fleet_until_date = NULL WHERE trip_group_id = v_group_id AND trip_leg = 'OUTBOUND';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tripId', p_trip_id,
    'tripGroupId', v_group_id,
    'cancelledTripIds', v_cancelled_ids,
    'released', v_released,
    'restored', v_restore_summary
  );
END;
$$;

REVOKE ALL ON FUNCTION public._cancel_overridden_regular_rides(TEXT, TEXT[], TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._restore_overridden_regular_rides(TEXT, TEXT[], TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._inter_campus_rider_conflict(TEXT, DATE, TIME, TIME, TEXT[], TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._dispatch_overlaps_window(DATE, TEXT, TIME, TIME, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.teacher_chart_tick(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_book_paid_rides(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.book_paid_ride(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._insert_one_inter_campus_leg(JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.boarding_chart_tick(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.teacher_chart_tick(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.auto_book_paid_rides(TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.book_paid_ride(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_create_inter_campus_trip(JSONB, JSONB, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT, BOOLEAN, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

COMMIT;
