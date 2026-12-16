-- Task 9 (fleet plan): automatic incoming merges at merge stops, with a 2-minute undo for the manager.
-- Re-run safe. Apply after 20270105.
BEGIN;
CREATE TABLE IF NOT EXISTS public.live_merges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merge_date DATE NOT NULL,
  from_trip TEXT NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  to_trip TEXT NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  merge_stop_id TEXT,
  merge_stop_name TEXT,
  from_bus TEXT,
  to_bus TEXT,
  campus_id TEXT,
  moving INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'UNDONE', 'FAILED')),
  execute_at TIMESTAMPTZ NOT NULL,
  decided_by TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_live_merges_pending_from ON public.live_merges (from_trip) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_live_merges_due ON public.live_merges (status, execute_at);
ALTER TABLE public.live_merges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_merges FROM anon, authenticated;
COMMIT;
