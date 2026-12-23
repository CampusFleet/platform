-- Versioned Terms and Conditions (src/lib/terms.ts, src/lib/terms-server.ts).
--   terms_versions    : every published version with its effective date; never deleted (history stays readable).
--   terms_acceptances : which user accepted which version, when and where (clickwrap record).
--                       Deleted with the user (delete_user_account deletes users → CASCADE).
-- Update emails go through the notification_emails outbox with template 'TERMS_UPDATE'.

CREATE TABLE IF NOT EXISTS public.terms_versions (
  version TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  sections JSONB NOT NULL,
  effective_at TIMESTAMPTZ NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_by TEXT NULL REFERENCES public.users(id) ON DELETE SET NULL,
  cancelled_at TIMESTAMPTZ NULL,
  recipients INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_terms_versions_effective ON public.terms_versions (effective_at) WHERE cancelled_at IS NULL;

CREATE TABLE IF NOT EXISTS public.terms_acceptances (
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  version TEXT NOT NULL REFERENCES public.terms_versions(version),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source TEXT NOT NULL CHECK (source IN ('ONBOARDING', 'PROMPT')),
  user_agent TEXT NULL,
  PRIMARY KEY (user_id, version)
);

ALTER TABLE public.terms_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terms_acceptances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.terms_versions, public.terms_acceptances FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.terms_versions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.terms_acceptances TO service_role;

ALTER TABLE public.notification_emails DROP CONSTRAINT IF EXISTS notification_emails_template_check;
ALTER TABLE public.notification_emails ADD CONSTRAINT notification_emails_template_check
  CHECK (template IN ('IC_INVITE', 'IC_REMINDER', 'IC_FINAL_BUS', 'IC_CANCELLED', 'IC_REMOVED', 'TERMS_UPDATE'));

-- First version, in force from now.
INSERT INTO public.terms_versions (version, summary, sections, effective_at)
VALUES (
  'TERMS-2026-v1',
  'First version of the Campus Fleet Terms and Conditions.',
  $json$[
  {
    "title": "Who can use Campus Fleet",
    "points": [
      "Campus Fleet is the university bus service of Graphic Era Hill University. Only enrolled students and staff with a university account can use it.",
      "You must give true details (name, phone, class, home address and emergency contact) and keep them up to date in Settings.",
      "Your account is personal. Do not share your sign-in, pass or QR code with anyone."
    ]
  },
  {
    "title": "Bus pass and fees",
    "points": [
      "Your pickup stop sets your zone and fee. The fee is shown before you pay and is set by the transport office.",
      "A pass is valid only for the account, bus, route and stop it was issued for, and only after payment is approved.",
      "Refunds, if any, follow the transport office's refund rules."
    ]
  },
  {
    "title": "Face ID is required",
    "points": [
      "Bus door cameras check riders in and out by face. Setting up Face ID is a condition of using the bus service while camera boarding is on.",
      "Your face template and door-camera photos are used only for bus attendance and passenger safety, as described in the Face ID privacy notice.",
      "Face ID cannot be turned off in Settings while you have an account."
    ]
  },
  {
    "title": "Deleting your account",
    "points": [
      "You can delete your account at any time in Settings, as easily as you created it.",
      "Deleting your account withdraws your Face ID consent and deletes your face templates, door-camera photos, pass photo and profile at the same time.",
      "Records the university must keep by law (for example payment records) may be kept for the period the law requires."
    ]
  },
  {
    "title": "Conduct on the bus",
    "points": [
      "Follow the driver, conductor and transport staff, and board only the bus and stop on your pass.",
      "Misuse (riding on someone else's pass, damaging the bus, or unsafe behaviour) can lead to suspension of your bus access."
    ]
  },
  {
    "title": "Changes to these terms",
    "points": [
      "When these terms change, we email every user a summary of the changes and the date they take effect, at least 7 days in advance. Earlier versions stay available on the Terms page.",
      "From that date you must accept the new terms to keep using Campus Fleet. If you do not agree, you can delete your account before then, or contact us by email."
    ]
  },
  {
    "title": "Your rights and contact",
    "points": [
      "For questions, complaints or to exercise your rights under the Digital Personal Data Protection Act, 2023, email the transport office at the contact address shown on the Terms page.",
      "If your complaint is not resolved, you can complain to the Data Protection Board of India."
    ]
  }
]$json$::jsonb,
  now()
)
ON CONFLICT (version) DO NOTHING;

-- Publishes a version and queues one TERMS_UPDATE email per user with an address, in one transaction.
-- The app checks the notice period first; the advisory lock keeps "one scheduled version" true under concurrent publishes.

CREATE OR REPLACE FUNCTION public.publish_terms_version(
  p_version TEXT,
  p_summary TEXT,
  p_sections JSONB,
  p_effective_at TIMESTAMPTZ,
  p_published_by TEXT,
  p_subject TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
SET statement_timeout = '30s'
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF p_effective_at <= now() THEN
    RAISE EXCEPTION 'effective date must be in the future';
  END IF;
  -- Serialise publishes so two admins cannot schedule two updates at once.
  PERFORM pg_advisory_xact_lock(hashtext('publish_terms_version'));
  IF EXISTS (SELECT 1 FROM terms_versions WHERE cancelled_at IS NULL AND effective_at > now()) THEN
    RAISE EXCEPTION 'TERMS_ALREADY_SCHEDULED';
  END IF;
  INSERT INTO terms_versions (version, summary, sections, effective_at, published_by)
  VALUES (p_version, p_summary, p_sections, p_effective_at, p_published_by);
  INSERT INTO notification_emails (dedupe_key, recipient_user_id, recipient_email, subject, template, payload)
  SELECT 'terms:' || p_version || ':' || u.id, u.id, lower(trim(u.email)), p_subject, 'TERMS_UPDATE',
         jsonb_build_object('version', p_version, 'effectiveAt', p_effective_at, 'summary', p_summary)
    FROM users u
   WHERE u.email IS NOT NULL AND position('@' IN u.email) > 1
  ON CONFLICT (dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  UPDATE terms_versions SET recipients = v_count WHERE version = p_version;
  RETURN v_count;
END;
$$;

-- Cancels a scheduled version and its unsent emails, in one transaction.
CREATE OR REPLACE FUNCTION public.cancel_terms_version(p_version TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE terms_versions SET cancelled_at = now()
   WHERE version = p_version AND cancelled_at IS NULL AND effective_at > now();
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  UPDATE notification_emails SET status = 'CANCELLED'
   WHERE dedupe_key LIKE 'terms:' || p_version || ':%' AND status = 'PENDING';
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_terms_version(TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_terms_version(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.publish_terms_version(TEXT, TEXT, JSONB, TIMESTAMPTZ, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_terms_version(TEXT) TO service_role;
