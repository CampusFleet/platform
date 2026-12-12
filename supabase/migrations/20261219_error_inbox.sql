-- Error inbox for the developer portal (roles plan O7–O10). Re-run safe.
-- error_groups: one row per kind of error (fingerprint). error_events: each time it happened, with the
-- request (secrets already removed by src/lib/errors/redact.ts). Kept 30 days (cleanup_error_inbox).

CREATE TABLE IF NOT EXISTS public.error_groups (
  fingerprint TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('server', 'client')),
  message TEXT NOT NULL,
  path TEXT,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixed', 'ignored')),
  status_by TEXT,
  status_at TIMESTAMPTZ,
  last_deployment TEXT
);
CREATE INDEX IF NOT EXISTS error_groups_last_seen_idx ON public.error_groups (last_seen DESC);

CREATE TABLE IF NOT EXISTS public.error_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint TEXT NOT NULL REFERENCES public.error_groups(fingerprint) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT,
  method TEXT,
  path TEXT,
  query TEXT,
  status INTEGER,
  request_id TEXT,
  region TEXT,
  deployment TEXT,
  user_id TEXT,
  role TEXT,
  campus_id TEXT,
  user_agent TEXT,
  logs JSONB,
  extra JSONB
);
CREATE INDEX IF NOT EXISTS error_events_fp_idx ON public.error_events (fingerprint, created_at DESC);
CREATE INDEX IF NOT EXISTS error_events_created_idx ON public.error_events (created_at);
ALTER TABLE public.error_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.error_events ENABLE ROW LEVEL SECURITY;

-- One occurrence: update or create the group, store the event (unless p_store is false: rate limited),
-- reopen a "fixed" group. Returns is_new, reopened and the counts of the last hour and the hour before
-- (for spike alerts).
CREATE OR REPLACE FUNCTION public.record_error_event(p_fingerprint TEXT, p_event JSONB, p_store BOOLEAN DEFAULT true)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new BOOLEAN := false;
  v_reopened BOOLEAN := false;
  v_status TEXT;
  v_last_hour INTEGER;
  v_prev_hour INTEGER;
BEGIN
  SELECT status INTO v_status FROM error_groups WHERE fingerprint = p_fingerprint FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO error_groups (fingerprint, kind, message, path, count, last_deployment)
    VALUES (p_fingerprint, COALESCE(p_event->>'kind', 'server'), left(COALESCE(p_event->>'message', 'Error'), 1000),
            left(p_event->>'path', 300), 1, p_event->>'deployment');
    v_new := true;
  ELSE
    v_reopened := v_status = 'fixed';
    UPDATE error_groups
       SET count = count + 1, last_seen = now(), last_deployment = COALESCE(p_event->>'deployment', last_deployment),
           status = CASE WHEN status = 'fixed' THEN 'open' ELSE status END,
           status_by = CASE WHEN status = 'fixed' THEN NULL ELSE status_by END,
           status_at = CASE WHEN status = 'fixed' THEN now() ELSE status_at END
     WHERE fingerprint = p_fingerprint;
  END IF;
  IF p_store THEN
    INSERT INTO error_events (fingerprint, kind, message, stack, method, path, query, status, request_id, region, deployment,
                              user_id, role, campus_id, user_agent, logs, extra)
    VALUES (p_fingerprint, COALESCE(p_event->>'kind', 'server'), left(COALESCE(p_event->>'message', 'Error'), 2000),
            left(p_event->>'stack', 8000), p_event->>'method', left(p_event->>'path', 300), left(p_event->>'query', 1000),
            NULLIF(p_event->>'status', '')::INTEGER, p_event->>'requestId', p_event->>'region', p_event->>'deployment',
            p_event->>'userId', p_event->>'role', p_event->>'campusId', left(p_event->>'userAgent', 300),
            p_event->'logs', p_event->'extra');
  END IF;
  SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour'),
         count(*) FILTER (WHERE created_at <= now() - interval '1 hour' AND created_at > now() - interval '2 hours')
    INTO v_last_hour, v_prev_hour
    FROM error_events WHERE fingerprint = p_fingerprint AND created_at > now() - interval '2 hours';
  RETURN jsonb_build_object('isNew', v_new, 'reopened', v_reopened, 'lastHour', v_last_hour, 'prevHour', v_prev_hour,
                            'status', COALESCE(v_status, 'open'));
END;
$$;

-- Daily: delete events older than 30 days, and groups not seen for 30 days.
CREATE OR REPLACE FUNCTION public.cleanup_error_inbox()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE v_events INTEGER; v_groups INTEGER;
BEGIN
  DELETE FROM error_events WHERE created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_events = ROW_COUNT;
  DELETE FROM error_groups WHERE last_seen < now() - interval '30 days';
  GET DIAGNOSTICS v_groups = ROW_COUNT;
  RETURN jsonb_build_object('events', v_events, 'groups', v_groups);
END;
$$;

REVOKE ALL ON FUNCTION public.record_error_event(TEXT, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_error_inbox() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_error_event(TEXT, JSONB, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.cleanup_error_inbox() TO service_role;
