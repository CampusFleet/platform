-- Audit log: record WHO made a change by name, not only by role (many people share a role).
--
-- Adds the acting person's name and email as they were at the time of the action, so the trail still reads
-- correctly after someone renames themselves. Written by src/lib/audit/log.ts (writeAudit).
-- Existing rows are not touched: the viewer falls back to users.full_name / user_email for them.
--
-- Append-only: RLS on, no UPDATE/DELETE policies, and UPDATE/DELETE/TRUNCATE revoked from the client roles.
-- The app writes with the service role (bypasses RLS). Table-owner code paths keep working:
-- the users FK (ON DELETE SET NULL) and delete_user_account() (SECURITY DEFINER).
--
-- Safe to run more than once. No data is removed.
BEGIN;

ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_name TEXT;
ALTER TABLE public.audit_logs ADD COLUMN IF NOT EXISTS actor_email TEXT;

COMMENT ON COLUMN public.audit_logs.actor_name IS 'Name of the person (or "System ...") who made the change, as at the time of the change.';
COMMENT ON COLUMN public.audit_logs.actor_email IS 'Email of the person who made the change, as at the time of the change.';
COMMENT ON COLUMN public.audit_logs.user_role IS 'Role of the acting person at the time of the change.';

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_created ON public.audit_logs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_created ON public.audit_logs (action, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Remove any policy that lets a client role change or delete audit rows.
DO $$
DECLARE p RECORD;
BEGIN
  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'audit_logs' AND cmd IN ('UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.audit_logs', p.policyname);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM authenticated';
  END IF;
END $$;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM PUBLIC;

COMMIT;
