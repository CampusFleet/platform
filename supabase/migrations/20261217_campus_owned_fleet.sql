-- Buses, shifts and transit settings belong to one campus (roles plan O4). Re-run safe.
-- Existing rows get the primary campus, so nothing changes until the owner moves something.
-- transport_settings: the row with campus_id NULL stays the default for every campus; a campus row
-- (one per campus) overrides it. Readers use src/lib/settings/transport-settings.ts.

DO $$
DECLARE v_primary TEXT;
BEGIN
  SELECT id INTO v_primary FROM public.campuses ORDER BY is_primary DESC NULLS LAST, name LIMIT 1;

  ALTER TABLE public.buses ADD COLUMN IF NOT EXISTS campus_id TEXT REFERENCES public.campuses(id) ON DELETE SET NULL;
  ALTER TABLE public.shifts ADD COLUMN IF NOT EXISTS campus_id TEXT REFERENCES public.campuses(id) ON DELETE SET NULL;
  ALTER TABLE public.transport_settings ADD COLUMN IF NOT EXISTS campus_id TEXT REFERENCES public.campuses(id) ON DELETE CASCADE;

  IF v_primary IS NOT NULL THEN
    -- A bus on a route takes the route's campus; others the primary campus.
    UPDATE public.buses b SET campus_id = COALESCE(r.campus_id, r.origin_campus_id, v_primary)
      FROM public.routes r WHERE b.campus_id IS NULL AND r.id = b.current_route_id;
    UPDATE public.buses SET campus_id = v_primary WHERE campus_id IS NULL;
    UPDATE public.shifts SET campus_id = v_primary WHERE campus_id IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS buses_campus_idx ON public.buses (campus_id);
CREATE INDEX IF NOT EXISTS shifts_campus_idx ON public.shifts (campus_id);
CREATE UNIQUE INDEX IF NOT EXISTS transport_settings_campus_uniq ON public.transport_settings (campus_id) WHERE campus_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS transport_settings_default_uniq ON public.transport_settings ((campus_id IS NULL)) WHERE campus_id IS NULL;

-- Move a bus to another campus (owner only; checked in the app and here).
-- Refused while the bus has runs today or later that are not cancelled or finished: move those first.
-- Its standing route is cleared when the route is not on the new campus.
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
  IF v_role IS DISTINCT FROM 'owner' THEN RETURN jsonb_build_object('ok', false, 'error', 'Only the owner can move a bus to another campus.'); END IF;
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
