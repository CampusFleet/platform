-- Enforce unique human-readable route codes per campus (case-insensitive)
-- and create an immutable alias map for tracing legacy route IDs after Phase 2 backfill.

CREATE UNIQUE INDEX IF NOT EXISTS routes_campus_code_unique_idx
  ON public.routes (campus_id, upper(code))
  WHERE code IS NOT NULL AND trim(code) <> '';

CREATE TABLE IF NOT EXISTS public.route_id_aliases (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL REFERENCES public.routes(id) ON DELETE CASCADE,
  migrated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.route_id_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.route_id_aliases FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.route_id_aliases TO service_role;

