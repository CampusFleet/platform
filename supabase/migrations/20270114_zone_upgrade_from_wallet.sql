-- Atomic prorated mid-cycle zone upgrades paid from the student wallet (Option A).
-- Rules:
-- 1. Active semester pass only, higher-fee zone only, strictly same campus, non-campus-terminal stop on an active route.
-- 2. Proration uses Asia/Kolkata dates: ceil((new_fee - old_fee) * remaining_days / total_days) rounded UP to nearest ₹1 (min ₹1).
-- 3. Downgrades mid-cycle are blocked (no cash/wallet refunds -> zero downgrade arbitrage).
-- 4. Honest ledger: real wallet debit goes to wallet_ledger ('ZONE_UPGRADE') and payment_submissions ('APPROVED', 'WALLET');
--    elapsed-period difference goes to subscription_zone_upgrades.waived_prior_paise so students_full stays APPROVED
--    without faking cash payments.

BEGIN;

-- 1. Extend wallet_ledger kind CHECK constraint to allow ZONE_UPGRADE.
ALTER TABLE public.wallet_ledger DROP CONSTRAINT IF EXISTS wallet_ledger_kind_check;
ALTER TABLE public.wallet_ledger ADD CONSTRAINT wallet_ledger_kind_check CHECK (
  kind = ANY (ARRAY['TOPUP'::text, 'HOLD'::text, 'RELEASE'::text, 'CHARGE'::text, 'REFUND'::text, 'REFUND_HOLD'::text, 'REFUND_RELEASE'::text, 'PASS'::text, 'ZONE_UPGRADE'::text])
);

-- 2. Extend _wallet_move to accept ZONE_UPGRADE (same balance guard as PASS).
CREATE OR REPLACE FUNCTION public._wallet_move(
  p_student_id text, p_kind text, p_amount bigint, p_reservation text, p_payment text, p_refund uuid, p_note text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE w RECORD;
BEGIN
  INSERT INTO wallets (student_id) VALUES (p_student_id) ON CONFLICT DO NOTHING;
  SELECT * INTO w FROM wallets WHERE student_id = p_student_id FOR UPDATE;
  IF p_kind IN ('HOLD', 'REFUND_HOLD') THEN
    IF w.balance_paise - w.held_paise < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
    UPDATE wallets SET held_paise = held_paise + p_amount, updated_at = now() WHERE student_id = p_student_id;
  ELSIF p_kind IN ('RELEASE', 'REFUND_RELEASE') THEN
    UPDATE wallets SET held_paise = GREATEST(0, held_paise - p_amount), updated_at = now() WHERE student_id = p_student_id;
  ELSIF p_kind IN ('CHARGE', 'REFUND') THEN
    IF w.held_paise < p_amount THEN RAISE EXCEPTION 'Charge of % is more than the held amount %.', p_amount, w.held_paise; END IF;
    UPDATE wallets SET held_paise = held_paise - p_amount, balance_paise = balance_paise - p_amount, updated_at = now()
     WHERE student_id = p_student_id;
  ELSIF p_kind = 'TOPUP' THEN
    UPDATE wallets SET balance_paise = balance_paise + p_amount, updated_at = now() WHERE student_id = p_student_id;
  ELSIF p_kind IN ('PASS', 'ZONE_UPGRADE') THEN
    IF w.balance_paise - w.held_paise < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
    UPDATE wallets SET balance_paise = balance_paise - p_amount, updated_at = now() WHERE student_id = p_student_id;
  ELSE
    RAISE EXCEPTION 'Unknown wallet move %', p_kind;
  END IF;
  INSERT INTO wallet_ledger (student_id, kind, amount_paise, balance_after, held_after, reservation_id, payment_id, refund_request_id, note)
  SELECT p_student_id, p_kind, p_amount, balance_paise, held_paise, p_reservation, p_payment, p_refund, p_note FROM wallets WHERE student_id = p_student_id;
END;
$$;

-- 3. Immutable ledger of mid-cycle zone upgrades.
CREATE TABLE IF NOT EXISTS public.subscription_zone_upgrades (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  from_zone_id TEXT NOT NULL REFERENCES public.transit_zones(id),
  to_zone_id TEXT NOT NULL REFERENCES public.transit_zones(id),
  from_stop_id TEXT,
  to_stop_id TEXT NOT NULL,
  to_route_id TEXT NOT NULL,
  from_fee_paise BIGINT NOT NULL CHECK (from_fee_paise >= 0),
  to_fee_paise BIGINT NOT NULL CHECK (to_fee_paise > from_fee_paise),
  total_days INT NOT NULL CHECK (total_days >= 1),
  remaining_days INT NOT NULL CHECK (remaining_days >= 1),
  charged_paise BIGINT NOT NULL CHECK (charged_paise > 0),
  waived_prior_paise BIGINT NOT NULL CHECK (waived_prior_paise >= 0),
  wallet_ref TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS subscription_zone_upgrades_sub_idx
  ON public.subscription_zone_upgrades(subscription_id);
CREATE INDEX IF NOT EXISTS subscription_zone_upgrades_student_idx
  ON public.subscription_zone_upgrades(student_id, created_at DESC);

ALTER TABLE public.subscription_zone_upgrades ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subscription_zone_upgrades FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.subscription_zone_upgrades TO service_role;

-- 4. Keep students_full honest: subtract active subscription's waived_prior_paise from total_fee_due
--    so prorated upgrades keep payment_status = 'APPROVED' while total_fee_paid shows real money collected.
CREATE OR REPLACE VIEW public.students_full AS
 SELECT DISTINCT ON (s.id) s.id,
    s.user_id,
    s.student_id_code,
    COALESCE(u.full_name, s.full_name) AS full_name,
    u.email,
    u.phone,
    COALESCE(ab.name, ac.name, ''::text) AS department,
    COALESCE(c.semester, s.semester::character varying, ''::text::character varying)::text AS semester,
    COALESCE(camp.name, s.campus, ''::text) AS campus,
    s.campus_id,
    s.primary_stop_id,
    bs.name AS primary_stop_name,
    s.primary_route_id,
    r.name AS primary_route_name,
    s.emergency_contact,
    s.transport_access_suspended,
    (EXISTS ( SELECT 1
           FROM subscriptions sub
          WHERE sub.student_id = s.id AND sub.status = 'ACTIVE'::text AND sub.end_date >= CURRENT_DATE)) AS has_active_subscription,
    ( SELECT max(sub.end_date) AS max
           FROM subscriptions sub
          WHERE sub.student_id = s.id AND sub.status = 'ACTIVE'::text) AS subscription_expiry_date,
    s.class_id,
    COALESCE(c.name, ''::text) AS class_name,
    s.zone_id,
    COALESCE(tz.code, ''::character varying) AS zone_code,
    GREATEST(0::numeric, COALESCE(tz.semester_fee, 0.00) - COALESCE((
      SELECT sum(zu.waived_prior_paise)::numeric / 100.0
      FROM subscription_zone_upgrades zu
      JOIN subscriptions sub ON sub.id = zu.subscription_id
      WHERE zu.student_id = s.id AND sub.status = 'ACTIVE'::text AND sub.end_date >= CURRENT_DATE
    ), 0::numeric)) AS total_fee_due,
    COALESCE(( SELECT sum(COALESCE(ps.verified_amount, ps.amount, 0::numeric)) AS sum
           FROM payment_submissions ps
          WHERE ps.student_id = s.id AND ps.status = 'APPROVED'::text), 0.00) AS total_fee_paid,
        CASE
            WHEN COALESCE(( SELECT sum(COALESCE(ps.verified_amount, ps.amount, 0::numeric)) AS sum
               FROM payment_submissions ps
              WHERE ps.student_id = s.id AND ps.status = 'APPROVED'::text), 0.00)
              >= GREATEST(0::numeric, COALESCE(tz.semester_fee, 0.00) - COALESCE((
                SELECT sum(zu.waived_prior_paise)::numeric / 100.0
                FROM subscription_zone_upgrades zu
                JOIN subscriptions sub ON sub.id = zu.subscription_id
                WHERE zu.student_id = s.id AND sub.status = 'ACTIVE'::text AND sub.end_date >= CURRENT_DATE
              ), 0::numeric))
              AND COALESCE(tz.semester_fee, 0.00) > 0::numeric THEN 'APPROVED'::text
            WHEN (EXISTS ( SELECT 1
               FROM payment_submissions ps
              WHERE ps.student_id = s.id AND ps.status = 'PENDING_APPROVAL'::text)) THEN 'PENDING_APPROVAL'::text
            WHEN COALESCE(( SELECT sum(COALESCE(ps.verified_amount, ps.amount, 0::numeric)) AS sum
               FROM payment_submissions ps
              WHERE ps.student_id = s.id AND ps.status = 'APPROVED'::text), 0.00) > 0::numeric THEN 'PARTIALLY_PAID'::text
            ELSE 'UNPAID'::text
        END AS payment_status,
    u.photo_url,
    u.photo_url AS avatar_url,
    COALESCE(s.photo_locked, u.photo_locked, false) AS photo_locked,
    s.home_latitude,
    s.home_longitude,
    s.home_address,
    s.auto_assigned_stop_id,
    tz.semester_fee AS zone_semester_fee,
    tz.installments_allowed AS zone_installments,
    s.created_at,
    ac.id AS course_id,
    ac.code AS course_code,
    ac.short_name AS course_name,
    ab.id AS branch_id,
    ab.code AS branch_code,
    ab.name AS branch_name,
    asp.id AS specialization_id,
    asp.code AS specialization_code,
    asp.short_label AS specialization_label,
    s.rfid_card_id
   FROM students s
     LEFT JOIN users u ON u.id = s.user_id
     LEFT JOIN classes c ON c.id = s.class_id
     LEFT JOIN academic_specializations asp ON asp.id = c.specialization_id
     LEFT JOIN academic_branches ab ON ab.id = asp.branch_id
     LEFT JOIN academic_courses ac ON ac.id = ab.course_id
     LEFT JOIN transit_zones tz ON tz.id = s.zone_id
     LEFT JOIN campuses camp ON camp.id = s.campus_id
     LEFT JOIN stops bs ON bs.id = s.primary_stop_id
     LEFT JOIN routes r ON r.id = s.primary_route_id
  ORDER BY s.id, s.created_at DESC;

-- 4b. Prevent mid-cycle zone upgrade payment rows from extending/duplicating active subscriptions.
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
    SELECT COALESCE(tz.semester_fee, 12000.00) INTO v_zone_fee
    FROM public.students s
    LEFT JOIN public.transit_zones tz ON tz.id = s.zone_id
    WHERE s.id = NEW.student_id;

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

-- 5. Pure SQL quote helper (computes exact server-side proration using Asia/Kolkata dates).
CREATE OR REPLACE FUNCTION public.zone_upgrade_quote(p_student_id TEXT, p_stop_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student RECORD;
  v_sub RECORD;
  v_camp RECORD;
  v_stop RECORD;
  v_route RECORD;
  v_from_zone RECORD;
  v_to_zone RECORD;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_total_days INT;
  v_remaining_days INT;
  v_from_fee_paise BIGINT;
  v_to_fee_paise BIGINT;
  v_diff_paise BIGINT;
  v_raw_upgrade NUMERIC;
  v_upgrade_paise BIGINT;
  v_waived_paise BIGINT;
  v_free_paise BIGINT;
  v_dues_paise BIGINT;
  v_available_paise BIGINT;
  v_dist_m DOUBLE PRECISION;
BEGIN
  SELECT s.id, s.campus_id, s.zone_id, s.primary_stop_id, s.transport_access_suspended
    INTO v_student FROM students s WHERE s.id = p_student_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_PROFILE', 'error', 'Student profile not found.');
  END IF;
  IF v_student.transport_access_suspended THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SUSPENDED', 'error', 'Transport access is suspended. Contact the transport office.');
  END IF;

  SELECT * INTO v_sub FROM subscriptions
   WHERE student_id = p_student_id AND status = 'ACTIVE' AND end_date >= v_today
   ORDER BY end_date DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_ACTIVE_PASS', 'error', 'No active semester pass to upgrade.');
  END IF;

  SELECT id, code, latitude, longitude INTO v_camp FROM campuses WHERE id = v_student.campus_id;
  SELECT id, name, code, latitude, longitude, campus_id, zone_id, zone_code
    INTO v_stop FROM stops WHERE id = p_stop_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INVALID_STOP', 'error', 'Selected stop does not exist.');
  END IF;
  IF v_stop.campus_id IS NOT NULL AND v_student.campus_id IS NOT NULL AND v_stop.campus_id <> v_student.campus_id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'WRONG_CAMPUS', 'error', 'That stop belongs to another campus.');
  END IF;

  -- Block campus terminal stops (by id, code, or within 150 m of campus gate).
  IF v_camp.id IS NOT NULL THEN
    IF v_stop.id = v_camp.id OR v_stop.id = ('stop-' || v_camp.id)
       OR (v_camp.code IS NOT NULL AND v_stop.code IS NOT NULL AND upper(v_stop.code) = upper(v_camp.code)) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'CAMPUS_TERMINAL', 'error', 'You cannot pick the campus terminal as your home stop.');
    END IF;
    IF v_camp.latitude IS NOT NULL AND v_camp.longitude IS NOT NULL AND v_stop.latitude IS NOT NULL AND v_stop.longitude IS NOT NULL THEN
      v_dist_m := 6371000 * 2 * asin(sqrt(
        power(sin(radians((v_stop.latitude - v_camp.latitude) / 2.0)), 2) +
        cos(radians(v_camp.latitude)) * cos(radians(v_stop.latitude)) *
        power(sin(radians((v_stop.longitude - v_camp.longitude) / 2.0)), 2)
      ));
      IF v_dist_m <= 150 THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CAMPUS_TERMINAL', 'error', 'You cannot pick the campus terminal as your home stop.');
      END IF;
    END IF;
  END IF;

  -- Find an active route serving this stop on the student's campus.
  SELECT r.id, r.name INTO v_route
    FROM route_stops rs
    JOIN routes r ON r.id = rs.route_id
   WHERE rs.stop_id = v_stop.id
     AND COALESCE(r.is_active, true) = true
     AND (v_student.campus_id IS NULL OR r.campus_id = v_student.campus_id)
   ORDER BY r.id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_ROUTE', 'error', 'That stop is not served by an active bus route on your campus.');
  END IF;

  SELECT id, code, name, semester_fee INTO v_from_zone FROM transit_zones WHERE id = v_student.zone_id;
  IF v_stop.zone_id IS NOT NULL THEN
    SELECT id, code, name, semester_fee INTO v_to_zone FROM transit_zones WHERE id = v_stop.zone_id AND COALESCE(is_active, true) = true;
  ELSIF v_stop.zone_code IS NOT NULL THEN
    SELECT id, code, name, semester_fee INTO v_to_zone FROM transit_zones
     WHERE code = v_stop.zone_code AND COALESCE(is_active, true) = true
       AND (campus_id = v_student.campus_id OR campus_id IS NULL)
     ORDER BY CASE WHEN campus_id = v_student.campus_id THEN 0 ELSE 1 END LIMIT 1;
  END IF;

  IF v_from_zone.id IS NULL OR v_from_zone.semester_fee IS NULL OR v_from_zone.semester_fee <= 0
     OR v_to_zone.id IS NULL OR v_to_zone.semester_fee IS NULL OR v_to_zone.semester_fee <= 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_FEE', 'error', 'Zone fee is not set yet. Contact the transport office.');
  END IF;

  IF v_to_zone.id = v_from_zone.id THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SAME_ZONE', 'error', 'This stop is in your current zone. Save it directly at no charge.');
  END IF;

  v_from_fee_paise := round(v_from_zone.semester_fee * 100)::BIGINT;
  v_to_fee_paise := round(v_to_zone.semester_fee * 100)::BIGINT;

  IF v_to_fee_paise < v_from_fee_paise THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'DOWNGRADE_LOCKED',
      'error', format('Your pass covers %s until %s. You can switch to a lower zone after it ends.', v_from_zone.name, to_char(v_sub.end_date, 'DD Mon YYYY')),
      'endDate', v_sub.end_date
    );
  END IF;
  IF v_to_fee_paise = v_from_fee_paise THEN
    RETURN jsonb_build_object('ok', false, 'code', 'SAME_PRICE', 'error', 'Contact the transport office to switch to a different zone of the same price.');
  END IF;

  v_total_days := GREATEST(1, v_sub.end_date - v_sub.start_date);
  v_remaining_days := GREATEST(1, LEAST(v_total_days, v_sub.end_date - v_today));
  v_diff_paise := v_to_fee_paise - v_from_fee_paise;
  -- Round UP to the nearest ₹1 (100 paise), minimum ₹1.
  v_raw_upgrade := (v_diff_paise::NUMERIC * v_remaining_days::NUMERIC) / v_total_days::NUMERIC;
  v_upgrade_paise := GREATEST(100::BIGINT, (ceil(v_raw_upgrade / 100.0) * 100)::BIGINT);
  v_waived_paise := GREATEST(0::BIGINT, v_diff_paise - v_upgrade_paise);

  v_free_paise := COALESCE((SELECT balance_paise - held_paise FROM wallets WHERE student_id = p_student_id), 0);
  v_dues_paise := COALESCE(wallet_dues(p_student_id), 0);
  v_available_paise := GREATEST(0::BIGINT, v_free_paise - v_dues_paise);

  RETURN jsonb_build_object(
    'ok', true,
    'subscriptionId', v_sub.id,
    'endDate', v_sub.end_date,
    'fromZoneId', v_from_zone.id,
    'fromZoneName', v_from_zone.name,
    'fromFeePaise', v_from_fee_paise,
    'toZoneId', v_to_zone.id,
    'toZoneName', v_to_zone.name,
    'toFeePaise', v_to_fee_paise,
    'stopId', v_stop.id,
    'stopName', v_stop.name,
    'routeId', v_route.id,
    'routeName', v_route.name,
    'totalDays', v_total_days,
    'remainingDays', v_remaining_days,
    'upgradePaise', v_upgrade_paise,
    'waivedPriorPaise', v_waived_paise,
    'availablePaise', v_available_paise,
    'shortPaise', GREATEST(0::BIGINT, v_upgrade_paise - v_available_paise)
  );
END;
$$;

-- 6. Atomic prorated upgrade from wallet (idempotent, row-locked, server-priced).
CREATE OR REPLACE FUNCTION public.upgrade_zone_from_wallet(
  p_student_id TEXT,
  p_stop_id TEXT,
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_address TEXT,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  q JSONB;
  v_upgrade_paise BIGINT;
  v_waived_paise BIGINT;
  v_available_paise BIGINT;
  v_ref TEXT;
  v_student_name TEXT;
  v_to_zone_code TEXT;
  v_from_stop_id TEXT;
BEGIN
  IF COALESCE(trim(p_idempotency_key), '') = '' OR length(p_idempotency_key) > 128 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BAD_KEY', 'error', 'Missing idempotency key.');
  END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'BAD_COORDS', 'error', 'Valid home coordinates required.');
  END IF;

  -- Lock wallet & student row first so concurrent retries serialize cleanly.
  INSERT INTO wallets (student_id) VALUES (p_student_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM wallets WHERE student_id = p_student_id FOR UPDATE;
  SELECT full_name, primary_stop_id INTO v_student_name, v_from_stop_id
    FROM students WHERE id = p_student_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_PROFILE', 'error', 'Student profile not found.');
  END IF;
  PERFORM 1 FROM subscriptions WHERE student_id = p_student_id AND status = 'ACTIVE' FOR UPDATE;

  -- Idempotent replay check.
  SELECT * INTO v_existing FROM subscription_zone_upgrades WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    IF v_existing.student_id <> p_student_id THEN
      RETURN jsonb_build_object('ok', false, 'code', 'CONFLICT', 'error', 'Invalid idempotency key.');
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'chargedPaise', v_existing.charged_paise,
      'reference', v_existing.wallet_ref,
      'zoneId', v_existing.to_zone_id,
      'stopId', v_existing.to_stop_id,
      'routeId', v_existing.to_route_id
    );
  END IF;

  q := zone_upgrade_quote(p_student_id, p_stop_id);
  IF NOT COALESCE((q->>'ok')::boolean, false) THEN
    RETURN q;
  END IF;

  v_upgrade_paise := (q->>'upgradePaise')::BIGINT;
  v_waived_paise := (q->>'waivedPriorPaise')::BIGINT;
  v_available_paise := (q->>'availablePaise')::BIGINT;
  IF v_available_paise < v_upgrade_paise THEN
    RETURN jsonb_build_object(
      'ok', false,
      'code', 'INSUFFICIENT_BALANCE',
      'error', 'Not enough money in your wallet to upgrade.',
      'shortPaise', v_upgrade_paise - v_available_paise,
      'upgradePaise', v_upgrade_paise
    );
  END IF;

  SELECT code INTO v_to_zone_code FROM transit_zones WHERE id = (q->>'toZoneId');
  v_ref := 'ZUPG-' || replace(gen_random_uuid()::text, '-', '');

  PERFORM _wallet_move(
    p_student_id,
    'ZONE_UPGRADE',
    v_upgrade_paise,
    NULL,
    v_ref,
    NULL,
    format('Zone upgrade to %s (%s/%s days)', q->>'toZoneName', q->>'remainingDays', q->>'totalDays')
  );

  INSERT INTO payment_submissions (student_id, student_name, zone_code, amount, transaction_id, auto_detected, status, receipt_number, ocr_full_text)
  VALUES (p_student_id, v_student_name, v_to_zone_code, round(v_upgrade_paise / 100.0, 2), v_ref, true, 'APPROVED', v_ref, 'WALLET_ZONE_UPGRADE');

  INSERT INTO subscription_zone_upgrades (
    student_id, subscription_id, from_zone_id, to_zone_id, from_stop_id, to_stop_id, to_route_id,
    from_fee_paise, to_fee_paise, total_days, remaining_days, charged_paise, waived_prior_paise,
    wallet_ref, idempotency_key
  ) VALUES (
    p_student_id, (q->>'subscriptionId')::uuid, q->>'fromZoneId', q->>'toZoneId', v_from_stop_id, q->>'stopId', q->>'routeId',
    (q->>'fromFeePaise')::BIGINT, (q->>'toFeePaise')::BIGINT, (q->>'totalDays')::INT, (q->>'remainingDays')::INT,
    v_upgrade_paise, v_waived_paise, v_ref, p_idempotency_key
  );

  UPDATE students SET
    zone_id = q->>'toZoneId',
    primary_stop_id = q->>'stopId',
    primary_route_id = q->>'routeId',
    auto_assigned_stop_id = q->>'stopId',
    home_latitude = p_lat,
    home_longitude = p_lng,
    home_address = NULLIF(trim(COALESCE(p_address, '')), '')
  WHERE id = p_student_id;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, previous_value, new_value, reason)
  VALUES (
    (SELECT user_id FROM students WHERE id = p_student_id),
    'student',
    'ZONE_UPGRADED_FROM_WALLET',
    'Student',
    p_student_id,
    jsonb_build_object('zoneId', q->>'fromZoneId', 'stopId', v_from_stop_id),
    jsonb_build_object(
      'zoneId', q->>'toZoneId',
      'stopId', q->>'stopId',
      'routeId', q->>'routeId',
      'chargedPaise', v_upgrade_paise,
      'waivedPriorPaise', v_waived_paise,
      'remainingDays', (q->>'remainingDays')::INT,
      'totalDays', (q->>'totalDays')::INT,
      'reference', v_ref
    ),
    format('Prorated zone upgrade from %s to %s', q->>'fromZoneName', q->>'toZoneName')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'reference', v_ref,
    'chargedPaise', v_upgrade_paise,
    'waivedPriorPaise', v_waived_paise,
    'remainingDays', (q->>'remainingDays')::INT,
    'totalDays', (q->>'totalDays')::INT,
    'zoneId', q->>'toZoneId',
    'zoneName', q->>'toZoneName',
    'stopId', q->>'stopId',
    'stopName', q->>'stopName',
    'routeId', q->>'routeId',
    'routeName', q->>'routeName'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.zone_upgrade_quote(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.upgrade_zone_from_wallet(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zone_upgrade_quote(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.upgrade_zone_from_wallet(TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT) TO service_role;

COMMIT;
