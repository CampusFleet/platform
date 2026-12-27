-- Student trust score and boarding-lock incidents (docs/STUDENT_TRUST.md).
--   student_boarding_flags: one row per incident (RFID repeat tap, wrong bus, fake GPS, relayed door code, ID
--   mismatch, Face ID spoof). Points are copied from the campus settings when the row is written.
--   One incident per kind per trip (unique (student_id, kind, booking_id) when booking_id is set); rows without a
--   booking are deduped in code (per kind per student per 10 minutes).
--   transport_settings.trust_score: per-campus settings jsonb (null = defaults in src/lib/trust/settings.ts).
-- Service role only (RLS on, nothing granted to anon / authenticated). Re-run safe (IF NOT EXISTS).
BEGIN;

CREATE TABLE IF NOT EXISTS public.student_boarding_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id TEXT NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  campus_id TEXT NULL,
  bus_id BIGINT NULL REFERENCES public.buses(id) ON DELETE SET NULL,
  booking_id TEXT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('RFID_REPEAT_TAP', 'WRONG_BUS', 'FAKE_GPS', 'DOOR_CODE_FAR', 'ID_MISMATCH', 'FACE_SPOOF')),
  points INTEGER NOT NULL CHECK (points BETWEEN 0 AND 100),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  review_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (review_status IN ('OPEN', 'CHECKED', 'EXCUSED', 'CONFIRMED')),
  reviewed_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ NULL,
  note TEXT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS student_boarding_flags_trip_uniq
  ON public.student_boarding_flags (student_id, kind, booking_id)
  WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS student_boarding_flags_campus_created_idx
  ON public.student_boarding_flags (campus_id, created_at DESC);
CREATE INDEX IF NOT EXISTS student_boarding_flags_student_created_idx
  ON public.student_boarding_flags (student_id, created_at DESC);

ALTER TABLE public.student_boarding_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.student_boarding_flags FROM anon, authenticated;

ALTER TABLE public.transport_settings ADD COLUMN IF NOT EXISTS trust_score JSONB NULL;

COMMIT;
