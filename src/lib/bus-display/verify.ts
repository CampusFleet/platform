import crypto from "crypto";
import { waitUntil } from "@vercel/functions";
import { db } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet, redis } from "@/lib/redis";
import { busKeyHex, displayToken } from "./keys";
import { STEP_MS, inStudentWindow, learnOffset, offsetFromBlock, stepsOff } from "./clock";

/**
 * Student scans of a door display (verifyCode in src/lib/boarding/rolling-codes.ts, kind "door").
 * A code matches when it is signed with the bus's ACTIVE display key and its block is within ±3 steps of the
 * display's clock. Anything else is "none".
 */

interface ActiveDisplay {
  id: string;
  keyVersion: number;
  offsetMs: number;
  anchorOffsetMs: number;
  anchorAtMs: number | null;
}

export type DisplayMatch =
  | { kind: "valid"; display: ActiveDisplay; busId: string; block: number }
  | { kind: "expired"; deltaSec: number }
  | { kind: "none" };

const NONE = "none";
export const activeCacheKey = (busId: number | string) => `bus-display:active:${busId}`;

export const displaysConfigured = () => (process.env.BUS_DISPLAY_SECRET || "").length >= 32;

async function activeDisplay(busId: number): Promise<ActiveDisplay | null> {
  const key = activeCacheKey(busId);
  const cached = await cacheGet<ActiveDisplay | typeof NONE>(key);
  if (cached === NONE) return null;
  if (cached) return cached;
  const { data } = await db
    .from("bus_displays")
    .select("id, key_version, clock_offset_ms, clock_anchor_offset_ms, clock_anchor_at")
    .eq("bus_id", busId)
    .eq("status", "ACTIVE")
    .maybeSingle();
  const active: ActiveDisplay | null = data
    ? { id: data.id, keyVersion: data.key_version, offsetMs: data.clock_offset_ms, anchorOffsetMs: data.clock_anchor_offset_ms, anchorAtMs: data.clock_anchor_at ? Date.parse(data.clock_anchor_at) : null }
    : null;
  await cacheSet(key, active ?? NONE, 60, false);
  return active;
}

/** Does this bus have an active door display (and is the server set up for displays)? Cached 60 s. */
export async function hasActiveDisplay(busId: number | string): Promise<boolean> {
  if (!displaysConfigured() || !/^\d{1,12}$/.test(String(busId))) return false;
  try {
    return (await activeDisplay(Number(busId))) !== null;
  } catch {
    return false;
  }
}

export async function matchDisplayCode(busId: string, block: number, token: string, nowMs = Date.now()): Promise<DisplayMatch> {
  if (!displaysConfigured() || !/^\d{1,12}$/.test(busId)) return { kind: "none" };
  let display: ActiveDisplay | null;
  try {
    display = await activeDisplay(Number(busId));
  } catch (e) {
    console.error("[bus-display] active display lookup failed:", (e as Error)?.message);
    return { kind: "none" };
  }
  if (!display) return { kind: "none" };
  const expected = Buffer.from(displayToken(busKeyHex(busId, display.keyVersion), busId, block), "utf8");
  const got = Buffer.from(token.toUpperCase(), "utf8");
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return { kind: "none" };
  if (!inStudentWindow(block, nowMs, display.offsetMs)) {
    return { kind: "expired", deltaSec: Math.round((Math.abs(stepsOff(block, nowMs, display.offsetMs)) * STEP_MS) / 1000) };
  }
  return { kind: "valid", display, busId, block };
}

/** After a successful student scan: last scan time, and the clock offset nudged within the drift limit (≤ 1 write a minute). */
export function recordDisplayScan(match: Extract<DisplayMatch, { kind: "valid" }>, nowMs = Date.now()) {
  const run = async () => {
    if (redis) {
      const claimed = await redis.set(`bus-display:learn:${match.display.id}`, 1, { nx: true, ex: 60 });
      if (claimed !== "OK") return;
    }
    const next = learnOffset({ offsetMs: match.display.offsetMs, anchorOffsetMs: match.display.anchorOffsetMs, anchorAtMs: match.display.anchorAtMs, nowMs, seenMs: offsetFromBlock(match.block, nowMs) });
    await db.from("bus_displays").update({ clock_offset_ms: next, last_scan_at: new Date(nowMs).toISOString() }).eq("id", match.display.id).eq("status", "ACTIVE");
    await cacheDel(activeCacheKey(match.busId));
  };
  try {
    waitUntil(run().catch((e) => console.warn("[bus-display] scan record failed:", e?.message)));
  } catch {
    void run().catch(() => {});
  }
}
