-- A pass bought from the wallet no longer switches the student off pay per trip: billing_mode stays
-- PER_TRIP, so while the pass is valid rides are free (student_pays_per_trip is false) and when it ends the
-- student is back on pay per trip with their wallet, without choosing again.
-- Re-run safe. Apply after 20261227 (run the current 20261227 file first: it is re-run safe; an older copy of it
-- had no pass_wallet_quote, which this file also creates so it never fails on that).
BEGIN;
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
-- debited, an APPROVED payment recorded (so fees show it as paid) and the pass activated. Rides already taken stay charged. Unpaid rides already taken stay due.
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
  -- billing_mode stays PER_TRIP: when the pass ends the student is back on pay per trip (student_pays_per_trip).
  UPDATE students SET transport_access_suspended = false WHERE id = p_student_id;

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

-- Students who already bought the pass from the wallet were set to SUBSCRIPTION: put them back on PER_TRIP.
UPDATE public.students s SET billing_mode = 'PER_TRIP'
 WHERE s.billing_mode = 'SUBSCRIPTION'
   AND EXISTS (SELECT 1 FROM public.audit_logs a WHERE a.action = 'PASS_BOUGHT_FROM_WALLET' AND a.entity = 'Student' AND a.entity_id = s.id);
COMMIT;
