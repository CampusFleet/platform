import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheSet } from "@/lib/redis";
import { touchDevice, type GateDevice } from "@/lib/gate/device-auth";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { rfidOnForBus } from "@/lib/attendance/locks";
import { findRideNow, markBoardedOnce, type RideNow } from "@/lib/boarding/check-in";
import { getTodayIST } from "@/lib/time-manager";
import { assignCard, recordUnknownCard, SELF_LINK_ACTION } from "./cards";
import { consumeClaimForTap, finishClaim } from "./self-link";
import { writeAudit } from "@/lib/audit/log";
import { notifyUsers } from "@/lib/notifications/notify";
import { addFlag } from "@/lib/trust/flags";
import type { ReaderReport, ReaderReportResponse, TapOutcome } from "./shared/api-types";

/**
 * Reports from RFID readers (POST /api/telematics/rfid, signed by the reader; docs/PROTOCOL.md "Reader reports").
 * The bus comes from the verified reader, never from the body. A tap marks the student on board only when RFID is on
 * for this bus and the student's own booking for the shift at the tap time is on this bus (docs/BOARDING_LAYERS.md):
 * no walk-on bookings, and a tap on another bus is kept as a WRONG_BUS_TAP record for staff.
 */

export const TAP_MAX_AGE_MS = 12 * 3600_000;
export const TAP_MAX_FUTURE_MS = 2 * 60_000;
export const TAPS_PER_REPORT = 20;
/** Taps newer than this update the crew's "last tap" line (telematics:rfid:latest:<bus>). */
const LIVE_TAP_MS = 2 * 60_000;
/** A second tap this soon after the card's own boarding tap is a double tap, not a repeat (no trust incident). */
export const REPEAT_TAP_GRACE_MS = 30_000;

export const readerReportSchema = z.object({
  firmware: z
    .string()
    .max(31)
    .regex(/^[0-9A-Za-z .-]*$/)
    .optional(),
  uptimeS: z.number().int().nonnegative().max(10 * 365 * 86400).optional(),
  rssi: z.number().int().min(-127).max(0).optional(),
  queueDepth: z.number().int().nonnegative().max(1000).optional(),
  readerOk: z.boolean().optional(),
  taps: z
    .array(
      z.object({
        seq: z.number().int().min(0).max(0xffffffff),
        uid: z.string().regex(/^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/),
        at: z.number().int().nonnegative(),
      })
    )
    .max(TAPS_PER_REPORT)
    .default([]),
});

interface CardHolder {
  id: string;
  userId: string | null;
  fullName: string;
  studentIdCode: string | null;
  suspended: boolean;
}

/** The student holding this card, null when nobody (or more than one account) has it. */
async function holderOf(uid: string): Promise<CardHolder | null> {
  const { data } = await db.from("students").select("id, user_id, full_name, student_id_code, transport_access_suspended").eq("rfid_card_id", uid).limit(5);
  const rows = data || [];
  const accounts = new Set(rows.map((r) => r.user_id || r.id));
  if (accounts.size !== 1) {
    if (accounts.size > 1) console.warn(`[rfid] card held by ${accounts.size} accounts; treated as unknown`);
    return null;
  }
  const s = rows[0];
  return { id: s.id, userId: s.user_id, fullName: s.full_name || "Student", studentIdCode: s.student_id_code ?? null, suspended: Boolean(s.transport_access_suspended) };
}

async function recordWrongBus(holder: CardHolder, ride: RideNow, bus: { id: number; number: string }, uid: string, at: Date) {
  // One audit row per student, bus and day (docs/BOARDING_LAYERS.md: staff see who sat on the wrong bus).
  await db.from("attendance_records").upsert(
    {
      id: `att-rfid-wrongbus-${bus.id}-${holder.id}-${getTodayIST(at)}`,
      student_id: holder.id,
      bus_id: bus.id,
      trip_id: null,
      reservation_id: ride.bookingId,
      method: "RFID_VERIFIED",
      status: "WRONG_BUS_TAP",
      verified_by: `RFID reader · Bus ${bus.number} (booked on Bus ${ride.busNumber})`,
      timestamp: at.toISOString(),
      lock_status: "LOCKED",
      rfid_card_id: uid,
    },
    { onConflict: "id", ignoreDuplicates: true }
  );
}

/**
 * Student self-link (docs/DEVICE_SETUP_SPLIT.md): a card nobody holds, tapped while a student's claim on this bus
 * was open (the tap's own time), is given to that student with assign_rfid_card(force = false). Returns the new
 * holder, or null (no claim, card taken, save failed) so the tap carries on as an unknown card.
 */
async function selfLink(uid: string, bus: { id: number; number: string; campusId: string | null }, at: Date): Promise<CardHolder | null> {
  const claim = await consumeClaimForTap(bus.id, uid, at.getTime());
  if (!claim) return null;
  const { data: s } = await db.from("students").select("id, user_id, full_name, student_id_code, rfid_card_id, transport_access_suspended").eq("id", claim.studentId).maybeSingle();
  if (!s) {
    await finishClaim(claim.studentId, bus.id, { state: "failed", reason: "CARD_TAKEN" });
    return null;
  }
  if (s.rfid_card_id) {
    await finishClaim(s.id, bus.id, { state: "failed", reason: "ALREADY_HAS_CARD" });
    return null;
  }
  const session = { userId: s.user_id ?? "", role: "student", fullName: s.full_name ?? undefined };
  const r = await assignCard(session, { studentId: s.id, rfidCardId: uid });
  if (!r.ok) {
    // CONFLICT (another student holds it) and any other refusal end the claim; the tap stays an unknown card.
    await finishClaim(s.id, bus.id, { state: "failed", reason: "CARD_TAKEN" });
    return null;
  }
  await finishClaim(s.id, bus.id, { state: "linked" });
  const name = s.full_name || "Student";
  await writeAudit(
    { userId: s.user_id ?? null, role: "student", name },
    { action: SELF_LINK_ACTION, entity: "Student", entityId: s.id, newValue: { studentId: s.id, rfidCardId: uid, busId: bus.id, busNumber: bus.number, tappedAt: at.toISOString(), linkedBy: "student" } }
  ).catch(() => false);
  if (bus.campusId) {
    const { data: engineers } = await db.from("users").select("id").eq("role", "transport_engineer").eq("campus_id", bus.campusId);
    await notifyUsers(
      (engineers || []).map((u) => u.id),
      {
        type: "RFID_SELF_LINK",
        title: "Card linked by student",
        message: `${name}${s.student_id_code ? ` (${s.student_id_code})` : ""} linked card ${uid} on Bus ${bus.number}.`,
        url: "/engineer/rfid",
      }
    ).catch(() => ({ inserted: 0 }));
  }
  return { id: s.id, userId: s.user_id, fullName: name, studentIdCode: s.student_id_code ?? null, suspended: Boolean(s.transport_access_suspended) };
}

/**
 * Trust incident RFID_REPEAT_TAP (docs/STUDENT_TRUST.md): the card was used again on a trip it already boarded with
 * RFID. Boarding by another method (GPS, QR) followed by one tap is not a repeat. Best effort: never throws.
 */
async function flagRepeatTap(holder: CardHolder, ride: RideNow, bus: { id: number; number: string; campusId: string | null }, uid: string, seatNumber: string | null, at: Date) {
  try {
    const { data } = await db.from("bus_reservations").select("boarded_at, unlocked_by").eq("id", ride.bookingId).maybeSingle();
    if (data && data.unlocked_by && data.unlocked_by !== "RFID_VERIFIED") return;
    const firstMs = data?.boarded_at ? Date.parse(data.boarded_at) : NaN;
    if (Number.isFinite(firstMs) && at.getTime() - firstMs >= 0 && at.getTime() - firstMs < REPEAT_TAP_GRACE_MS) return;
    await addFlag({
      studentId: holder.id,
      kind: "RFID_REPEAT_TAP",
      busId: bus.id,
      bookingId: ride.bookingId,
      campusId: bus.campusId,
      bump: true,
      details: { firstTapAt: data?.boarded_at ?? null, tapAt: at.toISOString(), busNumber: bus.number, seatNumber, rfidCardId: uid },
    });
  } catch (e) {
    console.warn("[rfid] repeat-tap flag failed:", (e as Error).message);
  }
}

async function liveTap(busId: number, holder: CardHolder, uid: string, seatNumber: string | null, at: Date, alreadyBoarded: boolean, nowMs: number) {
  if (nowMs - at.getTime() > LIVE_TAP_MS) return;
  await cacheSet(
    `telematics:rfid:latest:${busId}`,
    { studentId: holder.id, studentName: holder.fullName, studentIdCode: holder.studentIdCode, seatNumber, rfidCardId: uid, timestamp: at.toISOString(), alreadyBoarded },
    300
  ).catch(() => false);
}

export async function handleReaderReport(device: GateDevice, report: ReaderReport, meta: { ip?: string | null } = {}, nowMs = Date.now()): Promise<ReaderReportResponse> {
  const nowIso = new Date(nowMs).toISOString();
  await touchDevice(device.id, {
    health: { rssi: report.rssi ?? null, queueDepth: report.queueDepth ?? null, readerOk: report.readerOk ?? null, uptimeS: report.uptimeS ?? null, reportedAt: nowIso },
    ...(report.firmware ? { firmware_version: report.firmware } : {}),
    ...(meta.ip ? { last_ip: meta.ip } : {}),
  });
  const busId = device.bus_id != null ? Number(device.bus_id) : null;
  const { data: bus } = busId ? await db.from("buses").select("id, bus_number, campus_id").eq("id", busId).maybeSingle() : { data: null };
  if (!bus) {
    // Reader without a bus (the bus was deleted): nothing can be marked.
    return { success: true, serverTime: nowMs, busNumber: null, results: report.taps.map((t) => ({ seq: t.seq, outcome: "OFF" as TapOutcome })) };
  }
  const busNumber = String(bus.bus_number);
  const policy = await getAttendancePolicy({ busId: bus.id });
  const rfidOn = policy ? rfidOnForBus(policy.locks, bus.id) : true;
  const holders = new Map<string, CardHolder | null>();
  const results: ReaderReportResponse["results"] = [];

  for (const tap of [...report.taps].sort((a, b) => a.at - b.at)) {
    let outcome: TapOutcome;
    try {
      outcome = await handleTap(tap, { bus: { id: bus.id, number: busNumber, campusId: bus.campus_id ?? null }, rfidOn, holders, nowMs });
    } catch (e) {
      console.error("[rfid] tap failed:", (e as Error).message);
      outcome = "ERROR";
    }
    results.push({ seq: tap.seq, outcome });
  }
  return { success: true, serverTime: nowMs, busNumber, results };
}

async function handleTap(
  tap: { seq: number; uid: string; at: number },
  ctx: { bus: { id: number; number: string; campusId: string | null }; rfidOn: boolean; holders: Map<string, CardHolder | null>; nowMs: number }
): Promise<TapOutcome> {
  if (tap.at > ctx.nowMs + TAP_MAX_FUTURE_MS || tap.at < ctx.nowMs - TAP_MAX_AGE_MS) return "STALE";
  const at = new Date(tap.at);
  if (!ctx.holders.has(tap.uid)) ctx.holders.set(tap.uid, await holderOf(tap.uid));
  let holder: CardHolder | null = ctx.holders.get(tap.uid) ?? null;
  if (!holder && ctx.rfidOn) {
    // Only while RFID is live on this bus (the reader is installed: the tap came from it).
    holder = await selfLink(tap.uid, ctx.bus, at);
    if (holder) ctx.holders.set(tap.uid, holder);
  }
  if (!holder) {
    // Listed for the engineer portal's Cards tab, also while RFID is off (cards are given out before switching on).
    await recordUnknownCard(ctx.bus.campusId, { rfidCardId: tap.uid, busNumber: ctx.bus.number, scannedAt: at.toISOString() });
    return ctx.rfidOn ? "UNKNOWN_CARD" : "OFF";
  }
  if (!ctx.rfidOn) return "OFF";
  if (holder.suspended) return "SUSPENDED";
  const ride = await findRideNow(holder.id, at);
  if (!ride) return "NO_RIDE";
  if (Number(ride.busId) !== ctx.bus.id) {
    await recordWrongBus(holder, ride, ctx.bus, tap.uid, at);
    await addFlag({
      studentId: holder.id,
      kind: "WRONG_BUS",
      busId: ctx.bus.id,
      bookingId: ride.bookingId,
      campusId: ctx.bus.campusId,
      bump: true,
      details: { source: "rfid", tapAt: at.toISOString(), busNumber: ctx.bus.number, bookedBusNumber: ride.busNumber, rfidCardId: tap.uid },
    }).catch(() => null);
    return "WRONG_BUS";
  }
  if (ride.status === "BOARDED") {
    await liveTap(ctx.bus.id, holder, tap.uid, ride.seatNumber, at, true, ctx.nowMs);
    await flagRepeatTap(holder, ride, ctx.bus, tap.uid, ride.seatNumber, at);
    return "ALREADY";
  }
  const r = await markBoardedOnce({ kind: "rfid", studentId: holder.id, userId: holder.userId ?? "", ride, at });
  await liveTap(ctx.bus.id, holder, tap.uid, r.seatNumber, at, r.alreadyBoarded, ctx.nowMs);
  if (r.alreadyBoarded) await flagRepeatTap(holder, ride, ctx.bus, tap.uid, r.seatNumber, at);
  return r.alreadyBoarded ? "ALREADY" : "BOARDED";
}
