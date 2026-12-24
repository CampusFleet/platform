-- Per-trip zone fares, part 1: the fare column on transit_zones, and no assumed semester fee.
-- Re-run safe. Apply after 20270114_zone_upgrade_from_wallet.sql. Part 2 (pricing) is 20270129_zone_trip_fare_pricing.sql.
--
-- 1. transit_zones.per_trip_fare_paise: the price of one ride (one direction) for every student whose stop is in
--    this zone, whichever bus. NULL = not set: pay per trip is not offered to students in this zone (no default).
-- 2. fulfill_subscription_on_payment: the latest body (20270114) with one change. It used
--    COALESCE(tz.semester_fee, 12000.00), so a student whose zone had no fee got a pass after paying ₹12,000.
--    Now a zone fee that is NULL or <= 0 never activates a subscription.
BEGIN;

ALTER TABLE public.transit_zones ADD COLUMN IF NOT EXISTS per_trip_fare_paise INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transit_zones_per_trip_fare_paise_check'
                   AND conrelid = 'public.transit_zones'::regclass) THEN
    ALTER TABLE public.transit_zones
      ADD CONSTRAINT transit_zones_per_trip_fare_paise_check CHECK (per_trip_fare_paise > 0);
  END IF;
END;
$$;

COMMENT ON COLUMN public.transit_zones.per_trip_fare_paise IS
  'Per-trip fare (one ride, one direction) in paise for students whose stop is in this zone. NULL = pay per trip not offered in this zone.';

-- Same as 20270114 except the zone fee: no COALESCE to an assumed fee.
CREATE OR REPLACE FUNCTION public.fulfill_subscription_on_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_default_plan_id TEXT;
  v_expiry_date DATE;
  v_zone_fee NUMERIC;
  v_total_paid NUMERIC;
BEGIN
  IF NEW.ocr_full_text = 'WALLET_ZONE_UPGRADE' THEN
    RETURN NEW;
  END IF;
  IF (NEW.status = 'PAID' OR NEW.status = 'APPROVED') AND (OLD IS NULL OR OLD.status IS DISTINCT FROM NEW.status) THEN
    SELECT tz.semester_fee INTO v_zone_fee
    FROM public.students s
    LEFT JOIN public.transit_zones tz ON tz.id = s.zone_id
    WHERE s.id = NEW.student_id;

    -- No fee set for the student's zone: never assume one, never activate.
    IF v_zone_fee IS NULL OR v_zone_fee <= 0 THEN
      RETURN NEW;
    END IF;

    SELECT COALESCE(SUM(COALESCE(verified_amount, amount, 0)), 0) INTO v_total_paid
    FROM public.payment_submissions
    WHERE student_id = NEW.student_id AND status = 'APPROVED';

    IF v_total_paid >= v_zone_fee THEN
      SELECT id INTO v_default_plan_id FROM public.subscription_plans LIMIT 1;
      v_expiry_date := (CURRENT_DATE + INTERVAL '6 months')::date;

      INSERT INTO public.subscriptions (student_id, plan_id, start_date, end_date, status)
      VALUES (NEW.student_id, COALESCE(v_default_plan_id, 'plan-standard'), CURRENT_DATE, v_expiry_date, 'ACTIVE')
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
