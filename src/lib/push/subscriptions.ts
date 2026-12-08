import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isAllowedPushEndpoint } from "./endpoint";

/**
 * Saving and removing Web Push subscriptions (server-only). The user id always comes from the session.
 * Table `push_subscriptions` (migration 20261209); not in database.types yet.
 */
const db = supabaseAdmin as any;

export const MAX_SUBSCRIPTIONS_PER_USER = 10;
const MISSING_TABLE = new Set(["42P01", "PGRST205"]);

const base64url = /^[A-Za-z0-9_-]+={0,2}$/;

/** Browser `PushSubscription.toJSON()`. */
export const PushSubscriptionSchema = z.object({
  endpoint: z.string().max(2048).url().refine(isAllowedPushEndpoint, "Unsupported push service"),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(16).max(200).regex(base64url),
    auth: z.string().min(8).max(100).regex(base64url),
  }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;

export const UnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2048) });

/** Thrown (as `code`) when migration 20261209 is not applied yet. */
export const PUSH_STORE_MISSING = "PUSH_STORE_MISSING";
export const isPushStoreMissing = (e: unknown) => (e as { code?: string })?.code === PUSH_STORE_MISSING;

function check(error: { code?: string; message: string } | null) {
  if (!error) return;
  if (error.code && MISSING_TABLE.has(error.code)) throw Object.assign(new Error("push_subscriptions table missing"), { code: PUSH_STORE_MISSING });
  throw new Error(error.message);
}

/** Upsert by endpoint (a browser moves to whoever is signed in now), then keep the newest 10 for this user. */
export async function saveSubscription(userId: string, sub: PushSubscriptionInput, userAgent: string | null): Promise<void> {
  const { error } = await db.from("push_subscriptions").upsert(
    {
      user_id: userId,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      user_agent: userAgent ? userAgent.slice(0, 300) : null,
      created_at: new Date().toISOString(),
      last_error: null,
    },
    { onConflict: "endpoint" }
  );
  check(error);

  const { data: rows, error: listError } = await db
    .from("push_subscriptions")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  check(listError);
  const extra = ((rows || []) as { id: string }[]).slice(MAX_SUBSCRIPTIONS_PER_USER).map((r) => r.id);
  if (extra.length) {
    const { error: delError } = await db.from("push_subscriptions").delete().eq("user_id", userId).in("id", extra);
    check(delError);
  }
}

/** Remove one of the caller's own subscriptions. */
export async function removeSubscription(userId: string, endpoint: string): Promise<void> {
  const { error } = await db.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint);
  check(error);
}
