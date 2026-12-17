-- Option B Phase 1 (zero-downtime): introduce routes.route_kind ('COMMUTER' | 'INTER_CAMPUS'),
-- remove dependency on routes.direction in Postgres functions, and reverse unconsolidated evening
-- dynamic_route_plans sequences automatically when shift direction is CAMPUS_TO_HOME.

ALTER TABLE public.routes
  ADD COLUMN IF NOT EXISTS route_kind TEXT;

UPDATE public.routes
SET route_kind = CASE
  WHEN UPPER(COALESCE(direction, '')) = 'CAMPUS_TO_CAMPUS' THEN 'INTER_CAMPUS'
  ELSE 'COMMUTER'
END
WHERE route_kind IS NULL;

ALTER TABLE public.routes
  ALTER COLUMN route_kind SET DEFAULT 'COMMUTER',
  ALTER COLUMN route_kind SET NOT NULL;

ALTER TABLE public.routes DROP CONSTRAINT IF EXISTS routes_route_kind_check;
ALTER TABLE public.routes
  ADD CONSTRAINT routes_route_kind_check CHECK (route_kind IN ('COMMUTER', 'INTER_CAMPUS'));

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
  v_has_rest_zone BOOLEAN := (p_route ? 'rest_zone_id');
  v_rest_zone_id TEXT := NULLIF(trim(COALESCE(p_route->>'rest_zone_id', '')), '');
  v_rz_campus_id TEXT;
  v_route_kind TEXT := CASE
    WHEN UPPER(COALESCE(p_route->>'route_kind', '')) = 'INTER_CAMPUS'
      OR UPPER(COALESCE(p_route->>'direction', '')) = 'CAMPUS_TO_CAMPUS'
      THEN 'INTER_CAMPUS'
    ELSE 'COMMUTER'
  END;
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

  SELECT campus_id INTO v_campus_id FROM routes WHERE id::text = v_id;
  v_new := NOT FOUND;
  IF v_new THEN
    v_campus_id := NULLIF(trim(COALESCE(p_route->>'campus_id', '')), '');
  END IF;

  IF v_route_kind = 'INTER_CAMPUS' THEN
    v_rest_zone_id := NULL;
    v_has_rest_zone := true;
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
      IF v_campus_id IS NOT NULL AND v_stop_campus_id IS NOT NULL AND v_stop_campus_id <> v_campus_id THEN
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
      IF v_campus_id IS NOT NULL AND v_stop_campus_id IS NOT NULL AND v_stop_campus_id <> v_campus_id THEN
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
    INSERT INTO routes (id, code, name, description, route_kind, color, total_distance_km, estimated_duration_mins, is_active, campus_id, rest_zone_id)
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
      CASE WHEN v_has_rest_zone THEN v_rest_zone_id ELSE NULL END
    );
  ELSE
    UPDATE routes SET
      code = COALESCE(p_route->>'code', code),
      name = COALESCE(p_route->>'name', name),
      description = COALESCE(p_route->>'description', description),
      route_kind = CASE WHEN (p_route ? 'route_kind' OR p_route ? 'direction') THEN v_route_kind ELSE route_kind END,
      color = COALESCE(p_route->>'color', color),
      total_distance_km = CASE WHEN (p_route ? 'total_distance_km') THEN NULLIF(p_route->>'total_distance_km', '')::numeric ELSE total_distance_km END,
      estimated_duration_mins = CASE WHEN (p_route ? 'estimated_duration_mins') THEN NULLIF(p_route->>'estimated_duration_mins', '')::int ELSE estimated_duration_mins END,
      is_active = COALESCE((p_route->>'is_active')::boolean, is_active),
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
  VALUES (p_actor, p_actor_role, CASE WHEN v_new THEN 'ROUTE_CREATED' ELSE 'ROUTE_UPDATED' END, 'Route', v_id, p_route, 'Route saved by transport admin');

  RETURN jsonb_build_object('ok', true, 'id', v_id);
EXCEPTION
  WHEN raise_exception THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
END;
$function$;

CREATE OR REPLACE FUNCTION public.build_run_plan(p_trip_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t RECORD; v_dir TEXT; v_seq TEXT[]; v_demand INT[] := '{}'; v_skip TEXT[] := '{}'; v_stop TEXT; v_n INT;
  v_total INT := 0; v_riders INT := 0; v_first TEXT; v_last TEXT; v_id UUID; i INT; v_rider_stops TEXT[];
  v_reverse BOOLEAN;
BEGIN
  SELECT tr.id, tr.trip_date, tr.shift_id, tr.bus_id, tr.route_id, tr.status,
         sh.direction AS shift_dir, r.route_kind, r.total_distance_km, r.estimated_duration_mins
    INTO t
    FROM trips tr LEFT JOIN shifts sh ON sh.id = tr.shift_id LEFT JOIN routes r ON r.id = tr.route_id
   WHERE tr.id = p_trip_id;
  IF NOT FOUND OR t.route_id IS NULL OR t.bus_id IS NULL OR t.shift_id IS NULL THEN RETURN NULL; END IF;

  v_dir := COALESCE(
    NULLIF(t.shift_dir, ''),
    CASE WHEN COALESCE(t.route_kind, 'COMMUTER') = 'INTER_CAMPUS' THEN 'CAMPUS_TO_CAMPUS' ELSE 'HOME_TO_CAMPUS' END
  );
  IF v_dir NOT IN ('HOME_TO_CAMPUS', 'CAMPUS_TO_HOME', 'CAMPUS_TO_CAMPUS') THEN v_dir := 'HOME_TO_CAMPUS'; END IF;

  v_reverse := (v_dir = 'CAMPUS_TO_HOME' AND COALESCE(t.route_kind, 'COMMUTER') = 'COMMUTER');

  IF v_reverse THEN
    SELECT array_agg(rs.stop_id ORDER BY rs.stop_order DESC)
      INTO v_seq
      FROM route_stops rs
     WHERE rs.route_id = t.route_id AND rs.stop_id IS NOT NULL;
  ELSE
    SELECT array_agg(rs.stop_id ORDER BY rs.stop_order ASC)
      INTO v_seq
      FROM route_stops rs
     WHERE rs.route_id = t.route_id AND rs.stop_id IS NOT NULL;
  END IF;
  IF v_seq IS NULL OR array_length(v_seq, 1) IS NULL THEN RETURN NULL; END IF;
  v_first := v_seq[1];
  v_last := v_seq[array_length(v_seq, 1)];

  SELECT COALESCE(array_agg(x.stop_id), '{}') INTO v_rider_stops FROM (
    SELECT CASE WHEN v_dir = 'CAMPUS_TO_HOME' THEN COALESCE(s.auto_assigned_stop_id, s.primary_stop_id, b.boarding_stop_id) ELSE b.boarding_stop_id END AS stop_id
      FROM bus_reservations b JOIN students s ON s.id = b.student_id
     WHERE b.trip_id = t.id AND b.status NOT IN ('CANCELLED', 'SWITCHED')
    UNION ALL
    SELECT CASE WHEN v_dir = 'CAMPUS_TO_HOME' THEN COALESCE(rd.stop_id, tx.boarding_stop_id) ELSE COALESCE(tx.boarding_stop_id, rd.stop_id) END
      FROM teacher_reservations tx LEFT JOIN teacher_rides rd ON rd.user_id = tx.user_id
     WHERE tx.trip_id = t.id AND tx.status <> 'CANCELLED'
  ) x;
  v_riders := COALESCE(array_length(v_rider_stops, 1), 0);

  FOR i IN 1 .. array_length(v_seq, 1) LOOP
    v_stop := v_seq[i];
    SELECT count(*) INTO v_n FROM unnest(v_rider_stops) u WHERE u = v_stop;
    v_demand := v_demand || v_n;
    v_total := v_total + v_n;
    IF v_n = 0 AND v_stop <> v_first AND v_stop <> v_last THEN v_skip := v_skip || v_stop; END IF;
  END LOOP;

  INSERT INTO dynamic_route_plans (trip_id, route_id, plan_date, shift_id, direction, bus_id, stop_sequence, demand_per_stop, skipped_stop_ids,
                                   total_demand, current_reservations, total_distance_km, estimated_duration_mins, status, locked_at, updated_at)
  VALUES (t.id, t.route_id, t.trip_date, t.shift_id, v_dir, t.bus_id, v_seq, v_demand, v_skip, v_total, v_riders,
          t.total_distance_km, t.estimated_duration_mins,
          CASE WHEN t.status = 'IN_PROGRESS' THEN 'ACTIVE' WHEN t.status = 'COMPLETED' THEN 'COMPLETED' WHEN t.status = 'CANCELLED' THEN 'CANCELLED' ELSE 'PLANNED' END,
          now(), now())
  ON CONFLICT (trip_id) DO UPDATE
    SET route_id = EXCLUDED.route_id, plan_date = EXCLUDED.plan_date, shift_id = EXCLUDED.shift_id, direction = EXCLUDED.direction,
        bus_id = EXCLUDED.bus_id, stop_sequence = EXCLUDED.stop_sequence, demand_per_stop = EXCLUDED.demand_per_stop,
        skipped_stop_ids = EXCLUDED.skipped_stop_ids, total_demand = EXCLUDED.total_demand,
        current_reservations = EXCLUDED.current_reservations, total_distance_km = EXCLUDED.total_distance_km,
        estimated_duration_mins = EXCLUDED.estimated_duration_mins, locked_at = now(), updated_at = now()
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
