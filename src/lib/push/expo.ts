import { supabaseAdmin } from "@/lib/supabaseClient";
import { resolveExpoAlertOptions } from "./ring-rules";
import type { PushPayload } from "./types";

const db = supabaseAdmin as any;
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/**
 * Sends native mobile notifications via Expo Push API to active device_push_tokens for the given users.
 * Automatically disables tokens that Expo reports as DeviceNotRegistered. Never throws.
 */
export async function sendExpoPush(userIds: string[], payload: PushPayload): Promise<{ sent: number; disabled: number }> {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (!ids.length) return { sent: 0, disabled: 0 };

  const { data, error } = await db
    .from("device_push_tokens")
    .select("expo_push_token")
    .in("user_id", ids)
    .is("disabled_at", null);
  if (error || !data?.length) return { sent: 0, disabled: 0 };

  const tokens = Array.from(new Set((data as { expo_push_token: string }[]).map((r) => r.expo_push_token).filter(Boolean)));
  if (!tokens.length) return { sent: 0, disabled: 0 };

  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }

  const opts = resolveExpoAlertOptions(payload);
  let sent = 0;
  const badTokens: string[] = [];
  for (let i = 0; i < tokens.length; i += 100) {
    const chunk = tokens.slice(i, i + 100);
    const messages = chunk.map((to) => ({
      to,
      sound: opts.sound,
      priority: opts.priority,
      channelId: opts.channelId,
      interruptionLevel: opts.interruptionLevel,
      ttl: opts.ttl,
      ...(opts.categoryId ? { categoryId: opts.categoryId } : {}),
      title: payload.title,
      body: payload.body,
      data: {
        ...(payload.data || {}),
        url: payload.url || "/",
        ...(payload.tag ? { tag: payload.tag } : {}),
        ...(payload.ring ? { ring: true } : {}),
        ...(payload.actions?.length ? { actions: payload.actions } : {}),
      },
    }));
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(messages),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) continue;
      const body = await res.json().catch(() => null);
      const tickets = Array.isArray(body?.data) ? body.data : [];
      tickets.forEach((ticket: any, idx: number) => {
        if (ticket?.status === "ok") sent++;
        else if (ticket?.details?.error === "DeviceNotRegistered" && chunk[idx]) {
          badTokens.push(chunk[idx]);
        }
      });
    } catch {
      /* best-effort push */
    }
  }

  if (badTokens.length) {
    await db
      .from("device_push_tokens")
      .update({ disabled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .in("expo_push_token", badTokens);
  }
  return { sent, disabled: badTokens.length };
}
