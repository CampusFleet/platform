-- Option B Phase 2 (run only after application deploy stops reading/writing routes.direction):
ALTER TABLE public.routes DROP COLUMN IF EXISTS direction;
