-- Seeds the first Terms and Conditions version (same statement as in migration 20270127_terms_versions.sql).
-- Safe to run more than once. Run in the Supabase SQL editor of the live project (zdjooiztjzmbiwaknfir).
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

-- Check:
SELECT version, effective_at, cancelled_at FROM public.terms_versions ORDER BY effective_at;
