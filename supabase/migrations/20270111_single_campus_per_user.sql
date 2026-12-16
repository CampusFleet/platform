-- Single-campus ownership per user (replaces multi-campus user_campuses reads; user_campuses is kept
-- temporarily as a read-only rollback safety net and can be dropped in a later follow-up migration).
--
-- Model:
--   owner, developer              → all campuses (users.campus_id = NULL)
--   admin                         → exactly one campus (users.campus_id), assigned by owner
--   transport_engineer,
--   transport_admin               → exactly one campus (users.campus_id), stamped to acting admin's campus
--   transport_manager, teacher,
--   driver, conductor, student    → exactly one campus (users.campus_id), stamped to acting admin / transport_admin's campus
--
-- Security:
--   - Live actor role & campus are read from public.users inside each SECURITY DEFINER RPC (never from JWT or body).
--   - Admin / transport_admin must have a non-null campus_id before inviting or changing roles (fail closed).
--   - Admin / transport_admin can only modify same-campus or unassigned (campus_id IS NULL) users;
--     cross-campus transfers go through owner only (prevents horizontal tenant hijack).
--   - Writes and audit_logs rows happen atomically in one transaction.
--   - All RPCs are REVOKEd from PUBLIC, anon, authenticated and GRANTed only to service_role.
--
-- Re-run safe. Needs 20261215_roles.sql and 20261216_user_campuses.sql first.

CREATE INDEX IF NOT EXISTS users_campus_idx ON public.users (campus_id);
CREATE INDEX IF NOT EXISTS users_campus_role_idx ON public.users (campus_id, role) WHERE campus_id IS NOT NULL;

-- 1. Deterministic backfill of users.campus_id.
--    Global roles always have NULL.
UPDATE public.users
   SET campus_id = NULL
 WHERE role IN ('owner', 'developer')
   AND campus_id IS NOT NULL;

--    Non-global users with exactly one row in user_campuses take that active assignment
--    (fixes stale users.campus_id values found during the Dec 2026 audit).
DO $$
BEGIN
  IF to_regclass('public.user_campuses') IS NOT NULL THEN
    WITH single_uc AS (
      SELECT uc.user_id, MIN(uc.campus_id) AS campus_id
        FROM public.user_campuses uc
        JOIN public.users u ON u.id = uc.user_id
       WHERE u.role NOT IN ('owner', 'developer')
       GROUP BY uc.user_id
      HAVING COUNT(*) = 1
    )
    UPDATE public.users u
       SET campus_id = s.campus_id
      FROM single_uc s
     WHERE u.id = s.user_id
       AND u.campus_id IS DISTINCT FROM s.campus_id;
  END IF;
END $$;

--    Students missing users.campus_id inherit their onboarding students.campus_id.
UPDATE public.users u
   SET campus_id = s.campus_id
  FROM public.students s
 WHERE s.user_id = u.id
   AND u.role = 'student'
   AND u.campus_id IS NULL
   AND s.campus_id IS NOT NULL;

-- 2. Atomic role + single-campus update.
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
    'owner', 'admin', 'transport_admin', 'transport_manager',
    'transport_engineer', 'developer', 'teacher', 'driver', 'conductor', 'student'
  ];
  v_owner_roles CONSTANT TEXT[] := ARRAY['owner', 'admin', 'developer'];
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

  -- Live actor authorization from DB (never trust stale JWT claims).
  SELECT role, email, campus_id
    INTO v_actor_role, v_actor_email, v_actor_campus
    FROM public.users
   WHERE id = p_actor
   FOR SHARE;

  IF v_actor_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'code', 'ACTOR_NOT_FOUND', 'error', 'Authentication required.');
  END IF;

  -- Lock target row.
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

  -- Authorization + target campus rules.
  IF v_actor_role = 'owner' THEN
    IF NOT (p_new_role = ANY (v_owner_roles) OR (p_new_role = 'student' AND v_target_role = ANY (v_owner_roles))) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Administrators give this role. Ask an administrator of their campus.');
    END IF;

    IF p_new_role IN ('owner', 'developer') THEN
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
      -- Owner removing a top role back to student.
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
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Ask the owner to assign your campus first.');
    END IF;
    IF v_effective_campus IS NOT NULL AND v_effective_campus <> v_actor_campus THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'WRONG_CAMPUS', 'error', 'This person belongs to another campus. Ask the owner to transfer them.');
    END IF;
    v_new_campus := v_actor_campus;
    SELECT name INTO v_new_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_new_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Your assigned campus no longer exists. Ask the owner to update it.');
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
      RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'WRONG_CAMPUS', 'error', 'This person belongs to another campus. Ask the owner to transfer them.');
    END IF;
    v_new_campus := v_actor_campus;
    SELECT name INTO v_new_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_new_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'code', 'ACTOR_NO_CAMPUS', 'error', 'Your assigned campus no longer exists. Ask your administrator to update it.');
    END IF;

  ELSE
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'You cannot change roles.');
  END IF;

  -- Update user row (triggers handle student profile suspension/restoration and crew staff records).
  UPDATE public.users
     SET role = p_new_role,
         campus_id = v_new_campus
   WHERE id = p_target;

  -- Keep students.campus_id aligned when user is/becomes a student without an active subscription.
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

-- 3. Owner-only single-campus assignment / cross-campus transfer.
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
  IF v_actor_role IS DISTINCT FROM 'owner' THEN
    RETURN jsonb_build_object('ok', false, 'status', 403, 'code', 'FORBIDDEN', 'error', 'Only the owner can assign or transfer campuses.');
  END IF;

  SELECT COALESCE(role, 'student'), campus_id INTO v_target_role, v_old_campus FROM public.users WHERE id = p_target FOR UPDATE;
  IF v_target_role IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 404, 'code', 'NOT_FOUND', 'error', 'User not found.');
  END IF;

  IF v_target_role IN ('owner', 'developer') THEN
    RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'GLOBAL_ROLE', 'error', 'Owners and developers always have all campuses.');
  END IF;

  IF v_new_campus IS NOT NULL THEN
    SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_new_campus;
    IF v_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 400, 'code', 'CAMPUS_NOT_FOUND', 'error', 'That campus does not exist.');
    END IF;
  END IF;

  -- Safety checks when moving someone off an existing campus.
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

-- 4. Atomic scoped account invitation (reads live actor role & campus from DB).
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
  v_owner_roles CONSTANT TEXT[] := ARRAY['owner', 'admin', 'developer'];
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

  IF v_actor_role = 'owner' THEN
    IF NOT (p_role = ANY (v_owner_roles)) THEN
      RETURN jsonb_build_object('ok', false, 'status', 403, 'error', 'You cannot create this role.');
    END IF;
    IF p_role IN ('owner', 'developer') THEN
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
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Ask the owner to assign your campus first.');
    END IF;
    SELECT name INTO v_campus_name FROM public.campuses WHERE id = v_actor_campus;
    IF v_campus_name IS NULL THEN
      RETURN jsonb_build_object('ok', false, 'status', 409, 'error', 'Your assigned campus no longer exists. Ask the owner to update it.');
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

