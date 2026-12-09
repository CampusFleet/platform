import { supabaseAdmin } from "@/lib/supabaseClient";
/**
 * Bus + "CH<n>" → the linked Lagaam recorder and channel index (server-only).
 * Kept apart from sync.ts so the live, snapshot and recordings routes load only Supabase and the
 * Lagaam client, not the poller and its MongoDB / notification imports.
 */
const db = supabaseAdmin as any;
export type RecorderChannel = { ok: true; deviceId: string; index: number; name: string } | { ok: false; status: number; error: string };
/** "CH2" → the bus's recorder and channel index 1, checked against the channels Lagaam reported for it. */
export async function resolveRecorderChannel(busId: number, channel: string | null): Promise<RecorderChannel> {
  const m = /^CH(\d{1,2})$/i.exec(channel || "CH1");
  if (!Number.isInteger(busId) || busId <= 0 || !m) return { ok: false, status: 400, error: "Bad bus or channel." };
  const { data: cfg } = await db.from("mdvr_device_config").select("device_id_no, channel_names").eq("bus_id", busId).maybeSingle();
  if (!cfg?.device_id_no) return { ok: false, status: 404, error: "This bus has no linked recorder." };
  const names: string[] = Array.isArray(cfg.channel_names) ? cfg.channel_names : [];
  const index = Number(m[1]) - 1;
  if (index < 0 || (names.length > 0 && index >= names.length)) return { ok: false, status: 400, error: "This recorder has no such channel." };
  return { ok: true, deviceId: String(cfg.device_id_no), index, name: names[index] || `Channel ${index + 1}` };
}
