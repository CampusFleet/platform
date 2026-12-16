-- Task 11 (fleet plan): every 5 minutes pg_cron calls /api/cron/fleet-readiness through pg_net (Vercel Hobby
-- crons run once a day): merges whose 2-minute undo is over, outgoing runs combined after the chart locks, and
-- alerts when a bus is not where its next run starts. Uses the Vault secrets campusfleet_url and cron_secret
-- (20261201_mdvr_poll.sql). Re-run safe.
BEGIN;
CREATE OR REPLACE FUNCTION public.trigger_fleet_readiness()
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault AS $$
DECLARE v_url TEXT; v_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'campusfleet_url';
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret';
  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE NOTICE 'fleet readiness skipped: vault secrets campusfleet_url / cron_secret are not set';
    RETURN NULL;
  END IF;
  RETURN net.http_get(
    url := rtrim(v_url, '/') || '/api/cron/fleet-readiness',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  );
END;
$$;
REVOKE ALL ON FUNCTION public.trigger_fleet_readiness() FROM PUBLIC, anon, authenticated;
SELECT cron.unschedule('fleet-readiness') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'fleet-readiness');
SELECT cron.schedule('fleet-readiness', '*/5 * * * *', $cron$SELECT public.trigger_fleet_readiness()$cron$);
COMMIT;
