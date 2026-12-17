-- Extend admin_save_route to persist and campus-validate routes.rest_zone_id.
-- Prevents a route from linking an overnight depot belonging to another campus.

CREATE OR REPLACE FUNCTION public.admin_save_route(p_route JSONB, p_stops JSONB, p_actor TEXT, p_actor_role TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id TEXT := p_route->>'id';
  v_new BOOLEAN;
  v_campus_id TEXT;
  v_has_rest_zone BOOLEAN := (p_route ? 'rest_zone_id');
  v_rest_zone_id TEXT := NULLIF(trim(COALESCE(p_route->>'rest_zone_id', '')), '');
  v_rz_campus_id TEXT;
BEGIN
  IF v_id IS NULL OR v_id = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Route id is required.'); END IF;
  IF COALESCE(trim(p_route->>'name'), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Route name is required.'); END IF;

  SELECT campus_id INTO v_campus_id FROM routes WHERE id::text = v_id;
  v_new := NOT FOUND;
  IF v_new THEN
    v_campus_id := NULLIF(trim(COALESCE(p_route->>'campus_id', '')), '');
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

  IF v_new THEN
    INSERT INTO routes (id, code, name, description, direction, color, total_distance_km, estimated_duration_mins, is_active, campus_id, rest_zone_id)
    VALUES (
      v_id,
      p_route->>'code',
      p_route->>'name',
      p_route->>'description',
      p_route->>'direction',
      p_route->>'color',
      NULLIF(p_route->>'total_distance_km', '')::numeric,
      NULLIF(p_route->>'estimated_duration_mins', '')::int,
      COALESCE((p_route->>'is_active')::boolean, true),
      v_campus_id,
      CASE WHEN v_has_rest_zone THEN v_rest_zone_id ELSE NULL END
    );
  ELSE
    UPDATE routes SET
      code = COALESCE(p_route->>'code', code),
      name = COALESCE(p_route->>'name', name),
      description = COALESCE(p_route->>'description', description),
      direction = COALESCE(p_route->>'direction', direction),
      color = COALESCE(p_route->>'color', color),
      total_distance_km = CASE WHEN (p_route ? 'total_distance_km') THEN NULLIF(p_route->>'total_distance_km', '')::numeric ELSE total_distance_km END,
      estimated_duration_mins = CASE WHEN (p_route ? 'estimated_duration_mins') THEN NULLIF(p_route->>'estimated_duration_mins', '')::int ELSE estimated_duration_mins END,
      is_active = COALESCE((p_route->>'is_active')::boolean, is_active),
      rest_zone_id = CASE WHEN v_has_rest_zone THEN v_rest_zone_id ELSE rest_zone_id END
    WHERE id::text = v_id;
  END IF;

  -- p_stops = NULL keeps the current stops; an array replaces them in order.
  IF p_stops IS NOT NULL THEN
    DELETE FROM route_stops WHERE route_id::text = v_id;
    INSERT INTO route_stops (route_id, stop_id, stop_order, arrival_offset_minutes, buffer_time_minutes)
    SELECT v_id, s->>'stop_id', COALESCE((s->>'stop_order')::int, ord::int), COALESCE((s->>'arrival_offset_minutes')::int, 0), COALESCE((s->>'buffer_time_minutes')::int, 0)
    FROM jsonb_array_elements(p_stops) WITH ORDINALITY AS t(s, ord)
    WHERE s->>'stop_id' IS NOT NULL;
  END IF;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (p_actor, p_actor_role, CASE WHEN v_new THEN 'ROUTE_CREATED' ELSE 'ROUTE_UPDATED' END, 'Route', v_id, p_route, 'Route saved by transport admin');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_save_route(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_save_route(JSONB, JSONB, TEXT, TEXT) TO service_role;

