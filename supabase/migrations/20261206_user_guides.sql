-- "How it works" guides: which guide version each user has seen, per portal role ({"student": 1, "driver": 1}).
-- Without this column the welcome falls back to the browser's memory (shown again on a new device).
BEGIN;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS guides_seen JSONB NOT NULL DEFAULT '{}'::jsonb;
COMMIT;
