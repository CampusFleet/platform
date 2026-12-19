-- Multi-bus convoy support for Super Admin Inter-Campus Trips (atomic creation & cutoff collapse).
-- Target: production Supabase project zdjooiztjzmbiwaknfir.
-- Re-run safe.

BEGIN;

-- ─── 1. Convoy ordering metadata on public.trips ─────────────────────────────
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS convoy_index INT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS convoy_size INT NOT NULL DEFAULT 1;

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_convoy_bounds_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_convoy_bounds_check
  CHECK (convoy_index >= 1 AND convoy_size >= convoy_index);

-- ─── 2. Atomic multi-bus convoy creation RPC ─────────────────────────────────
-- Accepts arrays of outbound legs (1..k) and optional paired return legs (0 or k).
-- Acquires all bus/rider advisory locks in one strictly sorted pass (zero deadlock).
CREATE OR REPLACE FUNCTION public.super_admin_create_inter_campus_convoy(
  p_outbound_legs JSONB,
  p_return_legs JSONB DEFAULT '[]'::jsonb,
  p_actor_id TEXT DEFAULT NULL,
  p_actor_role TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_out_len INT := CASE WHEN jsonb_typeof(p_outbound_legs) = 'array' THEN jsonb_array_length(p_outbound_legs) ELSE 0 END;
  v_ret_len INT := CASE WHEN jsonb_typeof(p_return_legs) = 'array' THEN jsonb_array_length(p_return_legs) ELSE 0 END;
  v_first JSONB;
  v_group_id TEXT;
  v_rsvp_required BOOLEAN;
  v_out_date DATE;
  v_ret_date DATE := NULL;
  v_override_entries JSONB;
  v_all_student_ids TEXT[] := '{}';
  v_all_teacher_ids TEXT[] := '{}';
  v_seen_stu TEXT[] := '{}';
  v_seen_tea TEXT[] := '{}';
  v_leg JSONB;
  v_leg_sids TEXT[];
  v_leg_tids TEXT[];
  v_res JSONB;
  v_out_ids TEXT[] := '{}';
  v_ret_ids TEXT[] := '{}';
  v_bus_ids BIGINT[] := '{}';
  v_lock_key TEXT;
  v_entry JSONB;
  v_ov_date DATE;
  v_ov_scope TEXT;
  v_cancel_summary JSONB;
  i INT;
BEGIN
  IF COALESCE(p_actor_role, '') <> 'super_admin'
     OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor_id AND role = 'super_admin') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'Only Super Admin can schedule inter-campus trips.');
  END IF;

  IF v_out_len < 1 OR v_out_len > 10 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Convoy must contain between 1 and 10 buses.');
  END IF;
  IF v_ret_len < 0 OR v_ret_len > 10 THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Return convoy must contain between 0 and 10 buses.');
  END IF;

  v_first := p_outbound_legs->0;
  v_group_id := COALESCE(NULLIF(trim(COALESCE(v_first->>'tripGroupId', '')), ''), NULLIF(trim(COALESCE(v_first->>'tripId', '')), ''));
  v_rsvp_required := COALESCE((v_first->>'rsvpRequired')::boolean, false);
  v_out_date := (v_first->>'tripDate')::date;
  v_override_entries := CASE WHEN jsonb_typeof(v_first->'overrideEntries') = 'array' THEN v_first->'overrideEntries' ELSE '[]'::jsonb END;
  IF v_ret_len > 0 THEN
    v_ret_date := (p_return_legs->0->>'tripDate')::date;
    IF v_ret_date < v_out_date OR v_ret_date > v_out_date + 30 THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Return trip date must be between departure date and 30 days later.');
    END IF;
  END IF;

  -- Validate no rider OR bus is duplicated across multiple outbound legs inside the same convoy.
  FOR i IN 0 .. v_out_len - 1 LOOP
    v_leg := p_outbound_legs->i;
    IF (v_leg->>'busId')::bigint = ANY (v_bus_ids) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'A bus cannot be assigned twice inside the same convoy.');
    END IF;
    v_bus_ids := array_append(v_bus_ids, (v_leg->>'busId')::bigint);
    v_leg_sids := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(v_leg->'studentIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');
    v_leg_tids := COALESCE(ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(COALESCE(v_leg->'teacherIds', '[]'::jsonb)) x WHERE NULLIF(trim(x), '') IS NOT NULL), '{}');

    IF EXISTS (SELECT 1 FROM unnest(v_leg_sids) x WHERE x = ANY (v_seen_stu)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'A student cannot be placed on two buses in the same convoy.');
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(v_leg_tids) x WHERE x = ANY (v_seen_tea)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'A teacher cannot be placed on two buses in the same convoy.');
    END IF;

    v_seen_stu := v_seen_stu || v_leg_sids;
    v_seen_tea := v_seen_tea || v_leg_tids;
  END LOOP;
  -- Validate no bus is duplicated across return legs either.
  v_bus_ids := '{}';
  IF v_ret_len > 0 THEN
    FOR i IN 0 .. v_ret_len - 1 LOOP
      v_leg := p_return_legs->i;
      IF (v_leg->>'busId')::bigint = ANY (v_bus_ids) THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'A bus cannot be assigned twice inside the return convoy.');
      END IF;
      v_bus_ids := array_append(v_bus_ids, (v_leg->>'busId')::bigint);
    END LOOP;
  END IF;
  v_bus_ids := '{}';
  v_all_student_ids := v_seen_stu;
  v_all_teacher_ids := v_seen_tea;

  -- Pre-acquire ALL advisory locks for every bus & rider across the entire convoy date span in sorted order.
  FOR v_lock_key IN
    SELECT DISTINCT k FROM (
      SELECT 'ic_bus:' || (l->>'busId') || ':' || d::date::text AS k
        FROM jsonb_array_elements(p_outbound_legs) l,
             generate_series((l->>'tripDate')::date, COALESCE(NULLIF(trim(COALESCE(l->>'holdFleetUntilDate', '')), '')::date, (l->>'tripDate')::date), interval '1 day') d
      UNION ALL
      SELECT 'ic_bus:' || (l->>'busId') || ':' || (l->>'tripDate')
        FROM jsonb_array_elements(COALESCE(p_return_legs, '[]'::jsonb)) l
      UNION ALL
      SELECT 'ic_stu:' || sid || ':' || d::date::text
        FROM unnest(v_all_student_ids) sid,
             generate_series(v_out_date, COALESCE(v_ret_date, v_out_date), interval '1 day') d
      UNION ALL
      SELECT 'ic_tea:' || tid || ':' || d::date::text
        FROM unnest(v_all_teacher_ids) tid,
             generate_series(v_out_date, COALESCE(v_ret_date, v_out_date), interval '1 day') d
    ) keys
    ORDER BY k
  LOOP
    PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));
  END LOOP;

  -- Insert all outbound legs atomically.
  FOR i IN 0 .. v_out_len - 1 LOOP
    v_leg := p_outbound_legs->i;
    v_res := _insert_one_inter_campus_leg(v_leg, NULL, p_actor_id, p_actor_role);
    IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(v_res->>'error', 'Could not allocate convoy bus.');
    END IF;
    UPDATE public.trips
       SET convoy_index = i + 1,
           convoy_size = v_out_len
     WHERE id = (v_res->>'tripId');
    v_out_ids := array_append(v_out_ids, v_res->>'tripId');
    v_bus_ids := array_append(v_bus_ids, (v_res->>'busId')::bigint);
  END LOOP;

  -- Insert paired return legs (linking outbound bus i -> return bus i).
  IF v_ret_len > 0 THEN
    FOR i IN 0 .. v_ret_len - 1 LOOP
      v_leg := p_return_legs->i;
      v_res := _insert_one_inter_campus_leg(v_leg, NULL, p_actor_id, p_actor_role);
      IF NOT COALESCE((v_res->>'ok')::boolean, false) THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = COALESCE(v_res->>'error', 'Could not allocate return convoy bus.');
      END IF;
      UPDATE public.trips
         SET convoy_index = i + 1,
             convoy_size = v_ret_len
       WHERE id = (v_res->>'tripId');
      IF v_ret_len = v_out_len THEN
        UPDATE public.trips
           SET return_trip_id = (v_res->>'tripId')
         WHERE id = v_out_ids[i + 1];
      ELSIF i = 0 THEN
        UPDATE public.trips
           SET return_trip_id = (v_res->>'tripId')
         WHERE id = v_out_ids[1];
      END IF;
      v_ret_ids := array_append(v_ret_ids, v_res->>'tripId');
    END LOOP;
  END IF;

  -- Mandatory trips (rsvp_required = false) apply overrides immediately across the entire convoy roster.
  v_cancel_summary := jsonb_build_object('studentsCancelled', 0, 'teachersCancelled', 0, 'deferredUntilAccept', v_rsvp_required);
  IF NOT v_rsvp_required THEN
    IF jsonb_typeof(v_override_entries) = 'array' AND jsonb_array_length(v_override_entries) > 0 THEN
      FOR v_entry IN SELECT * FROM jsonb_array_elements(v_override_entries) LOOP
        v_ov_date := (v_entry->>'date')::date;
        v_ov_scope := v_entry->>'scope';
        IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN CONTINUE; END IF;

        IF v_ov_date > v_out_date AND (v_ret_date IS NULL OR v_ov_date < v_ret_date) THEN
          IF EXISTS (
            SELECT 1 FROM public.trip_rider_overrides o
             WHERE o.is_active = true
               AND o.trip_group_id <> v_group_id
               AND o.override_date = v_ov_date
               AND (
                 (o.rider_kind = 'STUDENT' AND o.student_id = ANY (v_all_student_ids))
                 OR (o.rider_kind = 'TEACHER' AND o.user_id = ANY (v_all_teacher_ids))
               )
          ) THEN
            RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = format('One or more riders are already away on another inter-campus trip on %s.', v_ov_date::text);
          END IF;
        END IF;

        IF COALESCE(array_length(v_all_student_ids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_out_ids[1], 'STUDENT', sid, NULL, v_ov_date, v_ov_scope, true,
                 COALESCE(NULLIF(trim(COALESCE(v_first->>'title', '')), ''), 'Inter-campus shuttle'),
                 p_actor_id
            FROM unnest(v_all_student_ids) sid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL, reason = EXCLUDED.reason;
        END IF;

        IF COALESCE(array_length(v_all_teacher_ids, 1), 0) > 0 THEN
          INSERT INTO public.trip_rider_overrides (
            trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
          )
          SELECT v_group_id, v_out_ids[1], 'TEACHER', NULL, tid, v_ov_date, v_ov_scope, true,
                 COALESCE(NULLIF(trim(COALESCE(v_first->>'title', '')), ''), 'Inter-campus shuttle'),
                 p_actor_id
            FROM unnest(v_all_teacher_ids) tid
          ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
            SET is_active = true, cleared_at = NULL, reason = EXCLUDED.reason;
        END IF;
      END LOOP;
    END IF;

    v_cancel_summary := _cancel_overridden_regular_rides(v_group_id, v_all_student_ids, v_all_teacher_ids);
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'tripGroupId', v_group_id,
    'outboundTripIds', v_out_ids,
    'returnTripIds', v_ret_ids,
    'busIds', v_bus_ids,
    'overrides', v_cancel_summary
  );
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE IN ('P0001', 'P0002') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', 409,
      'code', CASE WHEN SQLSTATE = 'P0002' THEN 'RIDER_CONFLICT' ELSE 'CONVOY_CONFLICT' END,
      'error', SQLERRM
    );
  END IF;
  RAISE;
END;
$$;

-- ─── 3. Atomic convoy collapse helper (called at RSVP cutoff) ────────────────
-- Moves all confirmed riders from redundant leg(s) onto p_target_trip_id and cancels the surplus leg(s).
CREATE OR REPLACE FUNCTION public.collapse_inter_campus_convoy(
  p_target_trip_id TEXT,
  p_source_trip_ids TEXT[],
  p_new_bus_id BIGINT,
  p_new_driver_id TEXT,
  p_new_conductor_id TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target RECORD;
  v_moved_stu INT := 0;
  v_moved_tea INT := 0;
  v_bus_cap INT := 0;
  v_total INT := 0;
  v_src_id TEXT;
BEGIN
  SELECT * INTO v_target FROM public.trips WHERE id = p_target_trip_id FOR UPDATE;
  IF NOT FOUND OR COALESCE(v_target.trip_kind, 'REGULAR') <> 'INTER_CAMPUS' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Target convoy trip not found.');
  END IF;

  SELECT capacity INTO v_bus_cap FROM public.buses WHERE id = p_new_bus_id;
  IF NOT FOUND OR COALESCE(v_bus_cap, 0) < 1 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Target bus not found.');
  END IF;

  -- Lock source trips.
  IF COALESCE(array_length(p_source_trip_ids, 1), 0) > 0 THEN
    PERFORM 1 FROM public.trips WHERE id = ANY (p_source_trip_ids) FOR UPDATE;
  END IF;

  -- Move confirmed student reservations onto target trip.
  IF COALESCE(array_length(p_source_trip_ids, 1), 0) > 0 THEN
    UPDATE public.bus_reservations br
       SET trip_id = p_target_trip_id,
           bus_id = p_new_bus_id,
           chosen_seat = NULL
     WHERE br.trip_id = ANY (p_source_trip_ids)
       AND br.status NOT IN ('CANCELLED', 'SWITCHED')
       AND br.rsvp_status IN ('ACCEPTED', 'NOT_REQUIRED')
       AND NOT EXISTS (
         SELECT 1 FROM public.bus_reservations ex
          WHERE ex.trip_id = p_target_trip_id
            AND ex.student_id = br.student_id
            AND ex.status NOT IN ('CANCELLED', 'SWITCHED')
       );
    GET DIAGNOSTICS v_moved_stu = ROW_COUNT;

    UPDATE public.teacher_reservations tr
       SET trip_id = p_target_trip_id,
           bus_id = p_new_bus_id,
           chosen_seat = NULL
     WHERE tr.trip_id = ANY (p_source_trip_ids)
       AND tr.status <> 'CANCELLED'
       AND tr.rsvp_status IN ('ACCEPTED', 'NOT_REQUIRED')
       AND NOT EXISTS (
         SELECT 1 FROM public.teacher_reservations ex
          WHERE ex.trip_id = p_target_trip_id
            AND ex.user_id = tr.user_id
            AND ex.status <> 'CANCELLED'
       );
    GET DIAGNOSTICS v_moved_tea = ROW_COUNT;
  END IF;

  -- Verify final headcount fits target bus before committing.
  SELECT
    (SELECT count(*) FROM public.bus_reservations WHERE trip_id = p_target_trip_id AND status NOT IN ('CANCELLED', 'SWITCHED'))
    +
    (SELECT count(*) FROM public.teacher_reservations WHERE trip_id = p_target_trip_id AND status <> 'CANCELLED')
    INTO v_total;
  IF v_total > v_bus_cap THEN
    RAISE EXCEPTION 'Target bus capacity (%) is smaller than confirmed riders (%).', v_bus_cap, v_total;
  END IF;

  UPDATE public.bus_reservations
     SET bus_id = p_new_bus_id, chosen_seat = NULL
   WHERE trip_id = p_target_trip_id AND status NOT IN ('CANCELLED', 'SWITCHED');

  UPDATE public.teacher_reservations
     SET bus_id = p_new_bus_id, chosen_seat = NULL
   WHERE trip_id = p_target_trip_id AND status <> 'CANCELLED';

  UPDATE public.trips
     SET bus_id = p_new_bus_id,
         driver_id = p_new_driver_id,
         conductor_id = p_new_conductor_id,
         convoy_index = 1,
         convoy_size = 1,
         rsvp_optimization_note = COALESCE(p_note, rsvp_optimization_note)
   WHERE id = p_target_trip_id;

  IF COALESCE(array_length(p_source_trip_ids, 1), 0) > 0 THEN
    FOREACH v_src_id IN ARRAY p_source_trip_ids LOOP
      UPDATE public.trips
         SET status = 'CANCELLED',
             hold_fleet_until_date = NULL,
             ended_by = 'AUTO_COLLAPSED',
             rsvp_optimized_at = now(),
             rsvp_optimization_note = COALESCE(p_note, 'Collapsed into single bus at cutoff.')
       WHERE id = v_src_id;
      UPDATE public.dynamic_route_plans
         SET status = 'CANCELLED', updated_at = now()
       WHERE trip_id = v_src_id;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'targetTripId', p_target_trip_id,
    'totalRiders', v_total,
    'movedStudents', v_moved_stu,
    'movedTeachers', v_moved_tea
  );
END;
$$;

REVOKE ALL ON FUNCTION public.super_admin_create_inter_campus_convoy(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.collapse_inter_campus_convoy(TEXT, TEXT[], BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.super_admin_create_inter_campus_convoy(JSONB, JSONB, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.collapse_inter_campus_convoy(TEXT, TEXT[], BIGINT, TEXT, TEXT, TEXT) TO service_role;

COMMIT;
