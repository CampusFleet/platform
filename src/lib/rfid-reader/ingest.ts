import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheSet } from "@/lib/redis";
import { touchDevice, type GateDevice } from "@/lib/gate/device-auth";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { rfidOnForBus } from "@/lib/attendance/locks";
import { findRideNow, markBoardedOnce, type RideNow } from "@/lib/boarding/check-in";
import { getTodayIST } from "@/lib/time-manager";
import { recordUnknownCard } from "./cards";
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
  const holder = ctx.holders.get(tap.uid)!;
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
    return "WRONG_BUS";
  }
  if (ride.status === "BOARDED") {
    await liveTap(ctx.bus.id, holder, tap.uid, ride.seatNumber, at, true, ctx.nowMs);
    return "ALREADY";
  }
  const r = await markBoardedOnce({ kind: "rfid", studentId: holder.id, userId: holder.userId ?? "", ride, at });
  await liveTap(ctx.bus.id, holder, tap.uid, r.seatNumber, at, r.alreadyBoarded, ctx.nowMs);
  return r.alreadyBoarded ? "ALREADY" : "BOARDED";
}
