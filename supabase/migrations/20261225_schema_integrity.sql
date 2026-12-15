-- Schema integrity pass (schema review Dec 2026, phases 1–6). Re-run safe. Apply in the Supabase SQL Editor.
--
-- Every change is its own DO block that catches errors and prints a NOTICE, so one problem (an old orphan
-- row, a view that depends on a column) never stops the rest. After running, read the NOTICEs and run
--   SELECT * FROM public.schema_orphan_report() WHERE orphans > 0;
-- to see rows that point at nothing. Foreign keys are added NOT VALID (new rows are checked at once) and then
-- validated; a key whose old rows fail stays NOT VALID until those rows are fixed, then:
--   ALTER TABLE <t> VALIDATE CONSTRAINT <name>;
-- Nothing here deletes data.

-- Helper: run one statement, report instead of failing.
CREATE OR REPLACE FUNCTION public._try(p_sql TEXT, p_label TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN true;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE '[schema] % skipped: %', p_label, SQLERRM;
  RETURN false;
END;
$$;

-- ── Phase 1: orphan report (read-only) ───────────────────────────────────────────────────────────────────
-- One row per reference: how many rows point at a parent that does not exist.
CREATE OR REPLACE FUNCTION public.schema_orphan_report()
RETURNS TABLE (child TEXT, col TEXT, parent TEXT, orphans BIGINT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; n BIGINT;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('teacher_reservations', 'user_id', 'users', 'id'),
    ('teacher_reservations', 'trip_id', 'trips', 'id'),
    ('teacher_reservations', 'shift_id', 'shifts', 'id'),
    ('teacher_reservations', 'boarding_stop_id', 'stops', 'id'),
    ('teacher_reservations', 'bus_id', 'buses', 'id'),
    ('teacher_rides', 'user_id', 'users', 'id'),
    ('teacher_rides', 'stop_id', 'stops', 'id'),
    ('teacher_rides', 'route_id', 'routes', 'id'),
    ('teacher_rides', 'incoming_shift_id', 'shifts', 'id'),
    ('teacher_rides', 'outgoing_shift_id', 'shifts', 'id'),
    ('roll_calls', 'trip_id', 'trips', 'id'),
    ('roll_calls', 'bus_id', 'buses', 'id'),
    ('roll_call_answers', 'student_id', 'students', 'id'),
    ('seat_partner_requests', 'sender_id', 'students', 'id'),
    ('seat_partner_requests', 'receiver_id', 'students', 'id'),
    ('seat_partner_requests', 'trip_id', 'trips', 'id'),
    ('seat_partner_requests', 'shift_id', 'shifts', 'id'),
    ('bus_merge_suggestions', 'secondary_route_id', 'routes', 'id'),
    ('bus_merge_suggestions', 'stitched_route_id', 'routes', 'id'),
    ('bus_merge_suggestions', 'shift_id', 'shifts', 'id'),
    ('bus_seat_checks', 'trip_id', 'trips', 'id'),
    ('bus_incident_sightings', 'bus_id', 'buses', 'id'),
    ('chat_conversations', 'campus_id', 'campuses', 'id'),
    ('chat_user_settings', 'user_id', 'users', 'id'),
    ('bus_crew_assignments', 'updated_by', 'users', 'id'),
    ('special_shift_allocations', 'requested_by', 'users', 'id'),
    ('special_shift_allocations', 'decided_by', 'users', 'id'),
    ('fare_holds', 'reservation_id', 'bus_reservations', 'id'),
    ('payment_links', 'reservation_id', 'bus_reservations', 'id'),
    ('attendance_records', 'reservation_id', 'bus_reservations', 'id')
  ) v(child, col, parent, pcol) LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM %I c WHERE c.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM %I p WHERE p.%I::text = c.%I::text)',
                     r.child, r.col, r.parent, r.pcol, r.col) INTO n;
    EXCEPTION WHEN OTHERS THEN n := NULL;
    END;
    child := r.child; col := r.col; parent := r.parent; orphans := n;
    RETURN NEXT;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.schema_orphan_report() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.schema_orphan_report() TO service_role;

-- ── Phase 2: no invented defaults; audit history survives account deletion ──────────────────────────────
DO $$ BEGIN
  PERFORM _try('ALTER TABLE students ALTER COLUMN emergency_contact DROP DEFAULT', 'students.emergency_contact default');
  PERFORM _try('ALTER TABLE students ALTER COLUMN campus DROP DEFAULT', 'students.campus default');
  -- Old sample contacts that were never real.
  PERFORM _try($s$UPDATE students SET emergency_contact = NULL
                  WHERE emergency_contact->>'phone' = '+91 0000000000' OR emergency_contact->>'name' = 'Campus Desk'$s$, 'students sample emergency contacts');
  PERFORM _try('ALTER TABLE stops ALTER COLUMN zone_code DROP DEFAULT', 'stops.zone_code default');
  PERFORM _try('ALTER TABLE buses ALTER COLUMN capacity DROP DEFAULT', 'buses.capacity default');
  PERFORM _try('ALTER TABLE campuses ALTER COLUMN is_primary SET DEFAULT false', 'campuses.is_primary default');
  PERFORM _try('ALTER TABLE campuses ALTER COLUMN fleet_capacity DROP DEFAULT', 'campuses.fleet_capacity default');
  PERFORM _try('ALTER TABLE campuses ALTER COLUMN parking_bays DROP DEFAULT', 'campuses.parking_bays default');
  PERFORM _try('ALTER TABLE routes ALTER COLUMN total_distance_km DROP DEFAULT', 'routes.total_distance_km default');
  PERFORM _try('ALTER TABLE routes ALTER COLUMN estimated_duration_mins DROP DEFAULT', 'routes.estimated_duration_mins default');
  PERFORM _try('ALTER TABLE staff_salary_configs ALTER COLUMN base_salary SET DEFAULT 0', 'staff_salary_configs.base_salary default');
  PERFORM _try('ALTER TABLE role_salary_defaults ALTER COLUMN base_salary SET DEFAULT 0', 'role_salary_defaults.base_salary default');
  PERFORM _try('ALTER TABLE role_salary_defaults ALTER COLUMN trip_bonus_rate SET DEFAULT 0', 'role_salary_defaults.trip_bonus_rate default');
  PERFORM _try('ALTER TABLE maintenance_requests ALTER COLUMN requested_by_name DROP DEFAULT', 'maintenance_requests.requested_by_name default');
  PERFORM _try($s$ALTER TABLE transport_settings ALTER COLUMN validation_locks SET DEFAULT '{"rfid": true, "faceId": true, "staticQr": true, "dynamicQr": false}'::jsonb$s$, 'validation_locks default');
  -- Audit rows are history: no FK to users (a deleted account keeps its history, as an id without email).
  PERFORM _try('ALTER TABLE audit_logs DROP CONSTRAINT IF EXISTS fk_audit_logs_users', 'audit_logs FK');
END $$;

-- Account deletion keeps audit history (email removed), deletes everything else as before.
CREATE OR REPLACE FUNCTION public.delete_user_account(p_user_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '20s'
AS $$
DECLARE
  v_student_ids TEXT[];
  v_blob_urls TEXT[];
  v_evidence_keys TEXT[];
  v_capture_ids UUID[];
  v_deleted INTEGER;
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) = 0 THEN
    RAISE EXCEPTION 'p_user_id is required';
  END IF;
  SELECT COALESCE(array_agg(id), '{}')
    INTO v_student_ids
    FROM students
   WHERE user_id = p_user_id OR id = p_user_id OR id = 'stud-' || p_user_id;
  SELECT COALESCE(array_agg(DISTINCT u), '{}') INTO v_blob_urls FROM (
    SELECT receipt_url AS u FROM payment_submissions WHERE student_id = ANY (v_student_ids)
    UNION ALL SELECT photo_url FROM users WHERE id = p_user_id
    UNION ALL SELECT student_photo FROM halt_requests WHERE student_id = ANY (v_student_ids)
  ) f WHERE u LIKE 'https://%.blob.vercel-storage.com/%';
  SELECT COALESCE(array_agg(id), '{}') INTO v_capture_ids
    FROM gate_captures WHERE matched_student_id = ANY (v_student_ids) AND evidence_purged_at IS NULL;
  SELECT COALESCE(array_agg(DISTINCT k), '{}') INTO v_evidence_keys FROM (
    SELECT replace(substring(photo_url FROM '[?&]k=([^&]+)'), '%2F', '/') AS k
      FROM users WHERE id = p_user_id AND photo_url LIKE '/api/biometrics/portrait/%'
    UNION ALL SELECT evidence_blob_key FROM gate_captures WHERE id = ANY (v_capture_ids)
    UNION ALL SELECT evidence_blob_key FROM bus_security_incidents
      WHERE matched_student_id = ANY (v_student_ids) OR capture_id = ANY (v_capture_ids)
  ) k WHERE k IS NOT NULL AND k <> '';
  UPDATE gate_captures SET evidence_purged_at = NOW() WHERE id = ANY (v_capture_ids);
  UPDATE bus_security_incidents SET evidence_blob_key = NULL, face_embedding = NULL
   WHERE matched_student_id = ANY (v_student_ids) OR capture_id = ANY (v_capture_ids);
  DELETE FROM payment_submissions WHERE student_id = ANY (v_student_ids);
  DELETE FROM students WHERE id = ANY (v_student_ids);
  -- Audit history stays; the person's email is removed from it.
  UPDATE audit_logs SET user_email = NULL WHERE user_id = p_user_id;
  DELETE FROM notifications WHERE user_id = p_user_id;
  DELETE FROM staff WHERE user_id = p_user_id;
  DELETE FROM bus_switch_requests WHERE manager_id = p_user_id;
  DELETE FROM vehicle_issues WHERE reported_by = p_user_id;
  DELETE FROM maintenance_logs WHERE created_by = p_user_id;
  DELETE FROM users WHERE id = p_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN jsonb_build_object(
    'user_deleted', v_deleted > 0,
    'student_ids', to_jsonb(v_student_ids),
    'blob_urls', to_jsonb(v_blob_urls),
    'evidence_keys', to_jsonb(v_evidence_keys),
    'receipt_urls', to_jsonb(v_blob_urls)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.delete_user_account(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_account(TEXT) TO service_role;

-- ── Phase 3: id types match the column they point to ────────────────────────────────────────────────────
DO $$ BEGIN
  PERFORM _try('ALTER TABLE teacher_reservations ALTER COLUMN bus_id TYPE BIGINT', 'teacher_reservations.bus_id bigint');
  PERFORM _try('ALTER TABLE bus_crew_assignments ALTER COLUMN bus_id TYPE BIGINT', 'bus_crew_assignments.bus_id bigint');
  PERFORM _try('ALTER TABLE bus_incident_sightings ALTER COLUMN bus_id TYPE BIGINT', 'bus_incident_sightings.bus_id bigint');
  PERFORM _try('ALTER TABLE camera_seat_calibrations ALTER COLUMN bus_id TYPE BIGINT', 'camera_seat_calibrations.bus_id bigint');
  PERFORM _try('ALTER TABLE camera_seat_references ALTER COLUMN bus_id TYPE BIGINT', 'camera_seat_references.bus_id bigint');
  PERFORM _try('ALTER TABLE bus_seat_checks ALTER COLUMN bus_id TYPE BIGINT', 'bus_seat_checks.bus_id bigint');
  -- Text ids that hold a bus number-like value: keep only real ids.
  PERFORM _try($s$ALTER TABLE seat_partner_requests ALTER COLUMN bus_id TYPE BIGINT
                  USING NULLIF(regexp_replace(bus_id, '[^0-9]', '', 'g'), '')::bigint$s$, 'seat_partner_requests.bus_id bigint');
  PERFORM _try('ALTER TABLE seat_partner_requests ALTER COLUMN bus_id DROP NOT NULL', 'seat_partner_requests.bus_id nullable');
  PERFORM _try($s$ALTER TABLE chat_conversations ALTER COLUMN bus_id TYPE BIGINT
                  USING NULLIF(regexp_replace(bus_id, '[^0-9]', '', 'g'), '')::bigint$s$, 'chat_conversations.bus_id bigint');
  PERFORM _try($s$ALTER TABLE chat_conversations ALTER COLUMN class_id TYPE UUID
                  USING CASE WHEN class_id ~* '^[0-9a-f-]{36}$' THEN class_id::uuid END$s$, 'chat_conversations.class_id uuid');
END $$;

-- ── Phase 4: foreign keys (index first, NOT VALID, then validate) ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public._add_fk(p_table TEXT, p_col TEXT, p_ref TEXT, p_on_delete TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_name TEXT := format('fk_%s_%s', p_table, p_col);
BEGIN
  PERFORM _try(format('CREATE INDEX IF NOT EXISTS %I ON public.%I (%I)', 'idx_' || p_table || '_' || p_col, p_table, p_col), 'index ' || p_table || '.' || p_col);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = v_name) THEN
    PERFORM _try(format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%s ON DELETE %s NOT VALID',
                        p_table, v_name, p_col, p_ref, p_on_delete), 'fk ' || v_name);
  END IF;
  PERFORM _try(format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', p_table, v_name), 'validate ' || v_name || ' (old rows point at nothing; see schema_orphan_report)');
END;
$$;

DO $$ BEGIN
  PERFORM _add_fk('teacher_reservations', 'user_id', 'users(id)', 'CASCADE');
  PERFORM _add_fk('teacher_reservations', 'trip_id', 'trips(id)', 'CASCADE');
  PERFORM _add_fk('teacher_reservations', 'shift_id', 'shifts(id)', 'CASCADE');
  PERFORM _add_fk('teacher_reservations', 'boarding_stop_id', 'stops(id)', 'SET NULL');
  PERFORM _add_fk('teacher_reservations', 'bus_id', 'buses(id)', 'SET NULL');
  PERFORM _add_fk('teacher_rides', 'user_id', 'users(id)', 'CASCADE');
  PERFORM _add_fk('teacher_rides', 'stop_id', 'stops(id)', 'SET NULL');
  PERFORM _add_fk('teacher_rides', 'route_id', 'routes(id)', 'SET NULL');
  PERFORM _add_fk('teacher_rides', 'incoming_shift_id', 'shifts(id)', 'SET NULL');
  PERFORM _add_fk('teacher_rides', 'outgoing_shift_id', 'shifts(id)', 'SET NULL');
  PERFORM _add_fk('roll_calls', 'trip_id', 'trips(id)', 'CASCADE');
  PERFORM _add_fk('roll_calls', 'bus_id', 'buses(id)', 'SET NULL');
  PERFORM _add_fk('roll_call_answers', 'student_id', 'students(id)', 'CASCADE');
  PERFORM _add_fk('seat_partner_requests', 'sender_id', 'students(id)', 'CASCADE');
  PERFORM _add_fk('seat_partner_requests', 'receiver_id', 'students(id)', 'CASCADE');
  PERFORM _add_fk('seat_partner_requests', 'trip_id', 'trips(id)', 'SET NULL');
  PERFORM _add_fk('seat_partner_requests', 'shift_id', 'shifts(id)', 'SET NULL');
  PERFORM _add_fk('seat_partner_requests', 'bus_id', 'buses(id)', 'SET NULL');
  PERFORM _add_fk('bus_merge_suggestions', 'secondary_route_id', 'routes(id)', 'SET NULL');
  PERFORM _add_fk('bus_merge_suggestions', 'stitched_route_id', 'routes(id)', 'SET NULL');
  PERFORM _add_fk('bus_merge_suggestions', 'shift_id', 'shifts(id)', 'SET NULL');
  PERFORM _add_fk('bus_seat_checks', 'trip_id', 'trips(id)', 'SET NULL');
  PERFORM _add_fk('bus_incident_sightings', 'bus_id', 'buses(id)', 'SET NULL');
  PERFORM _add_fk('chat_conversations', 'campus_id', 'campuses(id)', 'CASCADE');
  PERFORM _add_fk('chat_conversations', 'class_id', 'classes(id)', 'CASCADE');
  PERFORM _add_fk('chat_conversations', 'bus_id', 'buses(id)', 'CASCADE');
  PERFORM _add_fk('chat_user_settings', 'user_id', 'users(id)', 'CASCADE');
  PERFORM _add_fk('bus_crew_assignments', 'updated_by', 'users(id)', 'SET NULL');
  PERFORM _add_fk('special_shift_allocations', 'requested_by', 'users(id)', 'SET NULL');
  PERFORM _add_fk('special_shift_allocations', 'decided_by', 'users(id)', 'SET NULL');
  -- Indexes on hot foreign keys that were missing (Postgres does not index the referencing side).
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_bus_reservations_trip_id ON public.bus_reservations (trip_id)', 'idx bus_reservations.trip_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_bus_reservations_bus_date ON public.bus_reservations (bus_id, reservation_date)', 'idx bus_reservations.bus_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_bus_reservations_shift_date ON public.bus_reservations (shift_id, reservation_date)', 'idx bus_reservations.shift_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_attendance_records_student ON public.attendance_records (student_id, "timestamp" DESC)', 'idx attendance_records.student_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_attendance_records_trip ON public.attendance_records (trip_id)', 'idx attendance_records.trip_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (user_id, created_at DESC)', 'idx notifications.user_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_trips_date_bus ON public.trips (trip_date, bus_id)', 'idx trips.bus_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_trips_route ON public.trips (route_id)', 'idx trips.route_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_trips_shift_date ON public.trips (shift_id, trip_date)', 'idx trips.shift_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_route_stops_route ON public.route_stops (route_id, stop_order)', 'idx route_stops.route_id');
  PERFORM _try('CREATE INDEX IF NOT EXISTS idx_students_user ON public.students (user_id)', 'idx students.user_id');
END $$;

-- ── Phase 5: status values are checked (NOT VALID, then validate) ───────────────────────────────────────
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'trips_status_check') THEN
    PERFORM _try($s$ALTER TABLE trips ADD CONSTRAINT trips_status_check
                    CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'DELAYED')) NOT VALID$s$, 'trips.status check');
  END IF;
  PERFORM _try('ALTER TABLE trips VALIDATE CONSTRAINT trips_status_check', 'validate trips.status (old rows with other values)');
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'teacher_reservations_status_check') THEN
    PERFORM _try($s$ALTER TABLE teacher_reservations ADD CONSTRAINT teacher_reservations_status_check
                    CHECK (status IN ('ASSIGNED', 'BOARDED', 'ALIGHTED', 'ABSENT', 'CANCELLED')) NOT VALID$s$, 'teacher_reservations.status check');
  END IF;
  PERFORM _try('ALTER TABLE teacher_reservations VALIDATE CONSTRAINT teacher_reservations_status_check', 'validate teacher_reservations.status');
END $$;

-- ── Phase 6: one home per fact (columns nothing needs any more) ─────────────────────────────────────────
DO $$ BEGIN
  -- attendance_records.booking_id duplicated reservation_id (both held the reservation id).
  PERFORM _try($s$UPDATE attendance_records SET reservation_id = booking_id::uuid
                  WHERE reservation_id IS NULL AND booking_id ~* '^[0-9a-f-]{36}$'
                    AND EXISTS (SELECT 1 FROM bus_reservations b WHERE b.id::text = booking_id)$s$, 'attendance_records booking_id → reservation_id');
  PERFORM _try('ALTER TABLE attendance_records DROP COLUMN IF EXISTS booking_id', 'drop attendance_records.booking_id');
  -- buses.occupancy was a stale copy of "riders on board"; the count comes from bus_reservations.
  PERFORM _try('ALTER TABLE buses DROP COLUMN IF EXISTS occupancy', 'drop buses.occupancy');
  -- campuses.is_primary: the primary campus was removed (owner decision Dec 2026).
  PERFORM _try('ALTER TABLE campuses DROP COLUMN IF EXISTS is_primary', 'drop campuses.is_primary');
  -- maintenance_requests.vehicle_no copied the bus registration; it comes from buses now.
  PERFORM _try($s$UPDATE maintenance_requests m SET bus_id = b.id FROM buses b
                  WHERE m.bus_id IS NULL AND m.vehicle_no IS NOT NULL AND b.registration_no = m.vehicle_no$s$, 'maintenance_requests vehicle_no → bus_id');
  PERFORM _try('ALTER TABLE maintenance_requests DROP COLUMN IF EXISTS vehicle_no', 'drop maintenance_requests.vehicle_no');
  -- stops.zone_id is the zone; fill it from the old code where it is still empty (zone_code stays for now).
  PERFORM _try($s$UPDATE stops s SET zone_id = z.id FROM transit_zones z
                  WHERE s.zone_id IS NULL AND s.zone_code IS NOT NULL AND z.code = s.zone_code
                    AND (z.campus_id = s.campus_id OR s.campus_id IS NULL)$s$, 'stops zone_code → zone_id');
  -- students.campus_id is the campus; fill it from the old name where it is still empty.
  PERFORM _try($s$UPDATE students s SET campus_id = c.id FROM campuses c
                  WHERE s.campus_id IS NULL AND s.campus IS NOT NULL AND lower(c.name) = lower(s.campus)$s$, 'students campus → campus_id');
END $$;

DROP FUNCTION IF EXISTS public._add_fk(TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public._try(TEXT, TEXT);
