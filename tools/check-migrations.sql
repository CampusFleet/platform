-- Which recent migrations (20261220 onwards) are applied? Read-only. Paste into the Supabase SQL Editor and run.
-- Migrations run by hand in the SQL Editor are not recorded anywhere, so each one is checked by
-- something only it creates (the newest version of the file). "NOT APPLIED" = run that file.
WITH fn AS (SELECT proname, prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public'),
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
  ('20270109_fleet_cron',                    EXISTS (SELECT 1 FROM fn WHERE proname = 'trigger_fleet_readiness'))
)
SELECT migration, CASE WHEN applied THEN 'applied' ELSE 'NOT APPLIED' END AS status FROM checks ORDER BY migration;
