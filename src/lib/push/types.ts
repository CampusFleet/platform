/**
 * Web Push contract (shared). Implementation: src/lib/push/send.ts (`sendPush`).
 * Payload is shown by public/sw.js as a system notification; `url` opens on tap; `tag` replaces an older
 * notification with the same tag (e.g. one roll call per trip); `actions` become notification buttons where supported.
 */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
  /** Keep on screen until the user acts (roll calls, SOS). */
  requireInteraction?: boolean;
  /** Call-style (SOS and roll call only): long vibration, rings again until answered, ringing screen in the open app. */
  ring?: boolean;
  actions?: { action: string; title: string }[];
  /** Extra data for the service worker (e.g. { kind: "ROLL_CALL", tripId }). Never personal data. */
  data?: Record<string, string>;
}

export interface PushResult {
  sent: number;
  failed: number;
  /** Subscriptions removed because the push service said they are gone (404/410). */
  pruned: number;
  /** False when VAPID keys are not configured: callers fall back to in-app notifications only. */
  configured: boolean;
}
