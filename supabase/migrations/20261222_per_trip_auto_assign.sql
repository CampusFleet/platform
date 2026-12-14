-- Per-trip riders are auto-assigned like everyone else (fares plan F5), plus the payment backup. Needs 20261220.
-- Re-run safe. Apply in the Supabase SQL Editor after 20261220_fares_wallet.sql and 20261221_auto_runs.sql.
--
-- 1. The timetable (AI_AUTO) and shift preferences (SHIFT_PREF) now assign per-trip students too. _fare_open
--    (20261220) keeps the fare aside when the wallet balance covers it (HELD); otherwise the ride is
--    "payment pending" (fare_holds UNPAID, not owed): the student sees the shift and time only and pays
--    from the portal. credit_wallet → _settle_dues turns a pending ride into HELD once money arrives.
-- 2. A pending ride still unpaid at the booking cutoff is released (CANCELLED, cancel_reason
--    UNPAID_AT_CUTOFF): no charge, the seat is freed, the student is told. Runs every 5 minutes.
-- 3. payment_links: every Razorpay link the app creates, so the portal can ask Razorpay about a student's
--    own unfinished links when they open the app (no webhook).
-- 4. Every 10 minutes pg_cron calls /api/cron/reconcile-payments through pg_net (Vercel Hobby crons run only
--    once a day). Uses the Vault secrets campusfleet_url and cron_secret from 20261201_mdvr_poll.sql.

BEGIN;

-- 1. Automatic assignments are no longer dropped for per-trip students. A PAID_RIDE without a fare is still refused.
CREATE OR REPLACE FUNCTION public.trg_fare_check()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_route TEXT; v_fare BIGINT;
BEGIN
  IF NEW.status = 'CANCELLED' OR NEW.assigned_by IS DISTINCT FROM 'PAID_RIDE' THEN RETURN NEW; END IF;
  IF NOT student_pays_per_trip(NEW.student_id) THEN RETURN NEW; END IF;
  SELECT t.route_id::text INTO v_route FROM trips t WHERE t.id = NEW.trip_id;
  SELECT f.fare_paise INTO v_fare FROM ride_fare(NEW.student_id, v_route) f;
  IF v_fare IS NULL THEN RAISE EXCEPTION 'FARE_NOT_SET'; END IF;
  RETURN NEW;
END;
$$;

-- Rupees for messages: 4500 → '45', 4550 → '45.50'.
CREATE OR REPLACE FUNCTION public._rupees(p_paise BIGINT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_paise % 100 = 0 THEN (p_paise / 100)::text ELSE to_char(p_paise / 100.0, 'FM999999990.00') END;
$$;

-- Tell the student when a ride is waiting for payment.
CREATE OR REPLACE FUNCTION public.trg_fare_pending_notify()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_user TEXT; v_shift TEXT;
BEGIN
  IF NEW.status <> 'UNPAID' OR NEW.owed OR NEW.cutoff_at IS NULL OR NEW.cutoff_at <= now() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'UNPAID' AND NOT OLD.owed THEN RETURN NEW; END IF;
  SELECT s.user_id INTO v_user FROM students s WHERE s.id = NEW.student_id;
  IF v_user IS NULL THEN RETURN NEW; END IF;
  SELECT sh.name INTO v_shift FROM bus_reservations r JOIN shifts sh ON sh.id = r.shift_id WHERE r.id::text = NEW.reservation_id;
  INSERT INTO notifications (user_id, title, message, type, is_read, url)
  VALUES (v_user, 'Pay for your ride',
          'Pay ₹' || _rupees(NEW.amount_paise) || ' before ' || to_char(NEW.cutoff_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM')
            || ' to get your bus details' || COALESCE(' for ' || v_shift, '') || '. Unpaid rides are released at that time.',
          'RIDE_PAYMENT', false, '/portal');
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- a notification must never block an assignment
END;
$$;
DROP TRIGGER IF EXISTS fare_pending_notify ON public.fare_holds;
CREATE TRIGGER fare_pending_notify AFTER INSERT OR UPDATE OF status, owed ON public.fare_holds
  FOR EACH ROW EXECUTE FUNCTION public.trg_fare_pending_notify();

-- 2. Release pending rides at the cutoff. trg_fare_settle (20261220) marks the hold RELEASED without a charge.
CREATE OR REPLACE FUNCTION public.release_unpaid_rides(p_now TIMESTAMPTZ DEFAULT now())
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h RECORD; v_n INT := 0; v_user TEXT; v_shift TEXT;
BEGIN
  FOR h IN
    SELECT fh.reservation_id, fh.student_id, fh.cutoff_at
      FROM fare_holds fh JOIN bus_reservations r ON r.id::text = fh.reservation_id
     WHERE fh.status = 'UNPAID' AND NOT fh.owed AND fh.cutoff_at IS NOT NULL AND fh.cutoff_at <= p_now
       AND r.status NOT IN ('CANCELLED', 'SWITCHED', 'BOARDED', 'ALIGHTED', 'COMPLETED', 'ABSENT', 'NO_SHOW')
     ORDER BY fh.cutoff_at
     LIMIT 500
  LOOP
    UPDATE bus_reservations SET status = 'CANCELLED', cancelled_at = p_now, cancel_reason = 'UNPAID_AT_CUTOFF'
     WHERE id::text = h.reservation_id;
    v_n := v_n + 1;
    BEGIN
      SELECT s.user_id INTO v_user FROM students s WHERE s.id = h.student_id;
      SELECT sh.name INTO v_shift FROM bus_reservations r JOIN shifts sh ON sh.id = r.shift_id WHERE r.id::text = h.reservation_id;
      IF v_user IS NOT NULL THEN
        INSERT INTO notifications (user_id, title, message, type, is_read, url)
        VALUES (v_user, 'Your ride was released',
                'Your ride' || COALESCE(' (' || v_shift || ')', '') || ' was released because it was not paid by '
                  || to_char(h.cutoff_at AT TIME ZONE 'Asia/Kolkata', 'HH12:MI AM') || '. Nothing was charged.',
                'SEAT_RELEASED', false, '/portal');
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  RETURN v_n;
END;
$$;

-- 3. Payment links the app created (one row per Razorpay link).
CREATE TABLE IF NOT EXISTS public.payment_links (
  link_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('PASS', 'WALLET_TOPUP', 'RIDE_PAYMENT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  reservation_id TEXT,
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED', 'DONE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS payment_links_open_idx ON public.payment_links (student_id, created_at DESC) WHERE status = 'CREATED';
ALTER TABLE public.payment_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_links FROM anon, authenticated;

-- 4. Payment backup every 10 minutes (same pattern as trigger_mdvr_poll).
CREATE EXTENSION IF NOT EXISTS pg_net;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE OR REPLACE FUNCTION public.trigger_reconcile_payments()
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault AS $$
DECLARE v_url TEXT; v_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'campusfleet_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE NOTICE 'payment reconcile skipped: vault secrets campusfleet_url / cron_secret are not set';
    RETURN NULL;
  END IF;
  RETURN net.http_get(
    url := rtrim(v_url, '/') || '/api/cron/reconcile-payments',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  );
END;
$$;

REVOKE ALL ON FUNCTION public.release_unpaid_rides(TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_unpaid_rides(TIMESTAMPTZ) TO service_role;
REVOKE ALL ON FUNCTION public.trigger_reconcile_payments() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.trg_fare_pending_notify() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule('release-unpaid-rides') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'release-unpaid-rides');
SELECT cron.schedule('release-unpaid-rides', '*/5 * * * *', $cron$SELECT public.release_unpaid_rides()$cron$);
SELECT cron.unschedule('reconcile-payments') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'reconcile-payments');
SELECT cron.schedule('reconcile-payments', '*/10 * * * *', $cron$SELECT public.trigger_reconcile_payments()$cron$);

COMMIT;
