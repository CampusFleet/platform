-- DEVELOPMENT DEMO DATA for per-trip zone fares and fuel (apply after 20270128, 20270129, 20270130).
-- Not a migration: the transport admin replaces these values from the panel. Re-run safe.
-- Every demo fuel row is marked: fuel_events.note = 'DEMO', fuel_prices.set_by IS NULL, bus_fuel_days.anomaly_reason
-- starts with 'DEMO'. The cleanup block at the end removes them.
BEGIN;

-- 1. Per-trip fare for zones that have none: cheapest zone of a campus ₹20, then +₹10 per zone (by semester fee).
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY campus_id ORDER BY semester_fee NULLS LAST, code) AS n
    FROM public.transit_zones
   WHERE COALESCE(is_active, true) AND per_trip_fare_paise IS NULL
)
UPDATE public.transit_zones tz
   SET per_trip_fare_paise = LEAST(2000 + (ranked.n - 1) * 1000, 10000), updated_at = now()
  FROM ranked
 WHERE tz.id = ranked.id;

-- 2. Semester pass and pay per trip both on for every campus that has a zone fare.
INSERT INTO public.fare_settings (campus_id, subscription_enabled, per_trip_enabled, updated_at)
SELECT DISTINCT tz.campus_id, true, true, now()
  FROM public.transit_zones tz
 WHERE tz.campus_id IS NOT NULL AND tz.per_trip_fare_paise > 0
ON CONFLICT (campus_id) DO UPDATE SET per_trip_enabled = true, updated_at = now();

-- 3. Bus fuel settings where not set: diesel, 150 L tank, 4 km/L expected.
UPDATE public.buses
   SET fuel_type = COALESCE(fuel_type, 'DIESEL'),
       tank_capacity_l = COALESCE(tank_capacity_l, 150),
       expected_kmpl = COALESCE(expected_kmpl, 4)
 WHERE fuel_type IS NULL OR tank_capacity_l IS NULL OR expected_kmpl IS NULL;

-- 4. Diesel price per campus: ₹95.05/L (Dehradun pump price, 24 Dec 2026) from 30 days ago.
INSERT INTO public.fuel_prices (campus_id, fuel_type, price_paise_per_l, effective_from)
SELECT c.id, 'DIESEL', 9505, CURRENT_DATE - 30 FROM public.campuses c
ON CONFLICT (campus_id, fuel_type, effective_from) DO NOTHING;

-- 5. Two weeks of daily totals for the first 3 buses (about 150-190 km a day, 3.8-4.2 km/L; one bad day).
WITH b AS (SELECT id, row_number() OVER (ORDER BY bus_number) AS k FROM public.buses ORDER BY bus_number LIMIT 3),
d AS (
  SELECT b.id AS bus_id, b.k, g.day::date AS day, (CURRENT_DATE - g.day::date) AS ago
    FROM b CROSS JOIN generate_series(CURRENT_DATE - 14, CURRENT_DATE - 1, interval '1 day') AS g(day)
),
v AS (
  SELECT bus_id, day,
         150 + ((ago * 7 + k * 13) % 41) AS km,
         CASE WHEN k = 1 AND ago = 3 THEN 2.9 ELSE 3.8 + ((ago + k) % 5) * 0.1 END AS kmpl,
         (k = 1 AND ago = 3) AS bad
    FROM d
)
INSERT INTO public.bus_fuel_days (bus_id, day, km, km_source, litres_used, refuel_litres, drop_litres, kmpl, cost_paise, anomaly, anomaly_reason)
SELECT bus_id, day, km, 'ODOMETER', round(km / kmpl, 1), 0, CASE WHEN bad THEN 12 ELSE 0 END, kmpl,
       round(km / kmpl * 9505)::bigint, bad,
       CASE WHEN bad THEN 'DEMO: km/L more than 15% below this bus''s normal' ELSE 'DEMO' END
  FROM v
ON CONFLICT (bus_id, day) DO NOTHING;

-- 6. Refuel and drop events for the same buses: a refuel every 4 days, one unreviewed drop (the bad day).
WITH b AS (SELECT id, row_number() OVER (ORDER BY bus_number) AS k FROM public.buses ORDER BY bus_number LIMIT 3)
INSERT INTO public.fuel_events (bus_id, at, kind, litres, fuel_before, fuel_after, source, note)
SELECT b.id, ((CURRENT_DATE - n * 4)::timestamp + time '06:40') AT TIME ZONE 'Asia/Kolkata', 'REFUEL',
       110 + ((n + b.k) % 3) * 5, 30, 140 + ((n + b.k) % 3) * 5, 'LEVEL', 'DEMO'
  FROM b CROSS JOIN generate_series(1, 3) AS n
UNION ALL
SELECT b.id, ((CURRENT_DATE - 3)::timestamp + time '22:15') AT TIME ZONE 'Asia/Kolkata', 'DROP', 12, 96, 84, 'LEVEL', 'DEMO'
  FROM b WHERE b.k = 1
ON CONFLICT (bus_id, kind, at) DO NOTHING;

COMMIT;

-- CLEANUP (run to remove the demo fuel rows; zone fares and fare settings stay for the admin to edit):
-- DELETE FROM public.fuel_events WHERE note = 'DEMO';
-- DELETE FROM public.bus_fuel_days WHERE anomaly_reason LIKE 'DEMO%';
-- DELETE FROM public.fuel_prices WHERE set_by IS NULL AND price_paise_per_l = 9505;
