-- Inter-campus Edit Riders & Cancel Trip email/RSVP fixes:
-- 1. Allow 'IC_REMOVED' ("We regret to inform you") template in notification_emails.
-- 2. Fix super_admin_update_inter_campus_riders so:
--    - Convoy edits only sync the edited leg + its directly paired return/outbound leg (never sibling buses).
--    - Newly added / re-added riders during an open RSVP window receive rsvp_status = 'INVITED' + hashed token
--      (and their regular daily bus stays safe until they accept!).
--    - Removed riders have rsvp_token_hash/expires_at scrubbed and INVITED -> EXPIRED.
--    - Returns exact added/removed IDs + inviteMode for server-side emails & notifications.
-- 3. Fix super_admin_cancel_inter_campus_trip to scrub rsvp_token_hash/expires_at and expire INVITED rows.
-- Target: production Supabase project zdjooiztjzmbiwaknfir.
-- Re-run safe.

BEGIN;

-- ─── 1. Add IC_REMOVED template to notification_emails ───────────────────────
ALTER TABLE public.notification_emails DROP CONSTRAINT IF EXISTS notification_emails_template_check;
ALTER TABLE public.notification_emails ADD CONSTRAINT notification_emails_template_check
  CHECK (template IN ('IC_INVITE', 'IC_REMINDER', 'IC_FINAL_BUS', 'IC_CANCELLED', 'IC_REMOVED'));

-- ─── 2. Update super_admin_update_inter_campus_riders ────────────────────────
DROP FUNCTION IF EXISTS public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT, BOOLEAN, TEXT);
CREATE OR REPLACE FUNCTION public.super_admin_update_inter_campus_riders(
  p_trip_id TEXT,
  p_boarding_stop_id TEXT,
  p_student_ids TEXT[],
  p_teacher_ids TEXT[],
  p_actor_id TEXT,
  p_actor_role TEXT,
  p_apply_paired BOOLEAN DEFAULT true,
  p_paired_boarding_stop_id TEXT DEFAULT NULL,
  p_student_token_hashes JSONB DEFAULT '{}'::jsonb,
  p_teacher_token_hashes JSONB DEFAULT '{}'::jsonb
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
  v_invite_mode BOOLEAN := false;
  v_stu_hashes JSONB := CASE WHEN jsonb_typeof(p_student_token_hashes) = 'object' THEN p_student_token_hashes ELSE '{}'::jsonb END;
  v_tea_hashes JSONB := CASE WHEN jsonb_typeof(p_teacher_token_hashes) = 'object' THEN p_teacher_token_hashes ELSE '{}'::jsonb END;
  v_entry JSONB;
  v_ov_date DATE;
  v_ov_scope TEXT;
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

  v_invite_mode := COALESCE(t.rsvp_required, false)
    AND NOT COALESCE(t.manifest_locked, false)
    AND (t.rsvp_cutoff_at IS NULL OR now() < t.rsvp_cutoff_at);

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

  -- Snapshot old active riders on the edited trip leg before updating.
  SELECT COALESCE(array_agg(DISTINCT student_id), '{}') INTO v_old_sids
    FROM bus_reservations WHERE trip_id = p_trip_id AND status NOT IN ('CANCELLED', 'SWITCHED');
  SELECT COALESCE(array_agg(DISTINCT user_id), '{}') INTO v_old_tids
    FROM teacher_reservations WHERE trip_id = p_trip_id AND status <> 'CANCELLED';

  SELECT COALESCE(array_agg(x), '{}') INTO v_removed_sids FROM unnest(v_old_sids) x WHERE NOT (x = ANY (v_sids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_removed_tids FROM unnest(v_old_tids) x WHERE NOT (x = ANY (v_tids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_added_sids FROM unnest(v_sids) x WHERE NOT (x = ANY (v_old_sids));
  SELECT COALESCE(array_agg(x), '{}') INTO v_added_tids FROM unnest(v_tids) x WHERE NOT (x = ANY (v_old_tids));

  -- Scope updates strictly to the edited leg + its directly paired return/outbound leg (never sibling convoy buses).
  FOR v_target IN
    SELECT * FROM trips tr
     WHERE (
       tr.id = p_trip_id
       OR (p_apply_paired AND (tr.id = t.return_trip_id OR tr.return_trip_id = t.id))
     )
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

    -- Remove dropped students & scrub RSVP tokens immediately.
    UPDATE bus_reservations
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'REMOVED_BY_SUPER_ADMIN',
           chosen_seat = NULL,
           rsvp_status = CASE WHEN rsvp_status = 'INVITED' THEN 'EXPIRED' ELSE rsvp_status END,
           rsvp_token_hash = NULL,
           rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id
       AND status IN ('ASSIGNED', 'SEAT_SELECTED')
       AND NOT (student_id = ANY (v_sids));

    -- Insert/reactivate selected students (preserve existing RSVP status for already-active riders!).
    IF COALESCE(array_length(v_sids, 1), 0) > 0 THEN
      INSERT INTO bus_reservations (
        student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status,
        rsvp_status, rsvp_token_hash, rsvp_token_expires_at
      )
      SELECT sid, v_target.id, v_target.bus_id, v_stop_id, NULL, v_target.trip_date, 'SUPER_ADMIN_INTER_CAMPUS', 'ASSIGNED',
             CASE WHEN v_invite_mode THEN 'INVITED' ELSE 'NOT_REQUIRED' END,
             CASE WHEN v_invite_mode AND v_target.id = p_trip_id THEN NULLIF(trim(COALESCE(v_stu_hashes->>sid, '')), '') ELSE NULL END,
             CASE WHEN v_invite_mode AND v_target.id = p_trip_id THEN t.rsvp_cutoff_at ELSE NULL END
        FROM unnest(v_sids) sid
      ON CONFLICT (student_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
        SET status = CASE WHEN bus_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE bus_reservations.status END,
            cancelled_at = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancelled_at END,
            cancel_reason = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.cancel_reason END,
            boarding_stop_id = EXCLUDED.boarding_stop_id,
            bus_id = EXCLUDED.bus_id,
            rsvp_status = CASE
              WHEN bus_reservations.status = 'CANCELLED' AND v_invite_mode THEN 'INVITED'
              WHEN bus_reservations.status = 'CANCELLED' THEN 'NOT_REQUIRED'
              ELSE bus_reservations.rsvp_status
            END,
            rsvp_responded_at = CASE WHEN bus_reservations.status = 'CANCELLED' THEN NULL ELSE bus_reservations.rsvp_responded_at END,
            rsvp_token_hash = CASE
              WHEN bus_reservations.status = 'CANCELLED' AND v_invite_mode AND v_target.id = p_trip_id THEN EXCLUDED.rsvp_token_hash
              WHEN bus_reservations.status = 'CANCELLED' THEN NULL
              ELSE bus_reservations.rsvp_token_hash
            END,
            rsvp_token_expires_at = CASE
              WHEN bus_reservations.status = 'CANCELLED' AND v_invite_mode AND v_target.id = p_trip_id THEN EXCLUDED.rsvp_token_expires_at
              WHEN bus_reservations.status = 'CANCELLED' THEN NULL
              ELSE bus_reservations.rsvp_token_expires_at
            END;
    END IF;

    -- Remove dropped teachers & scrub RSVP tokens immediately.
    UPDATE teacher_reservations
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'REMOVED_BY_SUPER_ADMIN',
           chosen_seat = NULL,
           rsvp_status = CASE WHEN rsvp_status = 'INVITED' THEN 'EXPIRED' ELSE rsvp_status END,
           rsvp_token_hash = NULL,
           rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id
       AND status = 'ASSIGNED'
       AND NOT (user_id = ANY (v_tids));

    -- Insert/reactivate selected teachers (preserve existing RSVP status for already-active riders!).
    IF COALESCE(array_length(v_tids, 1), 0) > 0 THEN
      INSERT INTO teacher_reservations (
        user_id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, status,
        rsvp_status, rsvp_token_hash, rsvp_token_expires_at
      )
      SELECT tid, v_target.id, v_target.bus_id, NULL, v_target.trip_date, v_stop_id, 'ASSIGNED',
             CASE WHEN v_invite_mode THEN 'INVITED' ELSE 'NOT_REQUIRED' END,
             CASE WHEN v_invite_mode AND v_target.id = p_trip_id THEN NULLIF(trim(COALESCE(v_tea_hashes->>tid, '')), '') ELSE NULL END,
             CASE WHEN v_invite_mode AND v_target.id = p_trip_id THEN t.rsvp_cutoff_at ELSE NULL END
        FROM unnest(v_tids) tid
      ON CONFLICT (user_id, trip_id) WHERE shift_id IS NULL AND trip_id IS NOT NULL DO UPDATE
        SET status = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN 'ASSIGNED' ELSE teacher_reservations.status END,
            cancelled_at = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN NULL ELSE teacher_reservations.cancelled_at END,
            cancel_reason = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN NULL ELSE teacher_reservations.cancel_reason END,
            boarding_stop_id = EXCLUDED.boarding_stop_id,
            bus_id = EXCLUDED.bus_id,
            rsvp_status = CASE
              WHEN teacher_reservations.status = 'CANCELLED' AND v_invite_mode THEN 'INVITED'
              WHEN teacher_reservations.status = 'CANCELLED' THEN 'NOT_REQUIRED'
              ELSE teacher_reservations.rsvp_status
            END,
            rsvp_responded_at = CASE WHEN teacher_reservations.status = 'CANCELLED' THEN NULL ELSE teacher_reservations.rsvp_responded_at END,
            rsvp_token_hash = CASE
              WHEN teacher_reservations.status = 'CANCELLED' AND v_invite_mode AND v_target.id = p_trip_id THEN EXCLUDED.rsvp_token_hash
              WHEN teacher_reservations.status = 'CANCELLED' THEN NULL
              ELSE teacher_reservations.rsvp_token_hash
            END,
            rsvp_token_expires_at = CASE
              WHEN teacher_reservations.status = 'CANCELLED' AND v_invite_mode AND v_target.id = p_trip_id THEN EXCLUDED.rsvp_token_expires_at
              WHEN teacher_reservations.status = 'CANCELLED' THEN NULL
              ELSE teacher_reservations.rsvp_token_expires_at
            END;
    END IF;

    v_updated_trip_ids := array_append(v_updated_trip_ids, v_target.id);
  END LOOP;

  -- Sync regular daily ride overrides for removed riders ALWAYS (when applying to paired leg),
  -- and ONLY apply immediate overrides for newly added riders when NOT in open RSVP invite mode.
  IF p_apply_paired THEN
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

    IF NOT v_invite_mode AND (COALESCE(array_length(v_added_sids, 1), 0) > 0 OR COALESCE(array_length(v_added_tids, 1), 0) > 0) THEN
      IF jsonb_typeof(t.override_entries) = 'array' AND jsonb_array_length(t.override_entries) > 0 THEN
        FOR v_entry IN SELECT * FROM jsonb_array_elements(t.override_entries) LOOP
          v_ov_date := (v_entry->>'date')::date;
          v_ov_scope := v_entry->>'scope';
          IF v_ov_date IS NULL OR v_ov_scope NOT IN ('FULL_DAY', 'HOME_TO_CAMPUS', 'CAMPUS_TO_HOME') THEN CONTINUE; END IF;
          IF COALESCE(array_length(v_added_sids, 1), 0) > 0 THEN
            INSERT INTO public.trip_rider_overrides (
              trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
            )
            SELECT v_group_id, p_trip_id, 'STUDENT', sid, NULL, v_ov_date, v_ov_scope, true,
                   COALESCE(t.title, 'Inter-campus shuttle'), p_actor_id
              FROM unnest(v_added_sids) sid
            ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
              SET is_active = true, cleared_at = NULL;
          END IF;
          IF COALESCE(array_length(v_added_tids, 1), 0) > 0 THEN
            INSERT INTO public.trip_rider_overrides (
              trip_group_id, trip_id, rider_kind, student_id, user_id, override_date, scope, is_active, reason, created_by
            )
            SELECT v_group_id, p_trip_id, 'TEACHER', NULL, tid, v_ov_date, v_ov_scope, true,
                   COALESCE(t.title, 'Inter-campus shuttle'), p_actor_id
              FROM unnest(v_added_tids) tid
            ON CONFLICT (trip_group_id, rider_kind, COALESCE(student_id, user_id), override_date, scope) DO UPDATE
              SET is_active = true, cleared_at = NULL;
          END IF;
        END LOOP;
      END IF;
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
      'addedStudents', COALESCE(array_length(v_added_sids, 1), 0),
      'addedTeachers', COALESCE(array_length(v_added_tids, 1), 0),
      'removedStudents', COALESCE(array_length(v_removed_sids, 1), 0),
      'removedTeachers', COALESCE(array_length(v_removed_tids, 1), 0),
      'inviteMode', v_invite_mode,
      'overrides', v_cancel_summary,
      'restored', v_restore_summary
    ),
    'Inter-campus passenger roster updated by Super Admin'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'tripGroupId', v_group_id,
    'updatedTripIds', v_updated_trip_ids,
    'busId', t.bus_id,
    'inviteMode', v_invite_mode,
    'addedStudentIds', v_added_sids,
    'addedTeacherIds', v_added_tids,
    'removedStudentIds', v_removed_sids,
    'removedTeacherIds', v_removed_tids,
    'overrides', v_cancel_summary,
    'restored', v_restore_summary
  );
END;
$$;

-- ─── 3. Scrub RSVP tokens & expire INVITED rows on cancellation ──────────────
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
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'RUN_CANCELLED',
           chosen_seat = NULL,
           rsvp_status = CASE WHEN rsvp_status = 'INVITED' THEN 'EXPIRED' ELSE rsvp_status END,
           rsvp_token_hash = NULL,
           rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id AND status NOT IN ('CANCELLED', 'BOARDED', 'ALIGHTED', 'COMPLETED');
    GET DIAGNOSTICS v_cnt = ROW_COUNT;
    v_released := v_released + v_cnt;

    UPDATE teacher_reservations
       SET status = 'CANCELLED',
           cancelled_at = now(),
           cancel_reason = 'RUN_CANCELLED',
           chosen_seat = NULL,
           rsvp_status = CASE WHEN rsvp_status = 'INVITED' THEN 'EXPIRED' ELSE rsvp_status END,
           rsvp_token_hash = NULL,
           rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id AND status = 'ASSIGNED';

    -- Also scrub any residual token hash on already-responded rows for this cancelled trip.
    UPDATE bus_reservations SET rsvp_token_hash = NULL, rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id AND rsvp_token_hash IS NOT NULL;
    UPDATE teacher_reservations SET rsvp_token_hash = NULL, rsvp_token_expires_at = NULL
     WHERE trip_id = v_target.id AND rsvp_token_hash IS NOT NULL;

    UPDATE dynamic_route_plans SET status = 'CANCELLED', updated_at = now() WHERE trip_id = v_target.id;

    v_cancelled_ids := array_append(v_cancelled_ids, v_target.id);

    INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
    VALUES (
      p_actor_id, p_actor_role, 'INTER_CAMPUS_TRIP_CANCELLED', 'Trip', v_target.id,
      COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Inter-campus trip cancelled by Super Admin')
    );
  END LOOP;

  SELECT count(*) INTO v_remaining_active
    FROM trips
   WHERE trip_group_id = v_group_id
     AND status NOT IN ('CANCELLED', 'COMPLETED');

  IF v_remaining_active = 0 THEN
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

REVOKE ALL ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT, BOOLEAN, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.super_admin_update_inter_campus_riders(TEXT, TEXT, TEXT[], TEXT[], TEXT, TEXT, BOOLEAN, TEXT, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.super_admin_cancel_inter_campus_trip(TEXT, TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

COMMIT;
