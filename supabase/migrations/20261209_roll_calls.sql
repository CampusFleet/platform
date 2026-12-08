-- Pre-departure roll call: "Are you in the bus?" asked of every student on a trip before it leaves.
-- Service: src/lib/boarding/roll-call.ts. Service role only (RLS on, no policies).
-- trip_id / student_id are TEXT without foreign keys (trips.id / students.id types differ between environments);
-- the same pattern as bus_headcounts.
BEGIN;

CREATE TABLE IF NOT EXISTS public.roll_calls (
  id          TEXT PRIMARY KEY,
  trip_id     TEXT NOT NULL,
  bus_id      BIGINT,
  started_by  TEXT,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closes_at   TIMESTAMPTZ,
  closed_at   TIMESTAMPTZ,
  round       INTEGER NOT NULL DEFAULT 1 CHECK (round BETWEEN 1 AND 2),
  status      TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CLOSED'))
);
-- One ACTIVE roll call per trip.
CREATE UNIQUE INDEX IF NOT EXISTS uq_roll_calls_active_trip ON public.roll_calls (trip_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_roll_calls_trip ON public.roll_calls (trip_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_roll_calls_active ON public.roll_calls (status) WHERE status = 'ACTIVE';
ALTER TABLE public.roll_calls ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.roll_call_answers (
  roll_call_id  TEXT NOT NULL REFERENCES public.roll_calls(id) ON DELETE CASCADE,
  student_id    TEXT NOT NULL,
  answer        TEXT NOT NULL DEFAULT 'NO_REPLY' CHECK (answer IN ('IN_BUS', 'COMING', 'NOT_COMING', 'NO_REPLY')),
  answered_at   TIMESTAMPTZ,
  eta_at        TIMESTAMPTZ,
  latitude      DOUBLE PRECISION,
  longitude     DOUBLE PRECISION,
  distance_m    DOUBLE PRECISION,
  location_ok   BOOLEAN,
  -- STUDENT (answered in the app) or BUS_CAMERA (pre-answered: "Scan my face on the bus" already confirmed them).
  source        TEXT,
  -- Reservation status before "Not coming today" set it to ABSENT, so changing the answer can restore it.
  prev_reservation_status TEXT,
  PRIMARY KEY (roll_call_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_roll_call_answers_student ON public.roll_call_answers (student_id);
ALTER TABLE public.roll_call_answers ENABLE ROW LEVEL SECURITY;

-- Minutes before the shift start that the roll call starts automatically (edited in /transport-admin/transit).
ALTER TABLE public.transport_settings
  ADD COLUMN IF NOT EXISTS roll_call_minutes_before INTEGER NOT NULL DEFAULT 5
  CHECK (roll_call_minutes_before BETWEEN 1 AND 30);

-- A student answers their own row. All writes in one transaction:
-- the answer, and the student's reservation on THIS trip only (never other trips):
--   NOT_COMING → ABSENT + seat freed (prev status kept); leaving NOT_COMING restores the prev status;
--   COMING → RUNNING_TO_BUS with a 2-minute hold (same as the old "Running to bus");
--   IN_BUS → ONBOARD_CONFIRMED when already checked in.
CREATE OR REPLACE FUNCTION public.roll_call_answer(
  p_roll_call_id TEXT,
  p_student_id   TEXT,
  p_answer       TEXT,
  p_latitude     DOUBLE PRECISION DEFAULT NULL,
  p_longitude    DOUBLE PRECISION DEFAULT NULL,
  p_distance_m   DOUBLE PRECISION DEFAULT NULL,
  p_location_ok  BOOLEAN DEFAULT NULL,
  p_eta_at       TIMESTAMPTZ DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rc    RECORD;
  v_ans   RECORD;
  v_trip  RECORD;
  v_res   RECORD;
  v_prev  TEXT;
  v_now   TIMESTAMPTZ := now();
BEGIN
  IF p_answer NOT IN ('IN_BUS', 'COMING', 'NOT_COMING') THEN
    RAISE EXCEPTION 'invalid answer %', p_answer;
  END IF;

  SELECT id, trip_id, status INTO v_rc FROM roll_calls WHERE id = p_roll_call_id;
  IF v_rc.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  END IF;
  IF v_rc.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CLOSED');
  END IF;

  SELECT * INTO v_ans FROM roll_call_answers
   WHERE roll_call_id = p_roll_call_id AND student_id = p_student_id
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'NOT_ON_LIST');
  END IF;

  SELECT id::text AS id, shift_id::text AS shift_id, trip_date, bus_id INTO v_trip FROM trips WHERE id::text = v_rc.trip_id;

  SELECT id, status INTO v_res FROM bus_reservations
   WHERE student_id::text = p_student_id
     AND (trip_id::text = v_rc.trip_id
          OR (trip_id IS NULL AND v_trip.id IS NOT NULL AND shift_id::text = v_trip.shift_id AND reservation_date = v_trip.trip_date))
     AND status NOT IN ('CANCELLED', 'SWITCHED')
   ORDER BY (trip_id IS NOT NULL) DESC
   LIMIT 1
   FOR UPDATE;

  v_prev := v_ans.prev_reservation_status;

  IF v_res.id IS NOT NULL THEN
    IF p_answer = 'NOT_COMING' THEN
      IF v_res.status <> 'ABSENT' THEN
        v_prev := v_res.status;
        UPDATE bus_reservations
           SET status = 'ABSENT', chosen_seat = NULL, roaming_status = NULL, running_grace_until = NULL
         WHERE id = v_res.id;
      END IF;
    ELSE
      -- Changed their mind: undo our own ABSENT (seat stays free; one is given again at boarding).
      IF v_ans.answer = 'NOT_COMING' AND v_res.status = 'ABSENT' AND v_prev IS NOT NULL THEN
        UPDATE bus_reservations SET status = v_prev WHERE id = v_res.id;
        v_res.status := v_prev;
      END IF;
      IF p_answer = 'COMING' THEN
        UPDATE bus_reservations SET roaming_status = 'RUNNING_TO_BUS', running_grace_until = p_eta_at WHERE id = v_res.id;
      ELSIF p_answer = 'IN_BUS' AND v_res.status = 'BOARDED' THEN
        UPDATE bus_reservations SET roaming_status = 'ONBOARD_CONFIRMED', running_grace_until = NULL WHERE id = v_res.id;
      END IF;
      v_prev := NULL;
    END IF;
  END IF;

  UPDATE roll_call_answers
     SET answer = p_answer,
         answered_at = v_now,
         eta_at = CASE WHEN p_answer = 'COMING' THEN p_eta_at ELSE NULL END,
         latitude = p_latitude,
         longitude = p_longitude,
         distance_m = p_distance_m,
         location_ok = CASE WHEN p_answer = 'IN_BUS' THEN p_location_ok ELSE NULL END,
         source = 'STUDENT',
         prev_reservation_status = v_prev
   WHERE roll_call_id = p_roll_call_id AND student_id = p_student_id;

  RETURN jsonb_build_object('ok', true, 'previous', v_ans.answer, 'reservationStatus', CASE WHEN p_answer = 'NOT_COMING' AND v_res.id IS NOT NULL THEN 'ABSENT' ELSE v_res.status END);
END;
$$;

REVOKE ALL ON FUNCTION public.roll_call_answer(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.roll_call_answer(TEXT, TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, BOOLEAN, TIMESTAMPTZ) TO service_role;

-- Keep 60 days.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('roll-calls-retention', '25 3 * * *', $c$DELETE FROM public.roll_calls WHERE started_at < now() - interval '60 days'$c$);
  END IF;
END $$;

COMMIT;
