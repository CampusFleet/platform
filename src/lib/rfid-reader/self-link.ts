import { db } from "@/lib/supabaseClient";
import { redis } from "@/lib/redis";
import { findRideNow } from "@/lib/boarding/check-in";
import { isRfidLiveForBus } from "@/lib/attendance/server-policy";

/**
 * Student links a new RFID card to themselves (docs/DEVICE_SETUP_SPLIT.md "Student self-link API"). Server-only.
 * The student opens a claim (120 s) for their link bus; the next tap on that bus's reader of a card nobody holds,
 * with its own tap time inside the claim window, is linked by the reader ingest (consumeClaimForTap, then
 * finishClaim). Without Redis nothing is eligible (fail closed).
 *
 * Redis keys:
 *   rfid:link-lock:bus:<busId>          studentId, SET NX, 120 s (one open claim per bus)
 *   rfid:link-claims:bus:<busId>        BusClaim[] of the last 12 min (late reports up to 10 min still link)
 *   rfid:link-claim:student:<studentId> StudentClaim, 15 min
 *   rfid:link-rate:<studentId>          counter, 1 h (3 claims per hour)
 */

export const CLAIM_TTL_S = 120;
export const CLAIMS_LIST_TTL_S = 12 * 60;
export const STUDENT_CLAIM_TTL_S = 15 * 60;
export const RATE_TTL_S = 3600;
export const RATE_MAX = 3;

export const lockKey = (busId: number) => `rfid:link-lock:bus:${busId}`;
export const claimsKey = (busId: number) => `rfid:link-claims:bus:${busId}`;
export const studentKey = (studentId: string) => `rfid:link-claim:student:${studentId}`;
export const rateKey = (studentId: string) => `rfid:link-rate:${studentId}`;

export type ClaimState = "waiting" | "linked" | "expired" | "failed";
export type ClaimReason = "CARD_TAKEN" | "ALREADY_HAS_CARD";

/** One entry of rfid:link-claims:bus:<busId> (times in ms). */
export interface BusClaim {
  studentId: string;
  openedAt: number;
  expiresAt: number;
  used: boolean;
}

/** rfid:link-claim:student:<studentId>. */
export interface StudentClaim {
  busId: number;
  busNumber: string;
  state: ClaimState;
  expiresAt: string;
  reason?: ClaimReason;
}

export interface LinkBus {
  busId: number;
  busNumber: string;
}

export type ClaimView = { state: ClaimState; expiresAt: string; reason?: ClaimReason };

/** GET /api/students/rfid-link body. */
export type LinkStatus = { eligible: false } | { eligible: true; busNumber: string; claim: ClaimView | null };

export type OpenClaimResult =
  | { ok: true; busNumber: string; expiresAt: string }
  | { ok: false; status: 403; code: "NOT_ELIGIBLE"; error: string }
  | { ok: false; status: 409; code: "BUS_BUSY"; error: string }
  | { ok: false; status: 429; code: "RATE_LIMITED"; error: string };

const DAYS = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const istDayName = (nowMs: number) => DAYS[new Date(nowMs + 5.5 * 3600_000).getUTCDay()];

async function busNumberOf(busId: number): Promise<string | null> {
  const { data } = await db.from("buses").select("bus_number").eq("id", busId).maybeSingle();
  return data?.bus_number != null ? String(data.bus_number) : null;
}

/**
 * The bus a student links a card on: the class's allocated bus for today (shift_demands.assigned_bus_id for the
 * IST day of week, not on a day off), else the bus of the ride now. Null when neither exists.
 */
export async function studentLinkBus(studentId: string, nowMs = Date.now()): Promise<LinkBus | null> {
  try {
    const { data: s } = await db.from("students").select("class_id").eq("id", studentId).maybeSingle();
    if (s?.class_id) {
      const { data: d } = await db
        .from("shift_demands")
        .select("assigned_bus_id, is_today_off")
        .eq("class_id", s.class_id)
        .eq("day_of_week", istDayName(nowMs))
        .maybeSingle();
      if (d?.assigned_bus_id != null && !d.is_today_off) {
        const busNumber = await busNumberOf(Number(d.assigned_bus_id));
        if (busNumber) return { busId: Number(d.assigned_bus_id), busNumber };
      }
    }
    const ride = await findRideNow(studentId, new Date(nowMs));
    return ride ? { busId: Number(ride.busId), busNumber: String(ride.busNumber) } : null;
  } catch (e) {
    console.warn("[rfid-link] link bus lookup failed:", (e as Error)?.message);
    return null;
  }
}

/** Eligible = Redis is set up, the student has no card, has a link bus, and RFID is live on it. */
export async function linkEligibility(studentId: string, nowMs = Date.now()): Promise<{ eligible: false } | ({ eligible: true } & LinkBus)> {
  if (!redis) return { eligible: false };
  try {
    const { data: s, error } = await db.from("students").select("rfid_card_id").eq("id", studentId).maybeSingle();
    if (error || !s || s.rfid_card_id) return { eligible: false };
    const bus = await studentLinkBus(studentId, nowMs);
    if (!bus) return { eligible: false };
    if (!(await isRfidLiveForBus(bus.busId))) return { eligible: false };
    return { eligible: true, ...bus };
  } catch {
    return { eligible: false };
  }
}

async function readJson<T>(key: string): Promise<T | null> {
  if (!redis) return null;
  try {
    const v = await redis.get<T | string>(key);
    if (v == null) return null;
    return (typeof v === "string" ? JSON.parse(v) : v) as T;
  } catch {
    return null;
  }
}

async function writeJson(key: string, value: unknown, ttlS: number): Promise<void> {
  if (!redis) return;
  await redis.set(key, JSON.stringify(value), { ex: ttlS });
}

/** Delete the bus lock only when this student holds it. */
async function releaseLock(busId: number, studentId: string): Promise<void> {
  if (!redis) return;
  try {
    const holder = await redis.get<string>(lockKey(busId));
    if (holder != null && String(holder) === studentId) await redis.del(lockKey(busId));
  } catch {
    /* expires within 120 s */
  }
}

function view(c: StudentClaim, nowMs: number): ClaimView {
  const state: ClaimState = c.state === "waiting" && Date.parse(c.expiresAt) <= nowMs ? "expired" : c.state;
  return { state, expiresAt: c.expiresAt, ...(c.reason ? { reason: c.reason } : {}) };
}

/** The student's latest claim (waiting past its end reads as expired), or null. */
export async function claimStatus(studentId: string, nowMs = Date.now()): Promise<ClaimView | null> {
  const c = await readJson<StudentClaim>(studentKey(studentId));
  return c ? view(c, nowMs) : null;
}

/**
 * GET /api/students/rfid-link. A student with a recent claim keeps seeing it (so "linked" and "failed" can be
 * shown after the card is saved); otherwise eligible students get claim null and everyone else { eligible: false }.
 */
export async function linkStatus(studentId: string, nowMs = Date.now()): Promise<LinkStatus> {
  const c = await readJson<StudentClaim>(studentKey(studentId));
  if (c) return { eligible: true, busNumber: c.busNumber, claim: view(c, nowMs) };
  const e = await linkEligibility(studentId, nowMs);
  return e.eligible ? { eligible: true, busNumber: e.busNumber, claim: null } : { eligible: false };
}

/** POST /api/students/rfid-link: open a 120 s claim on the student's link bus. */
export async function openClaim(studentId: string, nowMs = Date.now()): Promise<OpenClaimResult> {
  const e = await linkEligibility(studentId, nowMs);
  if (!e.eligible || !redis) return { ok: false, status: 403, code: "NOT_ELIGIBLE", error: "Linking a card is not available for you right now." };
  const current = await readJson<StudentClaim>(studentKey(studentId));
  if (current && current.state === "waiting" && Date.parse(current.expiresAt) > nowMs && current.busId === e.busId) {
    return { ok: true, busNumber: current.busNumber, expiresAt: current.expiresAt };
  }
  try {
    const used = Number((await redis.get<number | string>(rateKey(studentId))) ?? 0);
    if (used >= RATE_MAX) return { ok: false, status: 429, code: "RATE_LIMITED", error: "Too many tries. Try again in an hour." };
    const locked = await redis.set(lockKey(e.busId), studentId, { nx: true, ex: CLAIM_TTL_S });
    if (locked !== "OK") return { ok: false, status: 409, code: "BUS_BUSY", error: `Another student is linking a card on Bus ${e.busNumber}. Try again in 2 minutes.` };
    const count = await redis.incr(rateKey(studentId));
    if (count === 1) await redis.expire(rateKey(studentId), RATE_TTL_S);
    if (count > RATE_MAX) {
      await releaseLock(e.busId, studentId);
      return { ok: false, status: 429, code: "RATE_LIMITED", error: "Too many tries. Try again in an hour." };
    }
    // A new claim replaces the student's earlier open one (one per student).
    if (current && current.state === "waiting") await dropBusClaim(current.busId, studentId, nowMs);
    const expiresAtMs = nowMs + CLAIM_TTL_S * 1000;
    const list = (await readJson<BusClaim[]>(claimsKey(e.busId))) || [];
    const fresh = list.filter((c) => c.expiresAt > nowMs - CLAIMS_LIST_TTL_S * 1000);
    fresh.push({ studentId, openedAt: nowMs, expiresAt: expiresAtMs, used: false });
    await writeJson(claimsKey(e.busId), fresh, CLAIMS_LIST_TTL_S);
    const expiresAt = new Date(expiresAtMs).toISOString();
    await writeJson(studentKey(studentId), { busId: e.busId, busNumber: e.busNumber, state: "waiting", expiresAt } satisfies StudentClaim, STUDENT_CLAIM_TTL_S);
    return { ok: true, busNumber: e.busNumber, expiresAt };
  } catch (err) {
    console.warn("[rfid-link] open claim failed:", (err as Error)?.message);
    return { ok: false, status: 403, code: "NOT_ELIGIBLE", error: "Linking a card is not available for you right now." };
  }
}

/** Remove the student's unused claims from the bus list (taps after this no longer link). */
async function dropBusClaim(busId: number, studentId: string, nowMs: number): Promise<void> {
  const list = await readJson<BusClaim[]>(claimsKey(busId));
  if (!list) return;
  const next = list.filter((c) => c.used || c.studentId !== studentId || c.expiresAt <= nowMs - CLAIMS_LIST_TTL_S * 1000);
  if (next.length !== list.length) await writeJson(claimsKey(busId), next, CLAIMS_LIST_TTL_S);
  await releaseLock(busId, studentId);
}

/** DELETE /api/students/rfid-link: cancel the student's open claim. True when one was open. */
export async function cancelClaim(studentId: string, nowMs = Date.now()): Promise<boolean> {
  if (!redis) return false;
  const c = await readJson<StudentClaim>(studentKey(studentId));
  if (!c || c.state !== "waiting") return false;
  try {
    await dropBusClaim(c.busId, studentId, nowMs);
    await redis.del(studentKey(studentId));
    return true;
  } catch {
    return false;
  }
}

/**
 * Reader ingest: the claim on this bus whose window [openedAt, expiresAt] holds the tap's own time, marked used
 * (a claim links at most one card). Null when there is none. `cardUid` is for the log line only.
 */
export async function consumeClaimForTap(busId: number, cardUid: string, tapAt: number): Promise<{ studentId: string } | null> {
  if (!redis) return null;
  const list = await readJson<BusClaim[]>(claimsKey(busId));
  if (!list?.length) return null;
  const hit = list.find((c) => !c.used && tapAt >= c.openedAt && tapAt <= c.expiresAt);
  if (!hit) return null;
  hit.used = true;
  try {
    await writeJson(claimsKey(busId), list, CLAIMS_LIST_TTL_S);
  } catch (e) {
    console.warn(`[rfid-link] could not mark claim used (card ${cardUid}):`, (e as Error)?.message);
    return null;
  }
  return { studentId: hit.studentId };
}

/** Reader ingest: record how the claim ended (student status for 15 min) and free the bus for the next student. */
export async function finishClaim(studentId: string, busId: number, outcome: { state: "linked" } | { state: "failed"; reason: ClaimReason }): Promise<void> {
  if (!redis) return;
  try {
    const c = await readJson<StudentClaim>(studentKey(studentId));
    const busNumber = c?.busNumber ?? (await busNumberOf(busId)) ?? String(busId);
    const next: StudentClaim = {
      busId,
      busNumber,
      state: outcome.state,
      expiresAt: c?.expiresAt ?? new Date().toISOString(),
      ...(outcome.state === "failed" ? { reason: outcome.reason } : {}),
    };
    await writeJson(studentKey(studentId), next, STUDENT_CLAIM_TTL_S);
  } catch (e) {
    console.warn("[rfid-link] finish claim failed:", (e as Error)?.message);
  }
  await releaseLock(busId, studentId);
}
