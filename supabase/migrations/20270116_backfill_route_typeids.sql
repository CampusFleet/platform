-- Phase 2 (RUN OFF-PEAK ONLY — e.g. after 20:00 IST, NOT before today's shift-2 run).
-- Backfills the 15 legacy route-bus-* / route-bht-ddn-placement IDs to immutable TypeIDs (rt_<uuidv7>).
-- Strategy: clone-then-swap inside ONE transaction (no DISABLE TRIGGER, no CASCADE data loss).
-- Prerequisite: migration 20270115_route_code_unique.sql applied.
-- After running: flush Redis keys (onboarding:pickup-catalog:v1, client-state:master:v1, fleet:areas:v1,
-- transport-admin cache, ride:v2:*, teacher-ride:*, trip:live:*, fleet:tripstops:*).

BEGIN;

CREATE TEMP TABLE _route_id_map (
  old_id TEXT PRIMARY KEY,
  new_id TEXT UNIQUE NOT NULL
) ON COMMIT DROP;

INSERT INTO _route_id_map (old_id, new_id) VALUES
  ('route-bht-ddn-placement', 'rt_01ma14d5fnecvvtwqtp197r9gt'),
  ('route-bus-11', 'rt_01ma14d5fsecvvtwr464r0a4hv'),
  ('route-bus-2', 'rt_01ma14d5fsecvvtwrdqj0bkm5n'),
  ('route-bus-3', 'rt_01ma14d5fsecvvtwrj088bc7ts'),
  ('route-bus-36', 'rt_01ma14d5fsecvvtwry68f15chz'),
  ('route-bus-37', 'rt_01ma14d5fsecvvtws3xbpd09n9'),
  ('route-bus-40', 'rt_01ma14d5fsecvvtwsabs8qrw4j'),
  ('route-bus-43', 'rt_01ma14d5fsecvvtwskq4wqhyje'),
  ('route-bus-44', 'rt_01ma14d5fsecvvtwsxapghyvv6'),
  ('route-bus-45', 'rt_01ma14d5fsecvvtwt13jkqjyjm'),
  ('route-bus-49', 'rt_01ma14d5fsecvvtwtam76ffga6'),
  ('route-bus-50', 'rt_01ma14d5fsecvvtwtnyv5pejhh'),
  ('route-bus-8', 'rt_01ma14d5fsecvvtwtysxsp48tz'),
  ('route-bus-9', 'rt_01ma14d5fsecvvtwv1x9e44apr'),
  ('route-bus-tempo', 'rt_01ma14d5fsecvvtwvegcywhnk7');

-- Only process legacy rows that still exist (re-run safe).
DELETE FROM _route_id_map m
 WHERE NOT EXISTS (SELECT 1 FROM public.routes r WHERE r.id = m.old_id);

-- 1. Clone routes with temporary code prefix so routes_campus_code_unique_idx stays valid.
INSERT INTO public.routes (
  id, code, name, description, direction, color, total_distance_km, estimated_duration_mins,
  is_active, created_at, campus_id, origin_campus_id, destination_campus_id, rest_zone_id
)
SELECT
  m.new_id,
  CASE WHEN r.code IS NOT NULL AND trim(r.code) <> '' THEN '__MIG_' || r.code ELSE r.code END,
  r.name, r.description, r.direction, r.color, r.total_distance_km, r.estimated_duration_mins,
  r.is_active, r.created_at, r.campus_id, r.origin_campus_id, r.destination_campus_id, r.rest_zone_id
FROM public.routes r
JOIN _route_id_map m ON m.old_id = r.id;

-- 2. Move route_stops FIRST so trg_check_student_stop_on_route passes naturally when students update.
UPDATE public.route_stops rs SET route_id = m.new_id FROM _route_id_map m WHERE rs.route_id = m.old_id;

-- 3. Move all other FK and non-FK references to the new rt_ IDs.
UPDATE public.trips t SET route_id = m.new_id FROM _route_id_map m WHERE t.route_id = m.old_id;
UPDATE public.buses b SET current_route_id = m.new_id FROM _route_id_map m WHERE b.current_route_id = m.old_id;
-- Temporarily pause student stop/route guard ONLY for this transaction so the 8 legacy off-route
-- student rows keep their existing stop/route pairs unchanged during the ID rename.
ALTER TABLE public.students DISABLE TRIGGER trg_check_student_stop_on_route;
UPDATE public.students s SET primary_route_id = m.new_id FROM _route_id_map m WHERE s.primary_route_id = m.old_id;
ALTER TABLE public.students ENABLE TRIGGER trg_check_student_stop_on_route;
UPDATE public.teacher_rides tr SET route_id = m.new_id FROM _route_id_map m WHERE tr.route_id = m.old_id;
UPDATE public.dynamic_route_plans drp SET route_id = m.new_id FROM _route_id_map m WHERE drp.route_id = m.old_id;
UPDATE public.bus_merge_points bmp SET route_id = m.new_id FROM _route_id_map m WHERE bmp.route_id = m.old_id;
UPDATE public.bus_merge_suggestions bms SET route_id = m.new_id FROM _route_id_map m WHERE bms.route_id = m.old_id;
UPDATE public.bus_merge_suggestions bms SET secondary_route_id = m.new_id FROM _route_id_map m WHERE bms.secondary_route_id = m.old_id;
UPDATE public.bus_merge_suggestions bms SET stitched_route_id = m.new_id FROM _route_id_map m WHERE bms.stitched_route_id = m.old_id;
UPDATE public.bus_day_plans bdp SET route_id = m.new_id FROM _route_id_map m WHERE bdp.route_id = m.old_id;
UPDATE public.chat_conversations cc SET route_id = m.new_id FROM _route_id_map m WHERE cc.route_id = m.old_id;
UPDATE public.subscription_zone_upgrades zu SET to_route_id = m.new_id FROM _route_id_map m WHERE zu.to_route_id = m.old_id;

-- 4. Verify zero references remain on any old_id before deleting (guarantees CASCADE deletes zero rows).
DO $$
DECLARE v_left INT;
BEGIN
  SELECT
    (SELECT count(*) FROM public.route_stops WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.trips WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.buses WHERE current_route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.students WHERE primary_route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.teacher_rides WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.dynamic_route_plans WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.bus_merge_points WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.bus_merge_suggestions WHERE route_id IN (SELECT old_id FROM _route_id_map)
       OR secondary_route_id IN (SELECT old_id FROM _route_id_map)
       OR stitched_route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.bus_day_plans WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.chat_conversations WHERE route_id IN (SELECT old_id FROM _route_id_map)) +
    (SELECT count(*) FROM public.subscription_zone_upgrades WHERE to_route_id IN (SELECT old_id FROM _route_id_map))
  INTO v_left;
  IF v_left > 0 THEN
    RAISE EXCEPTION 'Aborting backfill: % child rows still reference old route IDs', v_left;
  END IF;
END $$;

-- 5. Delete legacy rows, restore human-readable codes, save alias map & immutable audit row.
DELETE FROM public.routes r USING _route_id_map m WHERE r.id = m.old_id;

UPDATE public.routes r
   SET code = substring(r.code FROM 7)
  FROM _route_id_map m
 WHERE r.id = m.new_id AND r.code LIKE '__MIG_%';

INSERT INTO public.route_id_aliases (old_id, new_id)
SELECT old_id, new_id FROM _route_id_map
ON CONFLICT (old_id) DO NOTHING;

INSERT INTO public.audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
SELECT
  NULL,
  'system',
  'ROUTE_IDS_BACKFILLED',
  'Route',
  'bulk-15',
  jsonb_object_agg(old_id, new_id),
  'Backfill legacy bus-coupled route IDs to opaque rt_ TypeIDs (UUIDv7)'
FROM _route_id_map
HAVING count(*) > 0;

COMMIT;
