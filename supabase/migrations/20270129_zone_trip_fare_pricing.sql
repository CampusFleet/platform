-- Per-trip zone fares, part 2: the price of one ride is the per-trip fare of the student's zone.
-- Re-run safe. Apply after 20270128_zone_trip_fares.sql (needs transit_zones.per_trip_fare_paise).
--
-- PRE-FLIGHT (run before applying, read-only). Students on pay per trip whose zone has no per-trip fare: after
-- this migration they are no longer on pay per trip (no rides assigned or charged; the plan page offers the pass
-- or says pay per trip is not available in their zone). Set a fare for their zones first, or tell them.
--
--   SELECT s.id, s.full_name, s.campus_id, s.zone_id, tz.code AS zone_code, tz.name AS zone_name,
--          tz.is_active AS zone_active, tz.per_trip_fare_paise
--     FROM public.students s
--     JOIN public.fare_settings fs ON fs.campus_id = s.campus_id AND fs.per_trip_enabled
--     LEFT JOIN public.transit_zones tz ON tz.id = s.zone_id
--    WHERE s.billing_mode = 'PER_TRIP'
--      AND (tz.id IS NULL OR NOT COALESCE(tz.is_active, true) OR tz.per_trip_fare_paise IS NULL OR tz.per_trip_fare_paise <= 0)
--    ORDER BY s.campus_id, tz.code NULLS FIRST, s.full_name;
--
-- What changes (pay per trip itself, the wallet, holds, charges on BOARDED / ALIGHTED / ABSENT, late cancel,
-- cutoffs, book_paid_ride, auto_book_paid_rides and the home route rule of 20270101 stay exactly as they are):
-- 1. ride_fare(student, route): same signature and columns. fare_paise = per_trip_fare_paise of the student's zone
--    (students.zone_id, the zone that also sets the semester pass), only while that zone is active; NULL when not
--    set. Every stop in a zone costs the same, whichever bus or route. distance_m is still the stop's
--    route_stops.distance_to_campus_m on that route (kept in fare_holds for history; it no longer prices rides).
--    Callers (all go through ride_fare, none calls fare_for directly): _fare_open and trg_fare_check
--    (20270101), book_paid_ride (20270123), boarding_chart_tick (latest 20270124), getPlanOptions (TS).
--    fare_for() and fare_settings.base_fare_paise / per_km_paise / min_fare_paise / round_to_paise are kept
--    but no longer used.
-- 2. student_pays_per_trip(student): also needs a per-trip fare on the student's (active) zone. Without one the
--    student is not on pay per trip (same as src/lib/fares/student-plan.ts getPlanOptions().perTripEnabled).
--    Holds already open still settle (trg_fare_settle does not check this function for a hold it finds).
BEGIN;

CREATE OR REPLACE FUNCTION public.ride_fare(p_student_id TEXT, p_route_id TEXT)
RETURNS TABLE (fare_paise BIGINT, distance_m INTEGER) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT tz.per_trip_fare_paise::BIGINT,
         rs.distance_to_campus_m
    FROM students s
    LEFT JOIN transit_zones tz ON tz.id = s.zone_id
                              AND COALESCE(tz.is_active, true)
                              AND tz.per_trip_fare_paise > 0
    LEFT JOIN route_stops rs ON rs.route_id::text = COALESCE(p_route_id, s.primary_route_id::text)
                            AND rs.stop_id::text = COALESCE(s.auto_assigned_stop_id, s.primary_stop_id)::text
   WHERE s.id = p_student_id
   LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.student_pays_per_trip(p_student_id TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Cheap test first: this runs on every bus_reservations insert.
  IF NOT EXISTS (SELECT 1 FROM students s
                   JOIN fare_settings fs ON fs.campus_id = s.campus_id AND fs.per_trip_enabled
                   JOIN transit_zones tz ON tz.id = s.zone_id AND COALESCE(tz.is_active, true) AND tz.per_trip_fare_paise > 0
                  WHERE s.id = p_student_id AND s.billing_mode = 'PER_TRIP') THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1 FROM students_full sf
     WHERE sf.id = p_student_id
       AND (sf.has_active_subscription OR sf.payment_status IN ('APPROVED', 'COMPLETED'))
       AND (sf.subscription_expiry_date IS NULL OR sf.subscription_expiry_date::date >= CURRENT_DATE));
END;
$$;

COMMENT ON FUNCTION public.fare_for(INTEGER, INTEGER, INTEGER, INTEGER, INTEGER) IS
  'Deprecated (20270129): rides are priced by transit_zones.per_trip_fare_paise through ride_fare(). Kept for history.';

REVOKE ALL ON FUNCTION public.ride_fare(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ride_fare(TEXT, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.student_pays_per_trip(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.student_pays_per_trip(TEXT) TO service_role;
COMMIT;
