import webpush from "web-push";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isAllowedPushEndpoint } from "./endpoint";
import type { PushPayload, PushResult } from "./types";

/**
 * Web Push sender (server-only). Table `push_subscriptions` (migration 20261209); not in database.types yet.
 * Never logs keys, endpoints or payloads.
 */
const db = supabaseAdmin as any;

const TTL_S = 300;
const CONCURRENCY = 10;
/** Postgres "undefined table" and PostgREST "table not in schema cache": migration not applied. */
const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

interface SubscriptionRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function vapid(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return null;
  if (!subject.startsWith("mailto:") && !subject.startsWith("https://")) return null;
  return { subject, publicKey, privateKey };
}

export function isPushConfigured(): boolean {
  return vapid() !== null;
}

/** Public VAPID key for the browser, or null when push is not configured. */
export function getVapidPublicKey(): string | null {
  return vapid()?.publicKey ?? null;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await fn(item);
    }
  });
  await Promise.all(workers);
}

const shortError = (e: unknown): string => {
  const err = e as { statusCode?: number; message?: string };
  const text = err?.statusCode ? `HTTP ${err.statusCode}` : err?.message || "Push failed";
  return text.slice(0, 200);
};

export async function sendPush(userIds: string[], payload: PushPayload): Promise<PushResult> {
  const result: PushResult = { sent: 0, failed: 0, pruned: 0, configured: false };
  const keys = vapid();
  if (!keys) return result;

  const ids = Array.from(new Set(userIds.filter((id) => typeof id === "string" && id.length > 0)));
  if (!ids.length) return { ...result, configured: true };

  const { data, error } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", ids);
  if (error) {
    if (MISSING_TABLE.has(error.code)) return result;
    throw new Error(`push_subscriptions: ${error.message}`);
  }
  result.configured = true;
  const subs = ((data || []) as SubscriptionRow[]).filter((s) => isAllowedPushEndpoint(s.endpoint));
  if (!subs.length) return result;

  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
    requireInteraction: payload.requireInteraction ?? false,
    actions: payload.actions ?? [],
    data: payload.data ?? {},
  });
  const options: webpush.RequestOptions = {
    TTL: TTL_S,
    urgency: payload.requireInteraction || payload.ring ? "high" : "normal",
    vapidDetails: keys,
  };

  const ok: string[] = [];
  const gone: string[] = [];
  const failed: { id: string; error: string }[] = [];

  await mapLimit(subs, CONCURRENCY, async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, options);
      ok.push(s.id);
    } catch (e) {
      const status = (e as { statusCode?: number })?.statusCode;
      if (status === 404 || status === 410) gone.push(s.id);
      else failed.push({ id: s.id, error: shortError(e) });
    }
  });

  const now = new Date().toISOString();
  const writes: Promise<unknown>[] = [];
  if (ok.length) writes.push(db.from("push_subscriptions").update({ last_used_at: now, last_error: null }).in("id", ok));
  if (gone.length) writes.push(db.from("push_subscriptions").delete().in("id", gone));
  for (const f of failed) writes.push(db.from("push_subscriptions").update({ last_error: f.error }).eq("id", f.id));
  // Bookkeeping only: a failed update must not turn a delivered push into an error.
  await Promise.allSettled(writes);

  result.sent = ok.length;
  result.pruned = gone.length;
  result.failed = failed.length;
  return result;
}
