-- Bus routes board (/transport-manager/bus-routes): publish many bus → route moves in one transaction.
-- p_changes: [{ "bus_id": 4, "from": "route-a" | null, "to": "route-b" | null }, ...]
-- "from" is the route the manager saw; if the bus has changed since, nothing is saved (stale board).
-- Returns { ok, changed } or { ok: false, error }. Riders are told by the app after it succeeds.

CREATE OR REPLACE FUNCTION public.set_bus_routes(p_changes JSONB, p_actor TEXT, p_actor_role TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c JSONB;
  v_bus INTEGER;
  v_from TEXT;
  v_to TEXT;
  v_row RECORD;
  v_count INTEGER := 0;
BEGIN
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No changes to save.');
  END IF;
  IF jsonb_array_length(p_changes) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Too many changes at once.');
  END IF;

  -- 1. Check everything first (rows locked), so a bad change saves nothing.
  FOR c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    v_bus := (c->>'bus_id')::INTEGER;
    v_from := NULLIF(c->>'from', '');
    v_to := NULLIF(c->>'to', '');
    SELECT id, bus_number, status, current_route_id INTO v_row FROM buses WHERE id = v_bus FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'error', format('Bus %s was not found.', v_bus));
    END IF;
    IF v_row.current_route_id IS DISTINCT FROM v_from THEN
      RETURN jsonb_build_object('ok', false, 'error', format('Bus %s was changed by someone else. Reload the board and try again.', v_row.bus_number));
    END IF;
    IF v_to IS NOT NULL THEN
      IF v_row.status IN ('MAINTENANCE', 'INACTIVE') THEN
        RETURN jsonb_build_object('ok', false, 'error', format('Bus %s is not in service.', v_row.bus_number));
      END IF;
      IF NOT EXISTS (SELECT 1 FROM routes WHERE id = v_to AND is_active IS NOT FALSE) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'One of the routes is not active.');
      END IF;
    END IF;
  END LOOP;

  -- 2. Save and audit each move.
  FOR c IN SELECT * FROM jsonb_array_elements(p_changes) LOOP
    v_bus := (c->>'bus_id')::INTEGER;
    v_from := NULLIF(c->>'from', '');
    v_to := NULLIF(c->>'to', '');
    IF v_from IS DISTINCT FROM v_to THEN
      UPDATE buses SET current_route_id = v_to WHERE id = v_bus;
      INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value)
      VALUES (p_actor, p_actor_role, 'BUS_ROUTE_SET', 'Bus', v_bus::text,
              jsonb_build_object('route_id', v_from), jsonb_build_object('route_id', v_to, 'via', 'board'));
      v_count := v_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'changed', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.set_bus_routes(JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_bus_routes(JSONB, TEXT, TEXT) TO service_role;
