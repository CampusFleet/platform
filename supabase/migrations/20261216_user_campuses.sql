-- Campus assignments (roles plan O2). Who works on which campus; read by src/lib/security/campus-scope.ts.
-- Rules (same as campusChangeAllowed in src/lib/security/campus-rules.ts):
--   owner  → may assign any campus to anyone except themselves.
--   admin  → may assign only campuses the admin holds, and only to transport_engineer, transport_admin,
--            transport_manager. Campuses of the target that the admin does not hold are left as they are.
--   others → may not assign.
-- Existing staff (admin, transport_admin, transport_manager) are given every campus so nothing changes
-- until someone edits it. Re-run safe. Needs 20261215_roles.sql first.

CREATE TABLE IF NOT EXISTS public.user_campuses (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  campus_id TEXT NOT NULL REFERENCES public.campuses(id) ON DELETE CASCADE,
  assigned_by TEXT,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, campus_id)
);
CREATE INDEX IF NOT EXISTS user_campuses_campus_idx ON public.user_campuses (campus_id);
ALTER TABLE public.user_campuses ENABLE ROW LEVEL SECURITY;

-- Seed: existing admins, transport admins and managers keep seeing every campus (as before) until the
-- owner / an admin narrows it on Team and campuses. Only runs while the table is empty.
INSERT INTO public.user_campuses (user_id, campus_id, assigned_by)
SELECT u.id, c.id, 'seed'
  FROM public.users u CROSS JOIN public.campuses c
 WHERE u.role IN ('admin', 'transport_admin', 'transport_manager')
   AND NOT EXISTS (SELECT 1 FROM public.user_campuses)
ON CONFLICT DO NOTHING;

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

  IF v_actor_role = 'owner' THEN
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
    -- Only touch the admin's own campuses; others stay.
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
