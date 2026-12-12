-- Per-trip fares and the prepaid wallet (fares plan, tasks 1, 3, 5, 6, 7). Re-run safe.
-- Apply in the Supabase SQL Editor. Money is in paise (whole numbers).
--
-- Fare of a ride = max(min_fare, ceil((base + km × per_km) / round_to) × round_to), where km is the road
-- distance from the student's own stop to campus along the ride's route (route_stops.distance_to_campus_m,
-- filled by the app when a route is saved). Students on PER_TRIP (and without an active semester pass)
-- pay per ride: the fare is held when a booking is created, charged when they board (any method), when
-- marked absent / no-show, or when they cancel after the booking cutoff; released when cancelled in time or
-- by the office. Every balance change is a wallet_ledger row.
-- A ride recorded without enough money (crew, camera or self-service boarding) is kept and its fare is an
-- unpaid due (fare_holds.status UNPAID, owed); the next top-up pays dues first.

-- 1. Fare settings per campus. No row = semester pass only (as before).
CREATE TABLE IF NOT EXISTS public.fare_settings (
  campus_id TEXT PRIMARY KEY REFERENCES public.campuses(id) ON DELETE CASCADE,
  subscription_enabled BOOLEAN NOT NULL DEFAULT true,
  per_trip_enabled BOOLEAN NOT NULL DEFAULT false,
  base_fare_paise INTEGER NOT NULL DEFAULT 0 CHECK (base_fare_paise >= 0),
  per_km_paise INTEGER NOT NULL DEFAULT 0 CHECK (per_km_paise >= 0),
  min_fare_paise INTEGER NOT NULL DEFAULT 0 CHECK (min_fare_paise >= 0),
  round_to_paise INTEGER NOT NULL DEFAULT 500 CHECK (round_to_paise > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT,
  CHECK (subscription_enabled OR per_trip_enabled)
);
ALTER TABLE public.fare_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.route_stops ADD COLUMN IF NOT EXISTS distance_to_campus_m INTEGER CHECK (distance_to_campus_m >= 0);

ALTER TABLE public.students
  ADD COLUMN IF NOT EXISTS billing_mode TEXT CHECK (billing_mode IN ('SUBSCRIPTION', 'PER_TRIP')),
  ADD COLUMN IF NOT EXISTS auto_book_rides BOOLEAN NOT NULL DEFAULT false;

-- Bookings a student makes and pays for are assigned_by = 'PAID_RIDE'. Rebuild the assigned_by check (if there
-- is one) with that value added, keeping every value already in the table.
DO $$
DECLARE v_vals TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bus_reservations_assigned_by_check' AND conrelid = 'public.bus_reservations'::regclass) THEN
    SELECT string_agg(quote_literal(v), ', ') INTO v_vals FROM (
      SELECT DISTINCT assigned_by AS v FROM public.bus_reservations WHERE assigned_by IS NOT NULL
      UNION SELECT unnest(ARRAY['AI_AUTO', 'MANAGER_OVERRIDE', 'SWITCH_APPROVED', 'MANUAL', 'SHIFT_PREF', 'PAID_RIDE'])
    ) x;
    ALTER TABLE public.bus_reservations DROP CONSTRAINT bus_reservations_assigned_by_check;
    EXECUTE format('ALTER TABLE public.bus_reservations ADD CONSTRAINT bus_reservations_assigned_by_check CHECK (assigned_by IN (%s))', v_vals);
  END IF;
END $$;

-- 2. Wallet, ledger, top-ups, holds, refund requests.
CREATE TABLE IF NOT EXISTS public.wallets (
  student_id TEXT PRIMARY KEY REFERENCES public.students(id) ON DELETE CASCADE,
  balance_paise BIGINT NOT NULL DEFAULT 0 CHECK (balance_paise >= 0),
  held_paise BIGINT NOT NULL DEFAULT 0 CHECK (held_paise >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (held_paise <= balance_paise)
);
CREATE TABLE IF NOT EXISTS public.wallet_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('TOPUP', 'HOLD', 'RELEASE', 'CHARGE', 'REFUND', 'REFUND_HOLD', 'REFUND_RELEASE')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise >= 0),
  balance_after BIGINT NOT NULL,
  held_after BIGINT NOT NULL,
  reservation_id TEXT,
  payment_id TEXT,
  refund_request_id UUID,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_ledger_student_idx ON public.wallet_ledger (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_ledger_created_idx ON public.wallet_ledger (created_at);
CREATE TABLE IF NOT EXISTS public.wallet_topups (
  payment_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  refunded_paise BIGINT NOT NULL DEFAULT 0 CHECK (refunded_paise >= 0),
  purpose TEXT NOT NULL DEFAULT 'TOPUP' CHECK (purpose IN ('TOPUP', 'TRIP')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (refunded_paise <= amount_paise)
);
CREATE TABLE IF NOT EXISTS public.fare_holds (
  reservation_id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  distance_m INTEGER,
  status TEXT NOT NULL DEFAULT 'HELD' CHECK (status IN ('HELD', 'CHARGED', 'RELEASED', 'UNPAID')),
  owed BOOLEAN NOT NULL DEFAULT false, -- UNPAID and the ride happened (or was a no-show / late cancel)
  cutoff_at TIMESTAMPTZ,
  settle_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  settled_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS fare_holds_student_idx ON public.fare_holds (student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS fare_holds_unpaid_idx ON public.fare_holds (student_id, created_at) WHERE status = 'UNPAID';
CREATE TABLE IF NOT EXISTS public.wallet_refund_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'REJECTED', 'FAILED')),
  reason TEXT,
  decided_by TEXT,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  razorpay_refunds JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wallet_refund_pending_idx ON public.wallet_refund_requests (status) WHERE status = 'PENDING';
ALTER TABLE public.wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_topups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fare_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_refund_requests ENABLE ROW LEVEL SECURITY;


-- 3. Helpers.
-- Pure fare formula (paise). NULL when the distance is not known. Same as src/lib/fares/fare.ts computeFare.
CREATE OR REPLACE FUNCTION public.fare_for(p_meters INTEGER, p_base INTEGER, p_per_km INTEGER, p_min INTEGER, p_round INTEGER)
RETURNS BIGINT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p_meters IS NULL THEN NULL ELSE
    GREATEST(p_min::BIGINT, (ceil((p_base + (p_meters::NUMERIC / 1000) * p_per_km) / GREATEST(p_round, 1)) * GREATEST(p_round, 1))::BIGINT)
  END;
$$;

-- Does this student pay per ride? PER_TRIP chosen, per-trip on for their campus, and no valid semester pass
-- (same pass rule as student-access.ts isSubscriptionRowActive and boarding_chart_tick).
CREATE OR REPLACE FUNCTION public.student_pays_per_trip(p_student_id TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Cheap test first: this runs on every bus_reservations insert.
  IF NOT EXISTS (SELECT 1 FROM students s JOIN fare_settings fs ON fs.campus_id = s.campus_id AND fs.per_trip_enabled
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

-- Fare (paise) and distance for a student riding a route (their primary route when NULL):
-- their own stop's road distance to campus on that route.
CREATE OR REPLACE FUNCTION public.ride_fare(p_student_id TEXT, p_route_id TEXT)
RETURNS TABLE (fare_paise BIGINT, distance_m INTEGER) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.fare_for(rs.distance_to_campus_m, fs.base_fare_paise, fs.per_km_paise, fs.min_fare_paise, fs.round_to_paise),
         rs.distance_to_campus_m
    FROM students s
    JOIN fare_settings fs ON fs.campus_id = s.campus_id
    LEFT JOIN route_stops rs ON rs.route_id::text = COALESCE(p_route_id, s.primary_route_id::text)
                            AND rs.stop_id::text = COALESCE(s.auto_assigned_stop_id, s.primary_stop_id)::text
   WHERE s.id = p_student_id
   LIMIT 1;
$$;

-- Fares of rides already taken (or no-shows) that were not paid yet.
CREATE OR REPLACE FUNCTION public.wallet_dues(p_student_id TEXT)
RETURNS BIGINT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(sum(amount_paise), 0)::BIGINT FROM fare_holds WHERE student_id = p_student_id AND status = 'UNPAID' AND owed;
$$;

-- Moves money and writes the ledger row. kind: HOLD (+held), RELEASE (−held), CHARGE (−held −balance),
-- TOPUP (+balance), REFUND_HOLD (+held), REFUND_RELEASE (−held), REFUND (−held −balance).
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
  ELSE
    RAISE EXCEPTION 'Unknown wallet move %', p_kind;
  END IF;
  INSERT INTO wallet_ledger (student_id, kind, amount_paise, balance_after, held_after, reservation_id, payment_id, refund_request_id, note)
  SELECT p_student_id, p_kind, p_amount, balance_paise, held_paise, p_reservation, p_payment, p_refund, p_note FROM wallets WHERE student_id = p_student_id;
END;
$$;

-- Opens the fare for a booking of a per-trip student: holds it (and charges at once when the row is already
-- boarded). Without enough free money: a ride the student booked (PAID_RIDE) raises INSUFFICIENT_BALANCE;
-- any other row (crew / camera / self-service boarding, early run) is kept and the fare becomes UNPAID.
CREATE OR REPLACE FUNCTION public._fare_open(p_res public.bus_reservations)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_route TEXT; v_fare BIGINT; v_dist INTEGER; v_cutoff TIMESTAMPTZ; v_free BIGINT; v_taken BOOLEAN;
BEGIN
  SELECT t.route_id::text INTO v_route FROM trips t WHERE t.id = p_res.trip_id;
  SELECT ((p_res.reservation_date + sh.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
    INTO v_cutoff FROM shifts sh WHERE sh.id = p_res.shift_id;
  SELECT f.fare_paise, f.distance_m INTO v_fare, v_dist FROM ride_fare(p_res.student_id, v_route) f;
  IF v_fare IS NULL OR v_fare <= 0 THEN RETURN; END IF;
  v_taken := p_res.status IN ('BOARDED', 'ALIGHTED', 'COMPLETED');
  INSERT INTO wallets (student_id) VALUES (p_res.student_id) ON CONFLICT DO NOTHING;
  SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_res.student_id FOR UPDATE;
  v_free := v_free - wallet_dues(p_res.student_id);
  IF v_free >= v_fare THEN
    PERFORM _wallet_move(p_res.student_id, 'HOLD', v_fare, p_res.id::text, NULL, NULL, 'Ride booked');
    INSERT INTO fare_holds (reservation_id, student_id, amount_paise, distance_m, cutoff_at, status, owed)
    VALUES (p_res.id::text, p_res.student_id, v_fare, v_dist, v_cutoff, 'HELD', false)
    ON CONFLICT (reservation_id) DO UPDATE
      SET status = 'HELD', owed = false, amount_paise = EXCLUDED.amount_paise, distance_m = EXCLUDED.distance_m,
          cutoff_at = EXCLUDED.cutoff_at, settled_at = NULL, settle_reason = NULL;
    IF v_taken THEN
      PERFORM _wallet_move(p_res.student_id, 'CHARGE', v_fare, p_res.id::text, NULL, NULL, 'Ride');
      UPDATE fare_holds SET status = 'CHARGED', settled_at = now(), settle_reason = p_res.status WHERE reservation_id = p_res.id::text;
    END IF;
  ELSIF p_res.assigned_by = 'PAID_RIDE' THEN
    RAISE EXCEPTION 'INSUFFICIENT_BALANCE';
  ELSE
    INSERT INTO fare_holds (reservation_id, student_id, amount_paise, distance_m, cutoff_at, status, owed, settle_reason)
    VALUES (p_res.id::text, p_res.student_id, v_fare, v_dist, v_cutoff, 'UNPAID', v_taken, CASE WHEN v_taken THEN p_res.status END)
    ON CONFLICT (reservation_id) DO UPDATE
      SET status = 'UNPAID', owed = EXCLUDED.owed, amount_paise = EXCLUDED.amount_paise, distance_m = EXCLUDED.distance_m,
          cutoff_at = EXCLUDED.cutoff_at, settled_at = NULL, settle_reason = EXCLUDED.settle_reason;
  END IF;
END;
$$;

-- Pays unpaid fares from the free balance, oldest first: dues are charged, unpaid future rides are held.
CREATE OR REPLACE FUNCTION public._settle_dues(p_student_id TEXT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h RECORD; v_free BIGINT; v_n INT := 0;
BEGIN
  FOR h IN SELECT * FROM fare_holds WHERE student_id = p_student_id AND status = 'UNPAID' ORDER BY owed DESC, created_at FOR UPDATE LOOP
    SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_student_id FOR UPDATE;
    EXIT WHEN COALESCE(v_free, 0) < h.amount_paise;
    PERFORM _wallet_move(p_student_id, 'HOLD', h.amount_paise, h.reservation_id, NULL, NULL, CASE WHEN h.owed THEN 'Unpaid ride' ELSE 'Ride booked' END);
    IF h.owed THEN
      PERFORM _wallet_move(p_student_id, 'CHARGE', h.amount_paise, h.reservation_id, NULL, NULL, 'Unpaid ride');
      UPDATE fare_holds SET status = 'CHARGED', owed = false, settled_at = now() WHERE reservation_id = h.reservation_id;
    ELSE
      UPDATE fare_holds SET status = 'HELD' WHERE reservation_id = h.reservation_id;
    END IF;
    v_n := v_n + 1;
  END LOOP;
  RETURN v_n;
END;
$$;

-- 4. Top-up credit: once per Razorpay payment (a repeated webhook / verify does nothing). Pays dues first.
CREATE OR REPLACE FUNCTION public.credit_wallet(p_student_id TEXT, p_payment_id TEXT, p_amount_paise BIGINT, p_purpose TEXT DEFAULT 'TOPUP')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_new INT; v_paid INT;
BEGIN
  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'Bad amount.'); END IF;
  IF COALESCE(trim(p_payment_id), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Missing payment id.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM students WHERE id = p_student_id) THEN RETURN jsonb_build_object('ok', false, 'error', 'Student not found.'); END IF;
  INSERT INTO wallet_topups (payment_id, student_id, amount_paise, purpose)
  VALUES (p_payment_id, p_student_id, p_amount_paise, CASE WHEN p_purpose = 'TRIP' THEN 'TRIP' ELSE 'TOPUP' END)
  ON CONFLICT (payment_id) DO NOTHING;
  GET DIAGNOSTICS v_new = ROW_COUNT;
  IF v_new = 0 THEN RETURN jsonb_build_object('ok', true, 'duplicate', true); END IF;
  PERFORM _wallet_move(p_student_id, 'TOPUP', p_amount_paise, NULL, p_payment_id, NULL, CASE WHEN p_purpose = 'TRIP' THEN 'Paid for a ride' ELSE 'Top-up' END);
  v_paid := _settle_dues(p_student_id);
  RETURN jsonb_build_object('ok', true, 'duplicate', false, 'duesPaid', v_paid);
END;
$$;

-- 5. Booking and settlement triggers on bus_reservations (they cover every boarding path).
-- BEFORE INSERT: planned automatic bookings (timetable chart, shift preference, portal auto-assign) are not made
-- for per-trip riders, who book their own rides. A PAID_RIDE without a known fare is refused.
-- (Side effects live in the AFTER trigger: ON CONFLICT DO NOTHING still runs BEFORE triggers.)
CREATE OR REPLACE FUNCTION public.trg_fare_check()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_route TEXT; v_fare BIGINT;
BEGIN
  IF NEW.status = 'CANCELLED' OR NOT student_pays_per_trip(NEW.student_id) THEN RETURN NEW; END IF;
  IF NEW.assigned_by IN ('AI_AUTO', 'SHIFT_PREF') AND NEW.status IN ('ASSIGNED', 'SEAT_SELECTED') THEN RETURN NULL; END IF;
  IF NEW.assigned_by = 'PAID_RIDE' THEN
    SELECT t.route_id::text INTO v_route FROM trips t WHERE t.id = NEW.trip_id;
    SELECT f.fare_paise INTO v_fare FROM ride_fare(NEW.student_id, v_route) f;
    IF v_fare IS NULL THEN RAISE EXCEPTION 'FARE_NOT_SET'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fare_hold()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IN ('CANCELLED', 'SWITCHED') OR NOT student_pays_per_trip(NEW.student_id) THEN RETURN NEW; END IF;
  PERFORM _fare_open(NEW);
  RETURN NEW;
END;
$$;

-- AFTER UPDATE OF status: charge on boarding, absence or a late cancel by the student; release on a cancel in
-- time or by the office; open the fare again when a cancelled booking comes back (re-booked, re-homed).
CREATE OR REPLACE FUNCTION public.trg_fare_settle()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h RECORD; v_found BOOLEAN; v_charge BOOLEAN; v_release BOOLEAN;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  SELECT * INTO h FROM fare_holds WHERE reservation_id = NEW.id::text FOR UPDATE;
  v_found := FOUND;
  IF OLD.status IN ('CANCELLED', 'SWITCHED') AND NEW.status NOT IN ('CANCELLED', 'SWITCHED') THEN
    -- Already paid (a late cancel was charged) → the ride is covered.
    IF (NOT v_found OR h.status = 'RELEASED') AND student_pays_per_trip(NEW.student_id) THEN PERFORM _fare_open(NEW); END IF;
    RETURN NEW;
  END IF;
  IF NOT v_found OR h.status IN ('CHARGED', 'RELEASED') THEN RETURN NEW; END IF;
  v_charge := NEW.status IN ('BOARDED', 'ALIGHTED', 'COMPLETED', 'ABSENT', 'NO_SHOW')
           OR (NEW.status = 'CANCELLED' AND COALESCE(NEW.cancel_reason, '') = 'STUDENT_CANCELLED' AND h.cutoff_at IS NOT NULL AND now() >= h.cutoff_at);
  v_release := NOT v_charge AND NEW.status IN ('CANCELLED', 'SWITCHED');
  IF h.status = 'HELD' THEN
    IF v_charge THEN
      PERFORM _wallet_move(h.student_id, 'CHARGE', h.amount_paise, h.reservation_id, NULL, NULL,
        CASE WHEN NEW.status IN ('ABSENT', 'NO_SHOW') THEN 'No-show' WHEN NEW.status = 'CANCELLED' THEN 'Cancelled after the cutoff' ELSE 'Ride' END);
      UPDATE fare_holds SET status = 'CHARGED', settled_at = now(), settle_reason = NEW.status WHERE reservation_id = h.reservation_id;
    ELSIF v_release THEN
      PERFORM _wallet_move(h.student_id, 'RELEASE', h.amount_paise, h.reservation_id, NULL, NULL, 'Ride cancelled in time');
      UPDATE fare_holds SET status = 'RELEASED', settled_at = now(), settle_reason = NEW.status WHERE reservation_id = h.reservation_id;
    END IF;
  ELSE -- UNPAID
    IF v_charge THEN
      UPDATE fare_holds SET owed = true, settle_reason = NEW.status WHERE reservation_id = h.reservation_id;
    ELSIF v_release AND NOT h.owed THEN
      UPDATE fare_holds SET status = 'RELEASED', settled_at = now(), settle_reason = NEW.status WHERE reservation_id = h.reservation_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_fare_release_on_delete()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h RECORD;
BEGIN
  SELECT * INTO h FROM fare_holds WHERE reservation_id = OLD.id::text AND (status = 'HELD' OR (status = 'UNPAID' AND NOT owed)) FOR UPDATE;
  IF FOUND THEN
    IF h.status = 'HELD' THEN
      PERFORM _wallet_move(h.student_id, 'RELEASE', h.amount_paise, h.reservation_id, NULL, NULL, 'Booking removed');
    END IF;
    UPDATE fare_holds SET status = 'RELEASED', settled_at = now(), settle_reason = 'DELETED' WHERE reservation_id = h.reservation_id;
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS fare_check ON public.bus_reservations;
DROP TRIGGER IF EXISTS fare_hold ON public.bus_reservations;
DROP TRIGGER IF EXISTS fare_settle ON public.bus_reservations;
DROP TRIGGER IF EXISTS fare_release_on_delete ON public.bus_reservations;
CREATE TRIGGER fare_check BEFORE INSERT ON public.bus_reservations FOR EACH ROW EXECUTE FUNCTION public.trg_fare_check();
CREATE TRIGGER fare_hold AFTER INSERT ON public.bus_reservations FOR EACH ROW EXECUTE FUNCTION public.trg_fare_hold();
CREATE TRIGGER fare_settle AFTER UPDATE OF status ON public.bus_reservations FOR EACH ROW EXECUTE FUNCTION public.trg_fare_settle();
CREATE TRIGGER fare_release_on_delete AFTER DELETE ON public.bus_reservations FOR EACH ROW EXECUTE FUNCTION public.trg_fare_release_on_delete();

-- 6. A student books one paid ride: a run (trip) of a shift that stops at their stop, before its booking cutoff.
-- The boarding stop is their stop (to campus) or the campus stop (going home), like the timetable chart.
DROP FUNCTION IF EXISTS public.book_paid_ride(TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.book_paid_ride(p_student_id TEXT, p_trip_id TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t RECORD; s RECORD; v_id TEXT; v_fare BIGINT; v_free BIGINT; v_dues BIGINT; v_board TEXT; v_taken INT;
BEGIN
  IF NOT student_pays_per_trip(p_student_id) THEN RETURN jsonb_build_object('ok', false, 'code', 'NOT_PER_TRIP', 'error', 'You are not on pay per trip.'); END IF;
  SELECT id, COALESCE(auto_assigned_stop_id, primary_stop_id)::text AS stop_id, COALESCE(transport_access_suspended, false) AS suspended
    INTO s FROM students WHERE id = p_student_id;
  IF s.suspended THEN RETURN jsonb_build_object('ok', false, 'code', 'SUSPENDED', 'error', 'Your transport access is suspended. Contact the transport office.'); END IF;
  IF s.stop_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_STOP', 'error', 'Set your stop first.'); END IF;
  SELECT tr.id, tr.bus_id, tr.shift_id, tr.trip_date, tr.route_id::text AS route_id, tr.status::text AS status, COALESCE(tr.manifest_locked, false) AS locked,
         sh.start_time, sh.booking_cutoff_minutes, sh.direction, b.capacity
    INTO t FROM trips tr LEFT JOIN shifts sh ON sh.id = tr.shift_id LEFT JOIN buses b ON b.id = tr.bus_id
   WHERE tr.id::text = p_trip_id;
  IF NOT FOUND OR t.status IN ('CANCELLED', 'COMPLETED') OR t.bus_id IS NULL OR t.locked THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_RIDE', 'error', 'This ride is not available.');
  END IF;
  IF t.start_time IS NULL OR now() >= ((t.trip_date + t.start_time) AT TIME ZONE 'Asia/Kolkata') - make_interval(mins => COALESCE(t.booking_cutoff_minutes, 30)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CUTOFF', 'error', 'Booking for this ride has closed.');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM route_stops rs WHERE rs.route_id::text = t.route_id AND rs.stop_id::text = s.stop_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NO_RIDE', 'error', 'This bus does not stop at your stop.');
  END IF;
  IF EXISTS (SELECT 1 FROM bus_reservations WHERE student_id = p_student_id AND shift_id = t.shift_id AND reservation_date = t.trip_date AND status NOT IN ('CANCELLED', 'SWITCHED')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY', 'error', 'You already have a ride in this shift.');
  END IF;
  IF t.capacity IS NOT NULL THEN
    SELECT count(*) INTO v_taken FROM bus_reservations WHERE trip_id = t.id AND status NOT IN ('CANCELLED', 'SWITCHED', 'ABSENT');
    IF v_taken >= t.capacity THEN RETURN jsonb_build_object('ok', false, 'code', 'FULL', 'error', 'This bus is full.'); END IF;
  END IF;
  SELECT f.fare_paise INTO v_fare FROM ride_fare(p_student_id, t.route_id) f;
  IF v_fare IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'FARE_NOT_SET', 'error', 'The fare for your stop is not set yet. Contact the transport office.'); END IF;
  SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_student_id;
  v_dues := wallet_dues(p_student_id);
  IF COALESCE(v_free, 0) - v_dues < v_fare THEN
    RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE', 'error', 'Not enough money in your wallet.',
      'farePaise', v_fare, 'duesPaise', v_dues, 'shortPaise', v_fare + v_dues - GREATEST(COALESCE(v_free, 0), 0));
  END IF;
  IF t.direction = 'CAMPUS_TO_HOME' THEN
    SELECT st.id::text INTO v_board FROM stops st WHERE st.name ILIKE '%campus%' ORDER BY st.id LIMIT 1;
  END IF;
  v_board := COALESCE(v_board, s.stop_id);
  BEGIN
    INSERT INTO bus_reservations (student_id, trip_id, bus_id, boarding_stop_id, shift_id, reservation_date, assigned_by, status)
    VALUES (p_student_id, t.id, t.bus_id, v_board, t.shift_id, t.trip_date, 'PAID_RIDE', 'ASSIGNED')
    ON CONFLICT (student_id, shift_id, reservation_date) DO UPDATE
      SET status = 'ASSIGNED', trip_id = EXCLUDED.trip_id, bus_id = EXCLUDED.bus_id, boarding_stop_id = EXCLUDED.boarding_stop_id,
          assigned_by = 'PAID_RIDE', cancelled_at = NULL, cancel_reason = NULL, chosen_seat = NULL
      WHERE bus_reservations.status IN ('CANCELLED', 'SWITCHED')
    RETURNING id::text INTO v_id;
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'INSUFFICIENT_BALANCE' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE', 'error', 'Not enough money in your wallet.', 'farePaise', v_fare);
    END IF;
    IF SQLERRM = 'FARE_NOT_SET' THEN
      RETURN jsonb_build_object('ok', false, 'code', 'FARE_NOT_SET', 'error', 'The fare for your stop is not set yet. Contact the transport office.');
    END IF;
    RAISE;
  END;
  IF v_id IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'ALREADY', 'error', 'You already have a ride in this shift.'); END IF;
  RETURN jsonb_build_object('ok', true, 'reservationId', v_id, 'farePaise', v_fare);
END;
$$;

-- 7. Refunds. Request: the amount is held so it cannot be spent meanwhile. Decide: reject releases it;
-- approve is completed by the app after Razorpay accepts the refunds (complete_wallet_refund).
CREATE OR REPLACE FUNCTION public.request_wallet_refund(p_student_id TEXT, p_amount_paise BIGINT, p_reason TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID; v_refundable BIGINT; v_free BIGINT;
BEGIN
  IF p_amount_paise IS NULL OR p_amount_paise <= 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'Enter an amount.'); END IF;
  INSERT INTO wallets (student_id) VALUES (p_student_id) ON CONFLICT DO NOTHING;
  SELECT balance_paise - held_paise INTO v_free FROM wallets WHERE student_id = p_student_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM wallet_refund_requests WHERE student_id = p_student_id AND status = 'PENDING') THEN
    RETURN jsonb_build_object('ok', false, 'error', 'You already have a refund request waiting.');
  END IF;
  SELECT COALESCE(sum(amount_paise - refunded_paise), 0) INTO v_refundable FROM wallet_topups WHERE student_id = p_student_id;
  IF p_amount_paise > v_refundable THEN RETURN jsonb_build_object('ok', false, 'error', 'That is more than you paid in.'); END IF;
  IF COALESCE(v_free, 0) - wallet_dues(p_student_id) < p_amount_paise THEN
    RETURN jsonb_build_object('ok', false, 'error', 'That is more than your free balance (money for booked rides and unpaid rides is kept).');
  END IF;
  INSERT INTO wallet_refund_requests (student_id, amount_paise, reason) VALUES (p_student_id, p_amount_paise, NULLIF(trim(p_reason), '')) RETURNING id INTO v_id;
  PERFORM _wallet_move(p_student_id, 'REFUND_HOLD', p_amount_paise, NULL, NULL, v_id, 'Refund requested');
  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_wallet_refund(p_actor TEXT, p_actor_role TEXT, p_id UUID, p_note TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD;
BEGIN
  SELECT * INTO r FROM wallet_refund_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'PENDING' THEN RETURN jsonb_build_object('ok', false, 'error', 'This request was already decided.'); END IF;
  IF COALESCE(trim(p_note), '') = '' THEN RETURN jsonb_build_object('ok', false, 'error', 'Give a reason.'); END IF;
  PERFORM _wallet_move(r.student_id, 'REFUND_RELEASE', r.amount_paise, NULL, NULL, r.id, 'Refund not approved');
  UPDATE wallet_refund_requests SET status = 'REJECTED', decided_by = p_actor, decided_at = now(), decision_note = trim(p_note) WHERE id = p_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (p_actor, p_actor_role, 'WALLET_REFUND_REJECTED', 'Student', r.student_id, jsonb_build_object('amount_paise', r.amount_paise), trim(p_note));
  RETURN jsonb_build_object('ok', true, 'studentId', r.student_id);
END;
$$;

-- p_parts: [{ "payment_id": "...", "amount_paise": 100, "refund_id": "rfnd_..." }] already accepted by Razorpay.
-- When the parts add up to less than the request (Razorpay refused one), the refunded part is taken from the
-- wallet, the rest is released, and the request is FAILED with p_error.
CREATE OR REPLACE FUNCTION public.complete_wallet_refund(p_actor TEXT, p_actor_role TEXT, p_id UUID, p_parts JSONB, p_error TEXT DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; part JSONB; v_amt BIGINT; v_total BIGINT := 0;
BEGIN
  SELECT * INTO r FROM wallet_refund_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.status <> 'PENDING' THEN RETURN jsonb_build_object('ok', false, 'error', 'This request was already decided.'); END IF;
  FOR part IN SELECT * FROM jsonb_array_elements(COALESCE(p_parts, '[]'::jsonb)) LOOP
    v_amt := (part->>'amount_paise')::BIGINT;
    IF v_amt IS NULL OR v_amt <= 0 THEN CONTINUE; END IF;
    UPDATE wallet_topups SET refunded_paise = refunded_paise + v_amt
     WHERE payment_id = part->>'payment_id' AND student_id = r.student_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payment % is not a top-up of this student.', part->>'payment_id'; END IF;
    v_total := v_total + v_amt;
  END LOOP;
  IF v_total > r.amount_paise THEN RAISE EXCEPTION 'Refund parts (%) are more than the request (%).', v_total, r.amount_paise; END IF;
  IF v_total > 0 THEN
    PERFORM _wallet_move(r.student_id, 'REFUND', v_total, NULL, NULL, r.id, 'Refunded to your payment method');
  END IF;
  IF v_total < r.amount_paise THEN
    PERFORM _wallet_move(r.student_id, 'REFUND_RELEASE', r.amount_paise - v_total, NULL, NULL, r.id, 'Part of the refund failed');
  END IF;
  UPDATE wallet_refund_requests
     SET status = CASE WHEN v_total = r.amount_paise THEN 'PAID' ELSE 'FAILED' END,
         decided_by = p_actor, decided_at = now(), razorpay_refunds = p_parts, decision_note = p_error
   WHERE id = p_id;
  INSERT INTO audit_logs (user_id, user_role, action, entity, entity_id, new_value, reason)
  VALUES (p_actor, p_actor_role, CASE WHEN v_total = r.amount_paise THEN 'WALLET_REFUND_PAID' ELSE 'WALLET_REFUND_FAILED' END,
          'Student', r.student_id, jsonb_build_object('requested_paise', r.amount_paise, 'refunded_paise', v_total, 'parts', p_parts), p_error);
  RETURN jsonb_build_object('ok', true, 'studentId', r.student_id, 'refundedPaise', v_total, 'complete', v_total = r.amount_paise);
END;
$$;

-- 8. Auto-booking from the timetable for per-trip students who switched it on (called by the boarding chart cron).
-- Same selection as boarding_chart_tick step 1a, one ride at a time through book_paid_ride: a short balance skips it.
CREATE OR REPLACE FUNCTION public.auto_book_paid_rides(p_now TIMESTAMPTZ DEFAULT now())
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_local TIMESTAMP := p_now AT TIME ZONE 'Asia/Kolkata';
  v_day DATE := v_local::date;
  v_time TIME := v_local::time;
  v_dow TEXT := to_char(v_local::date, 'FMDAY');
  r RECORD; v_booked INT := 0; v_short INT := 0; v_res JSONB;
BEGIN
  FOR r IN
    SELECT DISTINCT ON (s.id, t.shift_id) s.id AS student_id, t.id::text AS trip_id
      FROM students s
      JOIN class_shift_schedules css ON css.class_id = s.class_id AND css.day_of_week = v_dow AND NOT css.is_today_off
      JOIN trips t ON t.trip_date = v_day AND t.status <> 'CANCELLED' AND t.bus_id IS NOT NULL AND NOT COALESCE(t.manifest_locked, false)
                  AND t.shift_id IN (css.incoming_shift_id, css.outgoing_shift_id)
                  AND t.route_id = COALESCE(s.primary_route_id, (SELECT rs.route_id FROM route_stops rs WHERE rs.stop_id = COALESCE(s.auto_assigned_stop_id, s.primary_stop_id) LIMIT 1))
      JOIN shifts sh ON sh.id = t.shift_id AND sh.is_active AND sh.start_time IS NOT NULL
     WHERE s.auto_book_rides AND s.billing_mode = 'PER_TRIP' AND NOT COALESCE(s.transport_access_suspended, false)
       AND COALESCE(s.auto_assigned_stop_id, s.primary_stop_id) IS NOT NULL
       AND v_time < sh.start_time - make_interval(mins => COALESCE(sh.booking_cutoff_minutes, 30))
       AND NOT EXISTS (SELECT 1 FROM bus_reservations b WHERE b.student_id = s.id AND b.shift_id = t.shift_id AND b.reservation_date = v_day)
       AND student_pays_per_trip(s.id)
     ORDER BY s.id, t.shift_id, t.id
  LOOP
    BEGIN
      v_res := book_paid_ride(r.student_id, r.trip_id);
      IF (v_res->>'ok')::BOOLEAN THEN v_booked := v_booked + 1; ELSIF v_res->>'code' = 'INSUFFICIENT_BALANCE' THEN v_short := v_short + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_short := v_short + 1;
    END;
  END LOOP;
  RETURN jsonb_build_object('booked', v_booked, 'short', v_short);
END;
$$;

DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'credit_wallet(TEXT, TEXT, BIGINT, TEXT)', 'book_paid_ride(TEXT, TEXT)', 'request_wallet_refund(TEXT, BIGINT, TEXT)',
    'reject_wallet_refund(TEXT, TEXT, UUID, TEXT)', 'complete_wallet_refund(TEXT, TEXT, UUID, JSONB, TEXT)', 'auto_book_paid_rides(TIMESTAMPTZ)',
    '_wallet_move(TEXT, TEXT, BIGINT, TEXT, TEXT, UUID, TEXT)', '_fare_open(public.bus_reservations)', '_settle_dues(TEXT)',
    'student_pays_per_trip(TEXT)', 'ride_fare(TEXT, TEXT)', 'wallet_dues(TEXT)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
END $$;
