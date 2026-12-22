import { waitUntil } from "@vercel/functions";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { sendPush } from "@/lib/push/send";
import { sendExpoPush } from "@/lib/push/expo";
import type { PushPayload } from "@/lib/push/types";

/**
 * In-app notification rows + Web Push to the same people (server-only).
 * `userIds` are users.id. Push runs after the response via `waitUntil`. Never throws into the caller.
 * Text must follow the transit rule: bus number, shift, route, stop time; never trip ids or codes.
 */
export interface NotifyInput {
  title: string;
  message: string;
  /** Where a tap goes (in-app row and push). */
  url?: string | null;
  type: string;
  /** Overrides for the push payload (tag, requireInteraction, actions, data, or other title/body/url). */
  push?: Partial<PushPayload>;
}

export async function notifyUsers(userIds: string[], input: NotifyInput): Promise<{ inserted: number }> {
  const ids = Array.from(new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0)));
  if (!ids.length) return { inserted: 0 };

  const row = (user_id: string, withUrl: boolean) => ({
    user_id,
    title: input.title,
    message: input.message,
    type: input.type,
    is_read: false,
    ...(withUrl && input.url ? { url: input.url } : {}),
  });
  let { error } = await supabaseAdmin.from("notifications").insert(ids.map((id) => row(id, true)));
  // notifications.url arrives with migration 20261117; until then insert without it.
  if (error?.code === "42703" && input.url) ({ error } = await supabaseAdmin.from("notifications").insert(ids.map((id) => row(id, false))));
  // Like the inserts it replaces, a failed in-app row does not stop the caller (and push still goes out).
  if (error) console.warn("[notify] in-app insert failed:", error.code || error.message);

  const payload: PushPayload = {
    title: input.title,
    body: input.message,
    url: input.url || "/",
    ...input.push,
  };
  waitUntil(
    Promise.all([
      sendPush(ids, payload).catch(() => {
        console.warn("[notify] web push send failed");
      }),
      sendExpoPush(ids, payload).catch(() => {
        console.warn("[notify] expo push send failed");
      }),
    ])
  );
  return { inserted: error ? 0 : ids.length };
}
