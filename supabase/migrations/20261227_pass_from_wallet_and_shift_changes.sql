-- 1. Buy the semester pass with wallet money (all of it, or wallet + a Razorpay payment for the rest).
-- 2. Shift time changes that wait for tomorrow (when today's runs have already left or their chart is out).
-- Re-run safe. Apply after 20261220, 20261222 and 20261225.

BEGIN;

-- ── 1. Pass from the wallet ─────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.wallet_ledger DROP CONSTRAINT IF EXISTS wallet_ledger_kind_check;
ALTER TABLE public.wallet_ledger ADD CONSTRAINT wallet_ledger_kind_check
  CHECK (kind IN ('TOPUP', 'HOLD', 'RELEASE', 'CHARGE', 'REFUND', 'REFUND_HOLD', 'REFUND_RELEASE', 'PASS'));
ALTER TABLE public.payment_links DROP CONSTRAINT IF EXISTS payment_links_purpose_check;
ALTER TABLE public.payment_links ADD CONSTRAINT payment_links_purpose_check
  CHECK (purpose IN ('PASS', 'WALLET_TOPUP', 'RIDE_PAYMENT', 'PASS_TOPUP'));

-- Same as 20261220 plus PASS: money spent on the semester pass (−balance, needs that much free money).
CREATE OR REPLACE FUNCTION public._wallet_move(p_student_id TEXT, p_kind TEXT, p_amount BIGINT, p_reservation TEXT, p_payment TEXT, p_refund UUID, p_note TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  ELSIF p_kind = 'PASS' THEN
    IF w.balance_paise - w.held_paise < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
    UPDATE wallets SET balance_paise = balance_paise - p_amount, updated_at = now() WHERE student_id = p_student_id;
  ELSE
    RAISE EXCEPTION 'Unknown wallet move %', p_kind;
  END IF;
  INSERT INTO wallet_ledger (student_id, kind, amount_paise, balance_after, held_after, reservation_id, payment_id, refund_request_id, note)
  SELECT p_student_id, p_kind, p_amount, balance_paise, held_paise, p_reservation, p_payment, p_refund, p_note FROM wallets WHERE student_id = p_student_id;
END;
$$;

-- What the wallet can put towards the pass: free money (balance − kept aside), the money kept aside for rides
-- not taken yet (the pass covers those rides, so it comes back), and unpaid rides already taken (paid first).
CREATE OR REPLACE FUNCTION public.pass_wallet_quote(p_student_id TEXT)
RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'freePaise', COALESCE((SELECT balance_paise - held_paise FROM wallets WHERE student_id = p_student_id), 0),
    'coveredHeldPaise', COALESCE((SELECT sum(fh.amount_paise) FROM fare_holds fh JOIN bus_reservations r ON r.id::text = fh.reservation_id
                                  WHERE fh.student_id = p_student_id AND fh.status = 'HELD' AND r.status IN ('ASSIGNED', 'SEAT_SELECTED')), 0),
    'duesPaise', wallet_dues(p_student_id));
$$;

-- Buy the pass for p_amount_paise (the server works out what is due) from the wallet, in one transaction:
-- the fares kept aside for rides not yet taken given back to the wallet (the pass covers them), the wallet
-- debited, an APPROVED payment recorded (so fees show it as paid), the pass activated and the student moved to
-- the semester pass. Rides already taken stay charged. Unpaid rides already taken stay due.
CREATE OR REPLACE FUNCTION public.buy_pass_from_wallet(p_student_id TEXT, p_amount_paise BIGINT, p_source TEXT DEFAULT 'wallet')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q JSONB; v_have BIGINT; v_name TEXT; v_zone TEXT; v_plan TEXT; v_released INT := 0; v_returned BIGINT := 0; h RECORD; v_ref TEXT;
BEGIN
  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN RETURN jsonb_build_object('ok', false, 'code', 'NOTHING_DUE', 'error', 'Nothing is due for the pass.'); END IF;
  INSERT INTO wallets (student_id) VALUES (p_student_id) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM wallets WHERE student_id = p_student_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM subscriptions WHERE student_id = p_student_id AND status = 'ACTIVE' AND end_date >= CURRENT_DATE) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY', 'error', 'Your semester pass is already active.');
  END IF;
  q := pass_wallet_quote(p_student_id);
  v_have := (q->>'freePaise')::BIGINT + (q->>'coveredHeldPaise')::BIGINT - (q->>'duesPaise')::BIGINT;
  IF v_have < p_amount_paise THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE', 'error', 'Not enough money in your wallet.',
      'shortPaise', p_amount_paise - GREATEST(v_have, 0));
  END IF;

  -- Rides not taken yet are covered by the pass now: their kept fare comes back first.
  FOR h IN
    SELECT fh.* FROM fare_holds fh JOIN bus_reservations r ON r.id::text = fh.reservation_id
     WHERE fh.student_id = p_student_id AND r.status IN ('ASSIGNED', 'SEAT_SELECTED')
       AND (fh.status = 'HELD' OR (fh.status = 'UNPAID' AND NOT fh.owed))
     FOR UPDATE OF fh
  LOOP
    IF h.status = 'HELD' THEN
      PERFORM _wallet_move(p_student_id, 'RELEASE', h.amount_paise, h.reservation_id, NULL, NULL, 'Covered by the semester pass');
      v_returned := v_returned + h.amount_paise;
    END IF;
    UPDATE fare_holds SET status = 'RELEASED', settled_at = now(), settle_reason = 'PASS_BOUGHT' WHERE reservation_id = h.reservation_id;
    v_released := v_released + 1;
  END LOOP;

  v_ref := 'WALLET-' || replace(gen_random_uuid()::text, '-', '');
  PERFORM _wallet_move(p_student_id, 'PASS', p_amount_paise, NULL, v_ref, NULL, 'Semester pass');
  SELECT s.full_name, z.code INTO v_name, v_zone FROM students s LEFT JOIN transit_zones z ON z.id = s.zone_id WHERE s.id = p_student_id;
  INSERT INTO payment_submissions (student_id, student_name, zone_code, amount, transaction_id, auto_detected, status, receipt_number, ocr_full_text)
  VALUES (p_student_id, v_name, v_zone, round(p_amount_paise / 100.0, 2), v_ref, true, 'APPROVED', v_ref, 'WALLET');
  SELECT id INTO v_plan FROM subscription_plans ORDER BY created_at NULLS LAST, id LIMIT 1;
  INSERT INTO subscriptions (student_id, plan_id, start_date, end_date, status)
  VALUES (p_student_id, v_plan, CURRENT_DATE, CURRENT_DATE + 180, 'ACTIVE');
  UPDATE students SET transport_access_suspended = false, billing_mode = 'SUBSCRIPTION' WHERE id = p_student_id;

  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value)
  VALUES (NULL, 'system', 'PASS_BOUGHT_FROM_WALLET', 'Student', p_student_id,
          jsonb_build_object('amount_paise', p_amount_paise, 'reference', v_ref, 'rides_covered', v_released, 'returned_paise', v_returned, 'source', p_source));
  RETURN jsonb_build_object('ok', true, 'reference', v_ref, 'ridesCovered', v_released, 'returnedPaise', v_returned);
END;
$$;
REVOKE ALL ON FUNCTION public.pass_wallet_quote(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pass_wallet_quote(TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.buy_pass_from_wallet(TEXT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.buy_pass_from_wallet(TEXT, BIGINT, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public._wallet_move(TEXT, TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._wallet_move(TEXT, TEXT, BIGINT, TEXT, TEXT, UUID, TEXT) TO service_role;

-- ── 2. Shift changes from tomorrow ─────────────────────────────────────────────────────────────────────
-- pending_change: { start_time, end_time, booking_cutoff_minutes, by, at, previous } applied on pending_from.
ALTER TABLE public.shifts ADD COLUMN IF NOT EXISTS pending_change JSONB;
ALTER TABLE public.shifts ADD COLUMN IF NOT EXISTS pending_from DATE;

COMMIT;
