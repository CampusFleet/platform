-- Persist origin_campus_id / destination_campus_id on routes and restrict INTER_CAMPUS
-- route writes/deletes to the super_admin role as defense-in-depth alongside API checks.

-- Backfill existing INTER_CAMPUS routes whose origin_campus_id was left null while campus_id was set.
UPDATE public.routes
   SET origin_campus_id = campus_id
 WHERE route_kind = 'INTER_CAMPUS'
   AND origin_campus_id IS NULL
   AND campus_id IS NOT NULL
   AND (destination_campus_id IS NULL OR campus_id <> destination_campus_id);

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

  -- Only a super admin may create or modify inter-campus routes.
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

  -- Insert newly drawn corridor stops in the same transaction before writing route_stops.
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

  -- Prevent cross-campus stops on regular commuter corridors (inter-campus may span two campuses).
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
    -- Past trips keep their history: switch the route off instead of deleting it.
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
