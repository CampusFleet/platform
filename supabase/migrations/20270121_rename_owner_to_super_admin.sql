-- Rename top institutional role 'owner' -> 'super_admin' (see src/lib/security/roles.ts).
-- Re-run safe & idempotent. Apply in the Supabase SQL Editor (project zdjooiztjzmbiwaknfir)
-- alongside updating SUPER_ADMIN_EMAIL in Vercel env and deploying the updated app.
--
-- Notes:
-- - audit_logs is append-only (20261210b_audit_actor.sql) and intentionally left untouched;
--   historical rows retain user_role = 'owner', which the audit viewer maps as "Owner (legacy)".
-- - Triggers on public.users (trg_ensure_crew_staff, users_role_release_student) are safe and idempotent.

BEGIN;

-- 1. Expand constraint, migrate user rows, and enforce clean role list.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_role_check;

UPDATE public.users
   SET role = 'super_admin',
       campus_id = NULL
 WHERE role = 'owner';

UPDATE public.users
   SET campus_id = NULL
 WHERE role IN ('super_admin', 'developer')
   AND campus_id IS NOT NULL;

ALTER TABLE public.users ADD CONSTRAINT users_role_check CHECK (role = ANY (ARRAY[
  'super_admin', 'admin', 'transport_admin', 'transport_manager', 'transport_engineer', 'developer',
  'teacher', 'driver', 'conductor', 'student'
]));

-- 2. Preserve seen guide/welcome state and update old notification links.
UPDATE public.users
   SET guides_seen = (guides_seen - 'owner') || jsonb_build_object('super_admin', guides_seen->'owner')
 WHERE guides_seen IS NOT NULL
   AND guides_seen ? 'owner'
   AND NOT (guides_seen ? 'super_admin');

UPDATE public.users
   SET guides_seen = guides_seen - 'owner'
 WHERE guides_seen IS NOT NULL
   AND guides_seen ? 'owner';

UPDATE public.notifications
   SET url = regexp_replace(url, '^/owner(?=/|$)', '/super-admin')
 WHERE url ~ '^/owner(/|$)';

-- 3. Update single-campus user management RPCs (from 20270111_single_campus_per_user.sql).
CREATE OR REPLACE FUNCTION public.change_user_role_and_campus(
  p_actor TEXT,
  p_target TEXT,
  p_new_role TEXT,
  p_campus_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_valid_roles CONSTANT TEXT[] := ARRAY[
    'super_admin', 'admin', 'transport_admin', 'transport_manager',
    'transport_engineer', 'developer', 'teacher', 'driver', 'conductor', 'student'
  ];
  v_super_admin_roles CONSTANT TEXT[] := ARRAY['super_admin', 'admin', 'developer'];
  v_admin_roles CONSTANT TEXT[] := ARRAY['transport_engineer', 'transport_admin', 'transport_manager', 'teacher', 'driver', 'conductor', 'student'];
  v_ta_roles CONSTANT TEXT[] := ARRAY['transport_manager', 'teacher', 'driver', 'conductor', 'student'];

  v_actor_role TEXT;
  v_actor_email TEXT;
  v_actor_campus TEXT;

  v_target_role TEXT;
  v_target_user_campus TEXT;
  v_student_id TEXT;
  v_student_campus TEXT;
  v_effective_campus TEXT;

  v_req_campus TEXT := NULLIF(btrim(COALESCE(p_campus_id, '')), '');
  v_new_campus TEXT;
  v_new_campus_name TEXT;
  v_has_active_sub BOOLEAN := false;
  v_action TEXT;
BEGIN
  IF p_actor IS NULL OR p_target IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'BAD_REQUEST', 'error', 'Invalid request.');
  END IF;
  IF p_actor = p_target THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'SELF_CHANGE', 'error', 'You cannot change your own role. Ask someone above you.');
  END IF;
  IF NOT (p_new_role = ANY (v_valid_roles)) THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'INVALID_ROLE', 'error', 'You cannot give this role.');
  END IF;

  SELECT role, email, campus_id
    INTO v_actor_role, v_actor_email, v_actor_campus
    FROM public.users
   WHERE id = p_actor
   FOR SHARE;

  IF v_actor_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'ACTOR_NOT_FOUND', 'error', 'Authentication required.');
  END IF;

  SELECT COALESCE(role, 'student'), campus_id
    INTO v_target_role, v_target_user_campus
    FROM public.users
   WHERE id = p_target
   FOR UPDATE;

  IF v_target_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'code', 'NOT_FOUND', 'error', 'User not found.');
  END IF;

  SELECT id, campus_id
    INTO v_student_id, v_student_campus
    FROM public.students
   WHERE user_id = p_target
   LIMIT 1;

  IF v_target_role = 'student' THEN
    v_effective_campus := COALESCE(v_student_campus, v_target_user_campus);
  ELSE
    v_effective_campus := v_target_user_campus;
  END IF;

  IF v_actor_role = 'super_admin' THEN
    IF NOT (p_new_role = ANY (v_super_admin_roles) OR (p_new_role = 'student' AND v_target_role = ANY (v_super_admin_roles))) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Administrators give this role. Ask an administrator of their campus.');
    END IF;

    IF p_new_role IN ('super_admin', 'developer') THEN
      v_new_campus := NULL;
    ELSIF p_new_role = 'admin' THEN
      v_new_campus := COALESCE(v_req_campus, v_effective_campus);
      IF v_new_campus IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'CAMPUS_REQUIRED', 'error', 'Choose a campus for this administrator.');
      END IF;
      SELECT name INTO v_new_campus_name FROM public.campuses WHERE id = v_new_campus;
      IF v_new_campus_name IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'CAMPUS_NOT_FOUND', 'error', 'That campus does not exist.');
      END IF;
    ELSE
      IF v_target_role = 'admin' THEN
        v_new_campus := v_effective_campus;
      ELSE
        v_new_campus := NULL;
      END IF;
    END IF;

  ELSIF v_actor_role = 'admin' THEN
    IF NOT (p_new_role = ANY (v_admin_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot give this role.');
    END IF;
    IF NOT (v_target_role = ANY (v_admin_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot change the role of this person.');
    END IF;
    IF v_actor_campus IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Ask a super admin to assign your campus first.');
    END IF;
    IF v_effective_campus IS NOT NULL AND v_effective_campus <> v_actor_campus THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'WRONG_CAMPUS', 'error', 'This person belongs to another campus. Ask a super admin to transfer them.');
    END IF;
    v_new_campus := v_actor_campus;
    SELECT name INTO v_new_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_new_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Your assigned campus no longer exists. Ask a super admin to update it.');
    END IF;

  ELSIF v_actor_role = 'transport_admin' THEN
    IF NOT (p_new_role = ANY (v_ta_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot give this role.');
    END IF;
    IF NOT (v_target_role = ANY (v_ta_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot change the role of this person.');
    END IF;
    IF v_actor_campus IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Ask your administrator to assign your campus first.');
    END IF;
    IF v_effective_campus IS NOT NULL AND v_effective_campus <> v_actor_campus THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'WRONG_CAMPUS', 'error', 'This person belongs to another campus. Ask a super admin to transfer them.');
    END IF;
    v_new_campus := v_actor_campus;
    SELECT name INTO v_new_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_new_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Your assigned campus no longer exists. Ask your administrator to update it.');
    END IF;

  ELSE
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot change roles.');
  END IF;

  UPDATE public.users
     SET role = p_new_role,
         campus_id = v_new_campus
   WHERE id = p_target;

  IF v_student_id IS NOT NULL AND p_new_role = 'student' AND v_new_campus IS NOT NULL AND v_student_campus IS DISTINCT FROM v_new_campus THEN
    SELECT EXISTS (
      SELECT 1 FROM public.subscriptions
       WHERE student_id = v_student_id
         AND (override_granted = true OR (status = 'ACTIVE' AND (end_date IS NULL OR end_date >= CURRENT_DATE)))
    ) INTO v_has_active_sub;
    IF NOT v_has_active_sub THEN
      UPDATE public.students
         SET campus_id = v_new_campus,
             campus = v_new_campus_name
       WHERE id = v_student_id;
    END IF;
  END IF;

  IF v_target_role IS DISTINCT FROM p_new_role OR v_target_user_campus IS DISTINCT FROM v_new_campus THEN
    v_action := CASE WHEN v_target_role IS DISTINCT FROM p_new_role THEN 'USER_ROLE_CHANGED' ELSE 'USER_CAMPUS_SET' END;
    INSERT INTO public.audit_logs (user_id, user_email, user_role, action, entity, entity_id, previous_value, new_value, reason)
    VALUES (
      p_actor,
      v_actor_email,
      v_actor_role,
      v_action,
      'User',
      p_target,
      jsonb_build_object('role', v_target_role, 'campus_id', v_target_user_campus),
      jsonb_build_object('role', p_new_role, 'campus_id', v_new_campus),
      CASE
        WHEN v_target_role IS DISTINCT FROM p_new_role THEN format('Role set to %s', p_new_role)
        ELSE format('Campus set to %s', COALESCE(v_new_campus_name, 'none'))
      END
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'userId', p_target,
    'role', p_new_role,
    'campusId', v_new_campus,
    'campusName', v_new_campus_name,
    'oldRole', v_target_role,
    'oldCampusId', v_target_user_campus
  );
END;
$$;

REVOKE ALL ON FUNCTION public.change_user_role_and_campus(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.change_user_role_and_campus(TEXT, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.set_user_campus(
  p_actor TEXT,
  p_target TEXT,
  p_campus_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role TEXT;
  v_actor_email TEXT;
  v_target_role TEXT;
  v_old_campus TEXT;
  v_new_campus TEXT := NULLIF(btrim(COALESCE(p_campus_id, '')), '');
  v_campus_name TEXT;
  v_student_id TEXT;
  v_staff_id TEXT;
BEGIN
  IF p_actor IS NULL OR p_target IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'BAD_REQUEST', 'error', 'Invalid request.');
  END IF;
  IF p_actor = p_target THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'SELF_CHANGE', 'error', 'You cannot change your own campus.');
  END IF;

  SELECT role, email INTO v_actor_role, v_actor_email FROM public.users WHERE id = p_actor FOR SHARE;
  IF v_actor_role IS DISTINCT FROM 'super_admin' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Only a super admin can assign or transfer campuses.');
  END IF;

  SELECT COALESCE(role, 'student'), campus_id INTO v_target_role, v_old_campus FROM public.users WHERE id = p_target FOR UPDATE;
  IF v_target_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'code', 'NOT_FOUND', 'error', 'User not found.');
  END IF;

  IF v_target_role IN ('super_admin', 'developer') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'GLOBAL_ROLE', 'error', 'Super admins and developers always have all campuses.');
  END IF;

  IF v_new_campus IS NOT NULL THEN
    SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'CAMPUS_NOT_FOUND', 'error', 'That campus does not exist.');
    END IF;
  END IF;

  IF v_old_campus IS NOT NULL AND v_new_campus IS DISTINCT FROM v_old_campus THEN
    IF v_target_role IN ('driver', 'conductor') THEN
      SELECT id INTO v_staff_id FROM public.staff WHERE user_id = p_target LIMIT 1;
      IF v_staff_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.bus_crew_assignments WHERE driver_id = v_staff_id OR conductor_id = v_staff_id
      ) THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTIVE_CREW', 'error', 'Remove this person from their assigned bus first before moving campuses.');
      END IF;
    ELSIF v_target_role = 'teacher' THEN
      IF EXISTS (SELECT 1 FROM public.class_teachers WHERE teacher_id = p_target) THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTIVE_CLASSES', 'error', 'Unassign this teacher from their classes before moving campuses.');
      END IF;
    ELSIF v_target_role = 'student' THEN
      SELECT id INTO v_student_id FROM public.students WHERE user_id = p_target LIMIT 1;
      IF v_student_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.subscriptions
         WHERE student_id = v_student_id
           AND (override_granted = true OR (status = 'ACTIVE' AND (end_date IS NULL OR end_date >= CURRENT_DATE)))
      ) THEN
        RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTIVE_SUBSCRIPTION', 'error', 'This student has an active bus pass on their current campus.');
      END IF;
    END IF;
  END IF;

  UPDATE public.users SET campus_id = v_new_campus WHERE id = p_target;

  IF v_target_role = 'student' THEN
    UPDATE public.students
       SET campus_id = v_new_campus,
           campus = v_campus_name
     WHERE user_id = p_target
       AND campus_id IS DISTINCT FROM v_new_campus;
  END IF;

  IF v_old_campus IS DISTINCT FROM v_new_campus THEN
    INSERT INTO public.audit_logs (user_id, user_email, user_role, action, entity, entity_id, previous_value, new_value, reason)
    VALUES (
      p_actor,
      v_actor_email,
      v_actor_role,
      'USER_CAMPUS_SET',
      'User',
      p_target,
      jsonb_build_object('campus_id', v_old_campus),
      jsonb_build_object('campus_id', v_new_campus),
      format('Campus set to %s', COALESCE(v_campus_name, 'none'))
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'userId', p_target,
    'role', v_target_role,
    'campusId', v_new_campus,
    'campusName', v_campus_name,
    'oldCampusId', v_old_campus
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_campus(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_campus(TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.invite_user_scoped(
  p_actor TEXT,
  p_id TEXT,
  p_email TEXT,
  p_full_name TEXT,
  p_phone TEXT,
  p_role TEXT,
  p_campus_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_super_admin_roles CONSTANT TEXT[] := ARRAY['super_admin', 'admin', 'developer'];
  v_admin_roles CONSTANT TEXT[] := ARRAY['transport_engineer', 'transport_admin', 'transport_manager', 'teacher', 'driver', 'conductor', 'student'];
  v_ta_roles CONSTANT TEXT[] := ARRAY['transport_manager', 'teacher', 'driver', 'conductor', 'student'];

  v_actor_role TEXT;
  v_actor_email TEXT;
  v_actor_campus TEXT;
  v_clean_email TEXT := lower(btrim(COALESCE(p_email, '')));
  v_clean_name TEXT := btrim(COALESCE(p_full_name, ''));
  v_clean_phone TEXT := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_req_campus TEXT := NULLIF(btrim(COALESCE(p_campus_id, '')), '');
  v_target_campus TEXT;
  v_campus_name TEXT;
BEGIN
  SELECT role, email, campus_id
    INTO v_actor_role, v_actor_email, v_actor_campus
    FROM public.users
   WHERE id = p_actor
   FOR SHARE;

  IF v_actor_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'error', 'Authentication required.');
  END IF;

  IF v_actor_role = 'super_admin' THEN
    IF NOT (p_role = ANY (v_super_admin_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You cannot create this role.');
    END IF;
    IF p_role IN ('super_admin', 'developer') THEN
      v_target_campus := NULL;
    ELSE
      IF v_req_campus IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'Choose a campus for this administrator.');
      END IF;
      SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_req_campus;
      IF v_campus_name IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'status', 400, 'error', 'That campus does not exist.');
      END IF;
      v_target_campus := v_req_campus;
    END IF;
  ELSIF v_actor_role = 'admin' THEN
    IF NOT (p_role = ANY (v_admin_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You cannot create this role.');
    END IF;
    IF v_actor_campus IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Ask a super admin to assign your campus first.');
    END IF;
    SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_actor_campus;
    IF v_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Your assigned campus no longer exists. Ask a super admin to update it.');
    END IF;
    v_target_campus := v_actor_campus;
  ELSIF v_actor_role = 'transport_admin' THEN
    IF NOT (p_role = ANY (v_ta_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You cannot create this role.');
    END IF;
    IF v_actor_campus IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Ask your administrator to assign your campus first.');
    END IF;
    SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_actor_campus;
    IF v_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Your assigned campus no longer exists. Ask your administrator to update it.');
    END IF;
    v_target_campus := v_actor_campus;
  ELSE
    RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You cannot create accounts.');
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE lower(email) = v_clean_email) THEN
    RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'An account with this email already exists. Change its role instead.');
  END IF;

  INSERT INTO public.users (id, email, full_name, phone, role, campus_id, provider, created_at)
  VALUES (p_id, v_clean_email, v_clean_name, v_clean_phone, p_role, v_target_campus, 'invited', now());

  INSERT INTO public.audit_logs (user_id, user_email, user_role, action, entity, entity_id, new_value)
  VALUES (
    p_actor,
    v_actor_email,
    v_actor_role,
    'USER_INVITED',
    'User',
    p_id,
    jsonb_build_object('email', v_clean_email, 'role', p_role, 'campus_id', v_target_campus)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_id,
    'email', v_clean_email,
    'role', p_role,
    'fullName', v_clean_name,
    'campusId', v_target_campus,
    'campusName', v_campus_name
  );
EXCEPTION WHEN unique_violation THEN
  RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'An account with this email already exists.');
END;
$$;

REVOKE ALL ON FUNCTION public.invite_user_scoped(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invite_user_scoped(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;

-- 4. Update special allocation approval RPCs (from 20261218_special_allocation_approval.sql).
CREATE OR REPLACE FUNCTION public.request_special_allocation(p_actor TEXT, p_shift_id TEXT, p_student_id TEXT, p_trip_id TEXT, p_notes TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_student_campus TEXT;
  v_shift_campus TEXT;
  v_cross BOOLEAN := false;
  v_status TEXT;
  v_id UUID;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_actor;
  IF v_role IS NULL OR v_role NOT IN ('super_admin', 'admin', 'transport_admin', 'transport_manager') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot add students to special shifts.');
  END IF;
  SELECT campus_id INTO v_student_campus FROM students WHERE id = p_student_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Student not found.'); END IF;
  SELECT campus_id INTO v_shift_campus FROM shifts WHERE id = p_shift_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Shift not found.'); END IF;
  IF EXISTS (SELECT 1 FROM special_shift_allocations WHERE shift_id = p_shift_id AND student_id = p_student_id) THEN
    RETURN jsonb_build_object('ok', true, 'already', true);
  END IF;

  v_cross := (v_shift_campus IS NOT NULL AND v_student_campus IS NOT NULL AND v_shift_campus <> v_student_campus)
    OR EXISTS (
      SELECT 1 FROM trips t JOIN routes r ON r.id = t.route_id
       WHERE (t.id = p_trip_id OR (p_trip_id IS NULL AND t.shift_id = p_shift_id))
         AND r.origin_campus_id IS NOT NULL AND r.destination_campus_id IS NOT NULL
         AND r.origin_campus_id <> r.destination_campus_id
    );
  v_status := CASE WHEN v_cross AND v_role <> 'super_admin' THEN 'PENDING' ELSE 'APPROVED' END;

  INSERT INTO special_shift_allocations (shift_id, student_id, trip_id, notes, allocated_by, requested_by, status, decided_by, decided_at)
  VALUES (p_shift_id, p_student_id, NULLIF(p_trip_id, ''), NULLIF(p_notes, ''), p_actor, p_actor, v_status,
          CASE WHEN v_status = 'APPROVED' AND v_cross THEN p_actor END,
          CASE WHEN v_status = 'APPROVED' AND v_cross THEN now() END)
  RETURNING id INTO v_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value)
  VALUES (p_actor, v_role, CASE WHEN v_status = 'PENDING' THEN 'SPECIAL_SHIFT_REQUESTED' ELSE 'SPECIAL_SHIFT_ALLOCATED' END,
          'Student', p_student_id, jsonb_build_object('shift_id', p_shift_id, 'trip_id', p_trip_id, 'between_campuses', v_cross, 'status', v_status));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'status', v_status, 'betweenCampuses', v_cross);
END;
$$;

CREATE OR REPLACE FUNCTION public.decide_special_allocation(p_actor TEXT, p_id UUID, p_approve BOOLEAN, p_reason TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_row RECORD;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_actor;
  IF v_role IS DISTINCT FROM 'super_admin' THEN RETURN jsonb_build_object('ok', false, 'error', 'Only a super admin can approve students between campuses.'); END IF;
  SELECT * INTO v_row FROM special_shift_allocations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Request not found.'); END IF;
  IF v_row.status <> 'PENDING' THEN RETURN jsonb_build_object('ok', false, 'error', 'This request was already decided.'); END IF;
  IF NOT p_approve AND COALESCE(trim(p_reason), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Give a reason for the rejection.'); END IF;
  UPDATE special_shift_allocations
     SET status = CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,
         decided_by = p_actor, decided_at = now(), decision_reason = NULLIF(trim(p_reason), '')
   WHERE id = p_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value, reason)
  VALUES (p_actor, v_role, CASE WHEN p_approve THEN 'SPECIAL_SHIFT_APPROVED' ELSE 'SPECIAL_SHIFT_REJECTED' END,
          'Student', v_row.student_id, jsonb_build_object('status', 'PENDING'),
          jsonb_build_object('status', CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END, 'shift_id', v_row.shift_id),
          NULLIF(trim(p_reason), ''));
  RETURN jsonb_build_object('ok', true, 'status', CASE WHEN p_approve THEN 'APPROVED' ELSE 'REJECTED' END,
                            'studentId', v_row.student_id, 'shiftId', v_row.shift_id, 'requestedBy', v_row.requested_by);
END;
$$;

REVOKE ALL ON FUNCTION public.request_special_allocation(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.decide_special_allocation(TEXT, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_special_allocation(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.decide_special_allocation(TEXT, UUID, BOOLEAN, TEXT) TO service_role;

-- 5. Update legacy fleet/campus RPCs (from 20261216 & 20261217).
CREATE OR REPLACE FUNCTION public.move_bus_to_campus(p_actor TEXT, p_bus_id INTEGER, p_campus_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
  v_old TEXT;
  v_route TEXT;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT role INTO v_role FROM users WHERE id = p_actor;
  IF v_role IS DISTINCT FROM 'super_admin' THEN RETURN jsonb_build_object('ok', false, 'error', 'Only a super admin can move a bus to another campus.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM campuses WHERE id = p_campus_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'Campus not found.'); END IF;
  SELECT campus_id, current_route_id INTO v_old, v_route FROM buses WHERE id = p_bus_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'Bus not found.'); END IF;
  IF v_old IS NOT DISTINCT FROM p_campus_id THEN RETURN jsonb_build_object('ok', true, 'changed', false); END IF;
  IF EXISTS (SELECT 1 FROM trips WHERE bus_id = p_bus_id AND trip_date >= v_today
               AND COALESCE(status::text, 'SCHEDULED') NOT IN ('CANCELLED', 'COMPLETED')) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This bus has runs today or later. Move them to another bus first.');
  END IF;
  UPDATE buses SET campus_id = p_campus_id,
         current_route_id = CASE WHEN EXISTS (SELECT 1 FROM routes WHERE id = v_route
                                   AND p_campus_id IN (campus_id, origin_campus_id, destination_campus_id))
                                 THEN current_route_id ELSE NULL END
   WHERE id = p_bus_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value)
  VALUES (p_actor, v_role, 'BUS_CAMPUS_MOVED', 'Bus', p_bus_id::text,
          jsonb_build_object('campus_id', v_old, 'route_id', v_route), jsonb_build_object('campus_id', p_campus_id));
  RETURN jsonb_build_object('ok', true, 'changed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.move_bus_to_campus(TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_bus_to_campus(TEXT, INTEGER, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.set_user_campuses(p_actor TEXT, p_target TEXT, p_campus_ids TEXT[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_role TEXT;
  v_target_role TEXT;
  v_actor_campuses TEXT[];
  v_old TEXT[];
  v_new TEXT[];
  v_req TEXT[] := COALESCE(p_campus_ids, ARRAY[]::TEXT[]);
BEGIN
  IF p_actor IS NULL OR p_actor = p_target THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot change your own campuses.');
  END IF;
  SELECT role INTO v_actor_role FROM users WHERE id = p_actor;
  SELECT role INTO v_target_role FROM users WHERE id = p_target FOR UPDATE;
  IF v_target_role IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'User not found.'); END IF;
  IF EXISTS (SELECT 1 FROM unnest(v_req) c WHERE NOT EXISTS (SELECT 1 FROM campuses WHERE id = c)) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'One of the campuses does not exist.');
  END IF;
  SELECT COALESCE(array_agg(campus_id ORDER BY campus_id), ARRAY[]::TEXT[]) INTO v_old FROM user_campuses WHERE user_id = p_target;

  IF v_actor_role = 'super_admin' THEN
    DELETE FROM user_campuses WHERE user_id = p_target AND NOT (campus_id = ANY (v_req));
    INSERT INTO user_campuses (user_id, campus_id, assigned_by)
    SELECT p_target, c, p_actor FROM unnest(v_req) c ON CONFLICT DO NOTHING;
  ELSIF v_actor_role = 'admin' THEN
    IF v_target_role NOT IN ('transport_engineer', 'transport_admin', 'transport_manager') THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Administrators assign campuses to transport engineers, transport admins and transport managers only.');
    END IF;
    SELECT COALESCE(array_agg(campus_id), ARRAY[]::TEXT[]) INTO v_actor_campuses FROM user_campuses WHERE user_id = p_actor;
    IF EXISTS (SELECT 1 FROM unnest(v_req) c WHERE NOT (c = ANY (v_actor_campuses))) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'You can only give campuses you work on.');
    END IF;
    DELETE FROM user_campuses WHERE user_id = p_target AND campus_id = ANY (v_actor_campuses) AND NOT (campus_id = ANY (v_req));
    INSERT INTO user_campuses (user_id, campus_id, assigned_by)
    SELECT p_target, c, p_actor FROM unnest(v_req) c ON CONFLICT DO NOTHING;
  ELSE
    RETURN jsonb_build_object('ok', false, 'error', 'You cannot assign campuses.');
  END IF;

  SELECT COALESCE(array_agg(campus_id ORDER BY campus_id), ARRAY[]::TEXT[]) INTO v_new FROM user_campuses WHERE user_id = p_target;
  IF v_new IS DISTINCT FROM v_old THEN
    INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value)
    VALUES (p_actor, v_actor_role, 'USER_CAMPUSES_SET', 'User', p_target,
            jsonb_build_object('campus_ids', to_jsonb(v_old)), jsonb_build_object('campus_ids', to_jsonb(v_new)));
  END IF;
  RETURN jsonb_build_object('ok', true, 'campusIds', to_jsonb(v_new));
END;
$$;

REVOKE ALL ON FUNCTION public.set_user_campuses(TEXT, TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_user_campuses(TEXT, TEXT, TEXT[]) TO service_role;

-- 6. Update inter-campus route RPCs (from 20270120_inter_campus_route_endpoints.sql).
CREATE OR REPLACE FUNCTION public.admin_save_route(
  p_route jsonb,
  p_stops jsonb,
  p_actor text,
  p_actor_role text,
  p_new_stops jsonb DEFAULT NULL,
  p_stop_updates jsonb DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_id TEXT := p_route->>'id';
  v_new BOOLEAN;
  v_campus_id TEXT;
  v_existing_kind TEXT;
  v_existing_origin TEXT;
  v_existing_dest TEXT;
  v_origin_campus_id TEXT;
  v_destination_campus_id TEXT;
  v_has_rest_zone BOOLEAN := (p_route ? 'rest_zone_id');
  v_rest_zone_id TEXT := NULLIF(trim(COALESCE(p_route->>'rest_zone_id', '')), '');
  v_rz_campus_id TEXT;
  v_route_kind TEXT;
  v_ns jsonb;
  v_su jsonb;
  v_stop_id TEXT;
  v_stop_code TEXT;
  v_stop_name TEXT;
  v_lat DOUBLE PRECISION;
  v_lng DOUBLE PRECISION;
  v_zone_id TEXT;
  v_zone_code TEXT;
  v_merge_code TEXT;
  v_stop_campus_id TEXT;
  v_is_merge BOOLEAN;
BEGIN
  IF v_id IS NULL OR v_id = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Route id is required.');
  END IF;
  IF COALESCE(trim(p_route->>'name'), '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Route name is required.');
  END IF;

  SELECT campus_id, route_kind, origin_campus_id, destination_campus_id
    INTO v_campus_id, v_existing_kind, v_existing_origin, v_existing_dest
    FROM routes
   WHERE id::text = v_id;
  v_new := NOT FOUND;

  IF p_route ? 'route_kind' THEN
    v_route_kind := CASE
      WHEN UPPER(COALESCE(p_route->>'route_kind', '')) = 'INTER_CAMPUS' THEN 'INTER_CAMPUS'
      ELSE 'COMMUTER'
    END;
  ELSIF NOT v_new AND v_existing_kind IS NOT NULL THEN
    v_route_kind := v_existing_kind;
  ELSE
    v_route_kind := 'COMMUTER';
  END IF;

  IF COALESCE(p_actor_role, '') <> 'super_admin' AND (v_route_kind = 'INTER_CAMPUS' OR COALESCE(v_existing_kind, '') = 'INTER_CAMPUS') THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Only a super admin can manage inter-campus routes.');
  END IF;

  IF v_route_kind = 'INTER_CAMPUS' THEN
    v_origin_campus_id := COALESCE(
      NULLIF(trim(COALESCE(p_route->>'origin_campus_id', '')), ''),
      NULLIF(trim(COALESCE(p_route->>'campus_id', '')), ''),
      v_existing_origin,
      v_campus_id
    );
    v_destination_campus_id := COALESCE(
      NULLIF(trim(COALESCE(p_route->>'destination_campus_id', '')), ''),
      v_existing_dest
    );
    IF v_origin_campus_id IS NULL OR v_destination_campus_id IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Origin campus and destination campus are required.');
    END IF;
    IF v_origin_campus_id = v_destination_campus_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Origin campus and destination campus must be different.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM campuses WHERE id = v_origin_campus_id)
       OR NOT EXISTS (SELECT 1 FROM campuses WHERE id = v_destination_campus_id) THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Selected origin or destination campus does not exist.');
    END IF;
    v_campus_id := v_origin_campus_id;
    v_rest_zone_id := NULL;
    v_has_rest_zone := true;
  ELSE
    IF v_new THEN
      v_campus_id := NULLIF(trim(COALESCE(p_route->>'campus_id', '')), '');
    END IF;
    v_origin_campus_id := NULL;
    v_destination_campus_id := NULL;
  END IF;

  IF v_has_rest_zone AND v_rest_zone_id IS NOT NULL THEN
    SELECT campus_id INTO v_rz_campus_id FROM rest_zones WHERE id::text = v_rest_zone_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Selected depot does not exist.');
    END IF;
    IF v_campus_id IS NOT NULL AND v_rz_campus_id IS NOT NULL AND v_rz_campus_id <> v_campus_id THEN
      RETURN jsonb_build_object('ok', false, 'error', 'Depot belongs to a different campus than this route.');
    END IF;
  END IF;

  IF p_new_stops IS NOT NULL AND jsonb_typeof(p_new_stops) = 'array' THEN
    FOR v_ns IN SELECT jsonb_array_elements(p_new_stops)
    LOOP
      v_stop_id := NULLIF(trim(COALESCE(v_ns->>'id', '')), '');
      v_stop_name := NULLIF(trim(COALESCE(v_ns->>'name', '')), '');
      v_stop_code := NULLIF(trim(COALESCE(v_ns->>'code', '')), '');
      v_lat := NULLIF(v_ns->>'latitude', '')::double precision;
      v_lng := NULLIF(v_ns->>'longitude', '')::double precision;
      v_zone_id := NULLIF(trim(COALESCE(v_ns->>'zone_id', '')), '');
      v_zone_code := NULLIF(UPPER(trim(COALESCE(v_ns->>'zone_code', ''))), '');
      v_stop_campus_id := COALESCE(NULLIF(trim(COALESCE(v_ns->>'campus_id', '')), ''), v_campus_id);
      v_is_merge := COALESCE((v_ns->>'is_bus_merge_stop')::boolean, false);

      IF v_stop_id IS NULL OR v_stop_name IS NULL THEN
        RAISE EXCEPTION 'Each new stop requires id and name.';
      END IF;
      IF v_lat IS NULL OR v_lng IS NULL OR abs(v_lat) > 90 OR abs(v_lng) > 180 OR (v_lat = 0 AND v_lng = 0) THEN
        RAISE EXCEPTION 'Invalid coordinates for new stop %.', v_stop_name;
      END IF;
      IF v_route_kind = 'INTER_CAMPUS' THEN
        IF v_stop_campus_id IS NOT NULL
           AND v_stop_campus_id <> v_origin_campus_id
           AND v_stop_campus_id <> v_destination_campus_id THEN
          RAISE EXCEPTION 'New stop % belongs to a different campus.', v_stop_name;
        END IF;
      ELSIF v_campus_id IS NOT NULL AND v_stop_campus_id IS NOT NULL AND v_stop_campus_id <> v_campus_id THEN
        RAISE EXCEPTION 'New stop % belongs to a different campus.', v_stop_name;
      END IF;

      IF v_zone_id IS NOT NULL THEN
        SELECT id, code INTO v_zone_id, v_zone_code
        FROM transit_zones
        WHERE id = v_zone_id AND (v_stop_campus_id IS NULL OR campus_id = v_stop_campus_id);
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Invalid transit zone for stop %.', v_stop_name;
        END IF;
      ELSIF v_zone_code IS NOT NULL AND v_stop_campus_id IS NOT NULL THEN
        SELECT id, code INTO v_zone_id, v_zone_code
        FROM transit_zones
        WHERE campus_id = v_stop_campus_id AND UPPER(code) = v_zone_code
        LIMIT 1;
      END IF;

      INSERT INTO stops (
        id, name, code, latitude, longitude, landmark,
        geofence_radius, campus_id, zone_id, zone_code, is_bus_merge_stop
      )
      VALUES (
        v_stop_id,
        v_stop_name,
        COALESCE(v_stop_code, 'ST-' || UPPER(substr(v_stop_id, 1, 6))),
        v_lat,
        v_lng,
        NULLIF(trim(COALESCE(v_ns->>'landmark', '')), ''),
        GREATEST(20, LEAST(1000, COALESCE(NULLIF(v_ns->>'geofence_radius', '')::int, 80))),
        v_stop_campus_id,
        v_zone_id,
        v_zone_code,
        v_is_merge
      )
      ON CONFLICT (id) DO NOTHING;

      INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
      VALUES (p_actor, p_actor_role, 'STOP_CREATED', 'Stop', v_stop_id, v_ns, 'Stop created during corridor save');

      IF v_is_merge THEN
        v_merge_code := 'MP-' || COALESCE(NULLIF(REGEXP_REPLACE(UPPER(COALESCE(v_stop_code, v_stop_id)), '[^A-Z0-9_-]', '', 'g'), ''), UPPER(substr(v_stop_id, 1, 8)));
        INSERT INTO bus_merge_points (stop_id, route_id, name, code, description, is_active)
        VALUES (
          v_stop_id,
          NULL,
          v_stop_name || ' Merge Junction',
          v_merge_code,
          'Designated bus-to-bus transfer point',
          true
        )
        ON CONFLICT (code) DO UPDATE SET
          stop_id = EXCLUDED.stop_id,
          name = EXCLUDED.name,
          is_active = true;
      END IF;
    END LOOP;
  END IF;

  IF p_stops IS NOT NULL AND v_campus_id IS NOT NULL AND v_route_kind <> 'INTER_CAMPUS' THEN
    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements(p_stops) AS s
      JOIN stops st ON st.id = s->>'stop_id'
      WHERE st.campus_id IS NOT NULL AND st.campus_id <> v_campus_id
    ) THEN
      RAISE EXCEPTION 'One or more stops belong to a different campus.';
    END IF;
  END IF;

  IF p_stop_updates IS NOT NULL AND jsonb_typeof(p_stop_updates) = 'array' THEN
    FOR v_su IN SELECT jsonb_array_elements(p_stop_updates)
    LOOP
      v_stop_id := NULLIF(trim(COALESCE(v_su->>'id', '')), '');
      IF v_stop_id IS NULL THEN
        CONTINUE;
      END IF;

      SELECT campus_id INTO v_stop_campus_id FROM stops WHERE id = v_stop_id;
      IF NOT FOUND THEN
        CONTINUE;
      END IF;
      IF v_route_kind = 'INTER_CAMPUS' THEN
        IF v_stop_campus_id IS NOT NULL
           AND v_stop_campus_id <> v_origin_campus_id
           AND v_stop_campus_id <> v_destination_campus_id THEN
          RAISE EXCEPTION 'Cannot update stop % from another campus.', v_stop_id;
        END IF;
      ELSIF v_campus_id IS NOT NULL AND v_stop_campus_id IS NOT NULL AND v_stop_campus_id <> v_campus_id THEN
        RAISE EXCEPTION 'Cannot update stop % from another campus.', v_stop_id;
      END IF;

      v_zone_id := NULL;
      v_zone_code := NULL;
      IF (v_su ? 'zone_id') AND NULLIF(trim(COALESCE(v_su->>'zone_id', '')), '') IS NOT NULL THEN
        SELECT id, code INTO v_zone_id, v_zone_code
        FROM transit_zones
        WHERE id = NULLIF(trim(v_su->>'zone_id'), '')
          AND (COALESCE(v_stop_campus_id, v_campus_id) IS NULL OR campus_id = COALESCE(v_stop_campus_id, v_campus_id));
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Selected fare zone does not belong to this campus.';
        END IF;
      ELSIF (v_su ? 'zone_code') AND NULLIF(trim(COALESCE(v_su->>'zone_code', '')), '') IS NOT NULL THEN
        v_zone_code := UPPER(trim(v_su->>'zone_code'));
        IF COALESCE(v_stop_campus_id, v_campus_id) IS NOT NULL THEN
          SELECT id, code INTO v_zone_id, v_zone_code
          FROM transit_zones
          WHERE campus_id = COALESCE(v_stop_campus_id, v_campus_id) AND UPPER(code) = v_zone_code
          LIMIT 1;
        END IF;
      END IF;

      IF (v_su ? 'latitude') AND (v_su ? 'longitude') THEN
        v_lat := NULLIF(v_su->>'latitude', '')::double precision;
        v_lng := NULLIF(v_su->>'longitude', '')::double precision;
        IF v_lat IS NULL OR v_lng IS NULL OR abs(v_lat) > 90 OR abs(v_lng) > 180 OR (v_lat = 0 AND v_lng = 0) THEN
          RAISE EXCEPTION 'Invalid coordinates for stop update %.', v_stop_id;
        END IF;
      END IF;

      UPDATE stops SET
        name = COALESCE(NULLIF(trim(COALESCE(v_su->>'name', '')), ''), name),
        code = COALESCE(NULLIF(trim(COALESCE(v_su->>'code', '')), ''), code),
        landmark = CASE WHEN (v_su ? 'landmark') THEN NULLIF(trim(COALESCE(v_su->>'landmark', '')), '') ELSE landmark END,
        latitude = CASE WHEN (v_su ? 'latitude') AND NULLIF(v_su->>'latitude', '') IS NOT NULL THEN (v_su->>'latitude')::double precision ELSE latitude END,
        longitude = CASE WHEN (v_su ? 'longitude') AND NULLIF(v_su->>'longitude', '') IS NOT NULL THEN (v_su->>'longitude')::double precision ELSE longitude END,
        zone_id = CASE WHEN v_zone_id IS NOT NULL THEN v_zone_id ELSE zone_id END,
        zone_code = CASE WHEN v_zone_code IS NOT NULL THEN v_zone_code ELSE zone_code END,
        is_bus_merge_stop = CASE WHEN (v_su ? 'is_bus_merge_stop') THEN COALESCE((v_su->>'is_bus_merge_stop')::boolean, is_bus_merge_stop) ELSE is_bus_merge_stop END
      WHERE id = v_stop_id;

      IF (v_su ? 'is_bus_merge_stop') THEN
        IF COALESCE((v_su->>'is_bus_merge_stop')::boolean, false) THEN
          SELECT name, code INTO v_stop_name, v_stop_code FROM stops WHERE id = v_stop_id;
          v_merge_code := 'MP-' || COALESCE(NULLIF(REGEXP_REPLACE(UPPER(COALESCE(v_stop_code, v_stop_id)), '[^A-Z0-9_-]', '', 'g'), ''), UPPER(substr(v_stop_id, 1, 8)));
          INSERT INTO bus_merge_points (stop_id, route_id, name, code, description, is_active)
          VALUES (v_stop_id, NULL, v_stop_name || ' Merge Junction', v_merge_code, 'Designated bus-to-bus transfer point', true)
          ON CONFLICT (code) DO UPDATE SET stop_id = EXCLUDED.stop_id, name = EXCLUDED.name, is_active = true;
        ELSE
          UPDATE bus_merge_points SET is_active = false WHERE stop_id = v_stop_id AND route_id IS NULL;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF v_new THEN
    INSERT INTO routes (
      id, code, name, description, route_kind, color,
      total_distance_km, estimated_duration_mins, is_active,
      campus_id, origin_campus_id, destination_campus_id, rest_zone_id
    )
    VALUES (
      v_id,
      p_route->>'code',
      p_route->>'name',
      p_route->>'description',
      v_route_kind,
      p_route->>'color',
      NULLIF(p_route->>'total_distance_km', '')::numeric,
      NULLIF(p_route->>'estimated_duration_mins', '')::int,
      COALESCE((p_route->>'is_active')::boolean, true),
      v_campus_id,
      v_origin_campus_id,
      v_destination_campus_id,
      CASE WHEN v_has_rest_zone THEN v_rest_zone_id ELSE NULL END
    );
  ELSE
    UPDATE routes SET
      code = COALESCE(p_route->>'code', code),
      name = COALESCE(p_route->>'name', name),
      description = COALESCE(p_route->>'description', description),
      route_kind = v_route_kind,
      color = COALESCE(p_route->>'color', color),
      total_distance_km = CASE WHEN (p_route ? 'total_distance_km') THEN NULLIF(p_route->>'total_distance_km', '')::numeric ELSE total_distance_km END,
      estimated_duration_mins = CASE WHEN (p_route ? 'estimated_duration_mins') THEN NULLIF(p_route->>'estimated_duration_mins', '')::int ELSE estimated_duration_mins END,
      is_active = COALESCE((p_route->>'is_active')::boolean, is_active),
      campus_id = COALESCE(v_campus_id, campus_id),
      origin_campus_id = CASE WHEN v_route_kind = 'INTER_CAMPUS' THEN v_origin_campus_id ELSE NULL END,
      destination_campus_id = CASE WHEN v_route_kind = 'INTER_CAMPUS' THEN v_destination_campus_id ELSE NULL END,
      rest_zone_id = CASE WHEN v_has_rest_zone THEN v_rest_zone_id ELSE rest_zone_id END
    WHERE id::text = v_id;
  END IF;

  IF p_stops IS NOT NULL THEN
    DELETE FROM route_stops WHERE route_id::text = v_id;
    INSERT INTO route_stops (route_id, stop_id, stop_order, arrival_offset_minutes, buffer_time_minutes)
    SELECT v_id, s->>'stop_id', COALESCE((s->>'stop_order')::int, ord::int), COALESCE((s->>'arrival_offset_minutes')::int, 0), COALESCE((s->>'buffer_time_minutes')::int, 0)
    FROM jsonb_array_elements(p_stops) WITH ORDINALITY AS t(s, ord)
    WHERE s->>'stop_id' IS NOT NULL;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (
    p_actor,
    p_actor_role,
    CASE WHEN v_new THEN 'ROUTE_CREATED' ELSE 'ROUTE_UPDATED' END,
    'Route',
    v_id,
    p_route,
    CASE WHEN v_route_kind = 'INTER_CAMPUS' THEN 'Inter-campus route saved by super admin' ELSE 'Route saved by transport admin' END
  );

  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION
  WHEN raise_exception THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_delete_route(p_route_id TEXT, p_actor TEXT, p_actor_role TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_route_kind TEXT;
BEGIN
  SELECT route_kind INTO v_route_kind FROM routes WHERE id::text = p_route_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Route not found.');
  END IF;
  IF v_route_kind = 'INTER_CAMPUS' AND COALESCE(p_actor_role, '') <> 'super_admin' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Only a super admin can delete inter-campus routes.');
  END IF;

  IF EXISTS (SELECT 1 FROM trips WHERE route_id::text = p_route_id AND trip_date >= (now() AT TIME ZONE 'Asia/Kolkata')::date AND status::text <> 'CANCELLED') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'This route has runs today or later. Cancel them first, or switch the route off instead.');
  END IF;
  IF EXISTS (SELECT 1 FROM trips WHERE route_id::text = p_route_id) THEN
    UPDATE routes SET is_active = false WHERE id::text = p_route_id;
    UPDATE buses SET current_route_id = NULL WHERE current_route_id::text = p_route_id;
    INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
    VALUES (p_actor, p_actor_role, 'ROUTE_DEACTIVATED', 'Route', p_route_id, 'Route has past trips; switched off instead of deleted');
    RETURN jsonb_build_object('ok', true, 'deactivated', true);
  END IF;
  DELETE FROM route_stops WHERE route_id::text = p_route_id;
  UPDATE buses SET current_route_id = NULL WHERE current_route_id::text = p_route_id;
  DELETE FROM routes WHERE id::text = p_route_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, reason)
  VALUES (p_actor, p_actor_role, 'ROUTE_DELETED', 'Route', p_route_id, 'Route deleted');
  RETURN jsonb_build_object('ok', true, 'deleted', true);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_route(JSONB, JSONB, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_delete_route(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_route(JSONB, JSONB, TEXT, TEXT, JSONB, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_route(TEXT, TEXT, TEXT) TO service_role;

COMMIT;
