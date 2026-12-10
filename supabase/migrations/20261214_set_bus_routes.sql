-- Bus routes board (/transport-manager/bus-routes): publish many bus → route moves in one transaction.
--
-- p_changes:      [{ "bus_id": 4, "from": "route-a" | "", "to": "route-b" | "" }, ...]
--                 "from" is the route the manager saw; if the bus has changed since, nothing is saved.
-- p_replacements: [{ "out": 37, "in": 43, "route": "route-a" }, ...]
--                 Bus "in" takes the place of bus "out" on that route. It is permanent (the standing
--                 route above) and starts with the next run: every run of "out" on that route from today
--                 on that has not started moves to "in". Riders keep their booking; seats of riders not
--                 on board are cleared so the chart seats them on the new bus. Runs under way stay.
-- Returns { ok, changed, moved: [{ trip_id, out, in }] } or { ok: false, error }.
-- Riders are told by the app after it succeeds (src/lib/manager/route-change-notify.ts).
--
-- Re-run safe. An earlier version of this file had a 3-argument set_bus_routes; it is dropped.

DROP FUNCTION IF EXISTS public.set_bus_routes(JSONB, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.set_bus_routes(p_changes JSONB, p_replacements JSONB, p_actor TEXT, p_actor_role TEXT)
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
  v_trip RECORD;
  v_in RECORD;
  v_count INTEGER := 0;
  v_booked INTEGER;
  v_hit TEXT;
  v_moved JSONB := '[]'::jsonb;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'array' OR jsonb_array_length(p_changes) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'No changes to save.');
  END IF;
  IF jsonb_array_length(p_changes) > 200 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Too many changes at once.');
  END IF;
  p_replacements := COALESCE(p_replacements, '[]'::jsonb);

  -- 1. Check every bus first (rows locked), so a bad change saves nothing.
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

  -- 2. Write. Any failure below raises and undoes everything in this block.
  BEGIN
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

    -- Next runs move to the replacement bus.
    FOR c IN SELECT * FROM jsonb_array_elements(p_replacements) LOOP
      SELECT id, bus_number, capacity INTO v_in FROM buses WHERE id = (c->>'in')::INTEGER;
      IF NOT FOUND THEN RAISE EXCEPTION 'Replacement bus was not found.'; END IF;
      FOR v_trip IN
        SELECT t.id, t.trip_date, t.shift_id, t.bus_id, COALESCE(sh.name, 'a run') AS shift_name
          FROM trips t LEFT JOIN shifts sh ON sh.id = t.shift_id
         WHERE t.bus_id = (c->>'out')::INTEGER
           AND t.route_id::text = c->>'route'
           AND t.trip_date >= v_today
           AND t.started_at IS NULL
           AND COALESCE(t.status::text, 'SCHEDULED') NOT IN ('IN_PROGRESS', 'COMPLETED', 'CANCELLED')
         FOR UPDATE OF t
      LOOP
        SELECT (SELECT count(*) FROM bus_reservations WHERE trip_id::text = v_trip.id::text AND status NOT IN ('CANCELLED'))
             + (SELECT count(*) FROM teacher_reservations WHERE trip_id = v_trip.id::text AND status <> 'CANCELLED')
          INTO v_booked;
        IF v_in.capacity IS NOT NULL AND v_booked > v_in.capacity THEN
          RAISE EXCEPTION 'Bus % has % seats but % riders are booked on %.', v_in.bus_number, v_in.capacity, v_booked, v_trip.shift_name;
        END IF;
        UPDATE bus_reservations SET bus_id = v_in.id, chosen_seat = CASE WHEN status = 'BOARDED' THEN chosen_seat ELSE NULL END
         WHERE trip_id::text = v_trip.id::text AND status NOT IN ('CANCELLED');
        UPDATE teacher_reservations SET bus_id = v_in.id, chosen_seat = CASE WHEN status = 'BOARDED' THEN chosen_seat ELSE NULL END
         WHERE trip_id = v_trip.id::text AND status <> 'CANCELLED';
        UPDATE trips SET bus_id = v_in.id WHERE id = v_trip.id;
        INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value, reason)
        VALUES (p_actor, p_actor_role, 'RUN_UPDATED', 'Trip', v_trip.id::text,
                jsonb_build_object('bus_id', v_trip.bus_id), jsonb_build_object('bus_id', v_in.id),
                'Bus replaced on the bus routes board');
        v_moved := v_moved || jsonb_build_object('trip_id', v_trip.id::text, 'out', v_trip.bus_id, 'in', v_in.id, 'date', v_trip.trip_date, 'shift_id', v_trip.shift_id::text);
      END LOOP;
    END LOOP;

    -- After all moves (so a two-way swap is judged on the final state): no bus on two runs at once.
    FOR c IN SELECT * FROM jsonb_array_elements(v_moved) LOOP
      v_hit := _dispatch_overlaps((c->>'date')::date, c->>'trip_id', c->>'shift_id', 'bus_id', c->>'in');
      IF v_hit IS NOT NULL THEN
        SELECT bus_number INTO v_bus FROM buses WHERE id = (c->>'in')::INTEGER;
        RAISE EXCEPTION 'Bus % is already on % at that time. Pick a free bus.', v_bus, v_hit;
      END IF;
    END LOOP;
  EXCEPTION WHEN raise_exception THEN
    RETURN jsonb_build_object('ok', false, 'error', SQLERRM);
  END;

  RETURN jsonb_build_object('ok', true, 'changed', v_count, 'moved', v_moved);
END;
$$;

REVOKE ALL ON FUNCTION public.set_bus_routes(JSONB, JSONB, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_bus_routes(JSONB, JSONB, TEXT, TEXT) TO service_role;
