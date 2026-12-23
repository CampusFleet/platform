/**
 * Current biometric consent notice. Bump CONSENT_VERSION whenever the text below changes;
 * students then re-consent on next enrollment. Shown in the enrollment modal and at /privacy/biometrics.
 */
export const CONSENT_VERSION = "FACEID-2026-11-v2";
export const CONSENT_PURPOSE = "BUS_BOARDING_ATTENDANCE";

export const CONSENT_SUMMARY =
  "I agree that Campus Fleet may create a face template from my photos and use it only to record my boarding and alighting on university buses and to detect unauthorised passengers. Face ID is required for bus boarding. My consent is withdrawn and my face data deleted automatically when I delete my account.";

export const CONSENT_POINTS = [
  "What we collect: 3–5 photos taken during enrollment, turned into a numeric face template on our server; door-camera face crops when you board or leave a bus.",
  "Why: marking bus attendance automatically and alerting staff to people who are not registered for the bus. Not for classroom attendance, marketing or any other purpose.",
  "Where it is stored: university-controlled database and private storage in India. Raw door crops are deleted after 30 days. Your template is deleted when you delete your account or leave the university.",
  "Who can see it: only transport security staff, when reviewing an incident. Every view is logged.",
  "Your rights (DPDP Act 2023): deleting your account withdraws your consent and deletes your face data; you can ask the Data Protection contact any question.",
];
