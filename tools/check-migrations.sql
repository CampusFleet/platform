-- Which recent migrations (20261220 to 20270204) are applied? Read-only. Paste into the Supabase SQL Editor and run.
-- Migrations run by hand in the SQL Editor are not recorded anywhere, so each one is checked by
-- something only it creates (the newest version of the file). "NOT APPLIED" = run that file. "(data)" rows check data the file changes, not an object it creates.
WITH fn AS (SELECT proname, prosrc, pg_get_function_arguments(p.oid) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'),
col AS (SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema = 'public'),
checks(migration, applied) AS (VALUES
  ('20261220_fares_wallet',                  EXISTS (SELECT 1 FROM col WHERE table_name = 'wallets')),
  ('20261221_auto_runs',                     EXISTS (SELECT 1 FROM fn WHERE proname = 'auto_run_trip')),
  ('20261222_per_trip_auto_assign',          EXISTS (SELECT 1 FROM col WHERE table_name = 'payment_links')),
  ('20261223_chat_postgres',                 EXISTS (SELECT 1 FROM col WHERE table_name = 'chat_conversations')),
  ('20261224_teacher_rehome',                EXISTS (SELECT 1 FROM fn WHERE proname = 'rehome_cancelled_teachers')),
  ('20261225_schema_integrity',              EXISTS (SELECT 1 FROM fn WHERE proname = 'schema_orphan_report')),
  ('20261226_dynamic_route_plans',           EXISTS (SELECT 1 FROM fn WHERE proname = 'build_run_plan')),
  ('20261227_pass_from_wallet_and_shift_changes',
                                             EXISTS (SELECT 1 FROM fn WHERE proname = 'pass_wallet_quote')
                                             AND EXISTS (SELECT 1 FROM col WHERE table_name = 'shifts' AND column_name = 'pending_change')
                                             AND EXISTS (SELECT 1 FROM fn WHERE proname = '_wallet_move' AND prosrc LIKE '%''PASS''%')),
  ('20261228_per_trip_students_on_the_chart', EXISTS (SELECT 1 FROM fn WHERE proname = 'boarding_chart_tick' AND prosrc LIKE '%has_pass%')),
  ('20261229_pass_keeps_pay_per_trip',       EXISTS (SELECT 1 FROM fn WHERE proname = 'buy_pass_from_wallet')
                                             AND NOT EXISTS (SELECT 1 FROM fn WHERE proname = 'buy_pass_from_wallet' AND prosrc LIKE '%billing_mode = ''SUBSCRIPTION''%')),
  ('20261230_chat_channels_fix',             EXISTS (SELECT 1 FROM fn WHERE proname = 'chat_sync_channels' AND prosrc LIKE '%v_bus%')),
  ('20261231_chat_leave',                    EXISTS (SELECT 1 FROM fn WHERE proname = 'chat_leave')),
  ('20270101_fare_home_route',               EXISTS (SELECT 1 FROM fn WHERE proname = 'student_home_route')),
  ('20270102_fleet_areas',                   EXISTS (SELECT 1 FROM col WHERE table_name = 'depot_drive_times')),
  ('20270103_bus_zone_events',               EXISTS (SELECT 1 FROM col WHERE table_name = 'bus_zone_events')),
  ('20270104_bus_day_plans',                 EXISTS (SELECT 1 FROM col WHERE table_name = 'fleet_overflow_suggestions')),
  ('20270105_move_riders',                   EXISTS (SELECT 1 FROM fn WHERE proname = 'move_riders_between_runs')),
  ('20270106_missed_at_stop',                EXISTS (SELECT 1 FROM fn WHERE proname = 'mark_missed_riders')),
  ('20270107_live_merges',                   EXISTS (SELECT 1 FROM col WHERE table_name = 'live_merges')),
  ('20270108_place_road_times',              EXISTS (SELECT 1 FROM col WHERE table_name = 'place_road_times')),
  ('20270109_fleet_cron',                    EXISTS (SELECT 1 FROM fn WHERE proname = 'trigger_fleet_readiness')),
  ('20270110_close_past_trips',              EXISTS (SELECT 1 FROM fn WHERE proname = 'boarding_chart_tick' AND prosrc ILIKE '%interval ''90 minutes''%')),
  ('20270111_single_campus_per_user',        EXISTS (SELECT 1 FROM fn WHERE proname = 'set_user_campus')),
  ('20270112_admin_save_route_rest_zone',    EXISTS (SELECT 1 FROM fn WHERE proname = 'admin_save_route' AND prosrc LIKE '%rest_zone_id%')),
  ('20270113_student_stop_route_guard',      EXISTS (SELECT 1 FROM fn WHERE proname = 'check_student_stop_on_route')),
  ('20270114_zone_upgrade_from_wallet',      EXISTS (SELECT 1 FROM fn WHERE proname = 'upgrade_zone_from_wallet')),
  ('20270115_route_code_unique',             EXISTS (SELECT 1 FROM col WHERE table_name = 'route_id_aliases')),
  ('20270116_backfill_route_typeids (data)', NOT EXISTS (SELECT 1 FROM public.routes WHERE id LIKE 'route-bus-%' OR id = 'route-bht-ddn-placement')),
  ('20270117_stops_route_save_and_integrity', EXISTS (SELECT 1 FROM fn WHERE proname = 'admin_save_route' AND args LIKE '%p_new_stops%')),
  ('20270118_route_kind_migration',          EXISTS (SELECT 1 FROM col WHERE table_name = 'routes' AND column_name = 'route_kind')),
  ('20270119_drop_routes_direction',         NOT EXISTS (SELECT 1 FROM col WHERE table_name = 'routes' AND column_name = 'direction')),
  ('20270120_inter_campus_route_endpoints',  EXISTS (SELECT 1 FROM fn WHERE proname = 'admin_delete_route' AND prosrc LIKE '%INTER_CAMPUS%')),
  ('20270121_rename_owner_to_super_admin',   NOT EXISTS (SELECT 1 FROM public.users WHERE role = 'owner')
                                             AND EXISTS (SELECT 1 FROM fn WHERE proname = 'change_user_role_and_campus' AND prosrc LIKE '%super_admin%')),
  ('20270122_super_admin_inter_campus_trips', EXISTS (SELECT 1 FROM col WHERE table_name = 'trips' AND column_name = 'origin_campus_id')),
  ('20270123_inter_campus_return_date_and_overrides', EXISTS (SELECT 1 FROM col WHERE table_name = 'trip_rider_overrides')),
  ('20270124_inter_campus_rsvp_and_email_outbox', EXISTS (SELECT 1 FROM col WHERE table_name = 'notification_emails')
                                             AND EXISTS (SELECT 1 FROM col WHERE table_name = 'trips' AND column_name = 'rsvp_required')),
  ('20270125_inter_campus_convoy',           EXISTS (SELECT 1 FROM fn WHERE proname = 'collapse_inter_campus_convoy')),
  ('20270126_inter_campus_edit_cancel_emails', EXISTS (SELECT 1 FROM pg_constraint WHERE pg_get_constraintdef(oid) LIKE '%IC_REMOVED%')),
  ('20270127_terms_versions',                EXISTS (SELECT 1 FROM col WHERE table_name = 'terms_versions')),
  ('20270128_dynamic_qr_door_display (data)', NOT EXISTS (SELECT 1 FROM public.transport_settings WHERE validation_locks ? 'staticQr' OR attendance_mode = 'STATIC_QR')),
  ('20270128_zone_trip_fares',               EXISTS (SELECT 1 FROM col WHERE table_name = 'transit_zones' AND column_name = 'per_trip_fare_paise')),
  ('20270129_zone_trip_fare_pricing',        EXISTS (SELECT 1 FROM fn WHERE proname = 'ride_fare' AND prosrc LIKE '%per_trip_fare_paise%')),
  ('20270130_fuel_lagaam',                   EXISTS (SELECT 1 FROM col WHERE table_name = 'bus_fuel_readings')),
  ('20270131_bus_displays',                  EXISTS (SELECT 1 FROM col WHERE table_name = 'bus_displays')),
  ('20270201_fuel_bills_pumps',              EXISTS (SELECT 1 FROM col WHERE table_name = 'fuel_bills')),
  ('20270202_fleet_standby',                 EXISTS (SELECT 1 FROM col WHERE table_name = 'fleet_standby')),
  ('20270203_rfid_reader_setup',             EXISTS (SELECT 1 FROM fn WHERE proname = 'activate_rfid_reader')),
  ('20270204_student_trust',                 EXISTS (SELECT 1 FROM col WHERE table_name = 'student_boarding_flags')
                                             AND EXISTS (SELECT 1 FROM col WHERE table_name = 'transport_settings' AND column_name = 'trust_score'))
)
SELECT migration, CASE WHEN applied THEN 'applied' ELSE 'NOT APPLIED' END AS status FROM checks ORDER BY migration;
