import { randomUUID } from "crypto";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { ringUsers } from "@/lib/push/ring";
import { writeAudit } from "@/lib/audit/log";
import { COMMUTER_ROLES, studentRecipientUserIds } from "@/lib/notifications/recipients";
import { getCurrentMinutesIST, getTodayIST, timeStringToMinutes } from "@/lib/time-manager";
import {
  COMING_ETA_MS,
  ROLL_CALL_MAX_ROUNDS,
  canRemind,
  clampRollCallMinutes,
  inAutoStartWindow,
  isBusCameraVerification,
  isCheckedIn,
  judgeInBusLocation,
  remindTargets,
  selectRecipients,
  shouldAutoRemind,
  tallyRollCall,
  type BusFix,
  type ReservationLite,
  type RollCallAnswer,
  type RollCallTally,
  type StudentAnswer,
  type TallyRow,
} from "./roll-call-rules";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { campusOfBus } from "@/lib/settings/campus-of";

/**
 * Pre-departure roll call (server-only). Tables roll_calls + roll_call_answers and RPC roll_call_answer
 * (migration 20261209_roll_calls; not in database.types yet, so queries are cast).
 * - startRollCall: everyone on the trip's list is asked "Are you in the bus?" (notifyUsers: in-app row + Web Push).
 * - remindRollCall: one reminder (round 2) to "No reply" and "Coming".
 * - answerRollCall: a student answers their own row.
 * - getRollCallTally: counts and names per answer for the crew, with "far away" and head-count warnings.
 * - runRollCallTick: called every minute from /api/cron/mdvr-poll (auto start N min before, auto remind at 2 min, auto close).
 * Students only ever see bus number, shift, route and departure time, never trip ids.
 */
const db = supabaseAdmin as any;

export interface RollCallActor {
  userId: string | null;
  role: string;
  name: string;
}
export const SYSTEM_ACTOR: RollCallActor = { userId: null, role: "system", name: "Automatic roll call" };

export class RollCallError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}
export const isRollCallError = (e: unknown): e is RollCallError => e instanceof RollCallError;

export interface RollCallRow {
  id: string;
  trip_id: string;
  bus_id: number | null;
  started_by: string | null;
  started_at: string;
  closes_at: string | null;
  closed_at: string | null;
  round: number;
  status: "ACTIVE" | "CLOSED";
}

interface TripInfo {
  id: string;
  busId: number | null;
  busNumber: number | string | null;
  shiftId: string | null;
  shiftName: string | null;
  startTime: string | null; // "HH:MM"
  routeName: string | null;
  tripDate: string | null;
  status: string;
  conductorId?: string | null;
}

/** Roll call stays open until 15 min after departure (or 20 min after start when the departure is unknown/passed). */
const CLOSE_AFTER_DEPARTURE_MS = 15 * 60_000;
const CLOSE_FALLBACK_MS = 20 * 60_000;

const ACTIVE_LIST_KEY = "rollcall:active-list";
const ACTIVE_LIST_TTL_S = 10;
const TRIP_INFO_TTL_S = 60;
const STUDENT_VIEW_TTL_S = 15;
const activeListInflight = new Map<string, Promise<ActiveRollCallLite[]>>();
const tripInfoInflight = new Map<string, Promise<TripInfo | null>>();

interface ActiveRollCallLite {
  id: string;
  trip_id: string;
  round: number;
  closes_at: string | null;
  started_at: string | null;
}

type CachedStudentRollCall = {
  view: StudentRollCallView | null;
  /** Active roll call IDs that were already checked when view === null (immune to clock skew). */
  seenIds?: string[];
};

const safeCacheGet = <T>(key: string) => Promise.resolve(cacheGet<T>(key)).catch(() => null);
const safeCacheSet = (key: string, value: unknown, ttl: number) => Promise.resolve(cacheSet(key, value, ttl)).catch(() => false);
const safeCacheDel = (key: string) => Promise.resolve(cacheDel(key)).catch(() => false);

export const invalidateActiveRollCalls = () => safeCacheDel(ACTIVE_LIST_KEY);
export const invalidateStudentRollCall = (studentId: string) => safeCacheDel(`rollcall:student:${studentId}`);

export function formatClock12(hhmm: string | null | undefined): string | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

function departureMs(trip: TripInfo): number | null {
  if (!trip.startTime || !trip.tripDate) return null;
  const t = Date.parse(`${trip.tripDate}T${trip.startTime}:00+05:30`);
  return Number.isFinite(t) ? t : null;
}

async function loadTrip(tripId: string): Promise<TripInfo | null> {
  const { data } = await db
    .from("trips")
    .select("id, bus_id, shift_id, trip_date, status, conductor_id, bus:buses(bus_number), shift:shifts(name, start_time), route:routes(name)")
    .eq("id", tripId)
    .maybeSingle();
  if (!data) return null;
  return {
    id: String(data.id),
    busId: data.bus_id != null ? Number(data.bus_id) : null,
    busNumber: data.bus?.bus_number ?? null,
    shiftId: data.shift_id ?? null,
    shiftName: data.shift?.name ?? null,
    startTime: data.shift?.start_time ? String(data.shift.start_time).slice(0, 5) : null,
    routeName: data.route?.name ?? null,
    conductorId: data.conductor_id ?? null,
    tripDate: data.trip_date ?? null,
    status: data.status || "SCHEDULED",
  };
}

/** Shared non-personal trip display cache (60 s + singleflight) for student roll-call reads only. */
async function loadTripPublicCached(tripId: string): Promise<TripInfo | null> {
  const key = `rollcall:trip-info:${tripId}`;
  const cached = await safeCacheGet<{ found: true; data: TripInfo } | { found: false }>(key);
  if (cached && typeof cached === "object" && "found" in cached) return cached.found ? cached.data : null;
  const pending = tripInfoInflight.get(tripId);
  if (pending) return pending;
  const task = loadTrip(tripId)
    .then(async (info) => {
      await safeCacheSet(key, info ? { found: true, data: info } : { found: false }, info ? TRIP_INFO_TTL_S : 15);
      return info;
    })
    .finally(() => {
      tripInfoInflight.delete(tripId);
    });
  tripInfoInflight.set(tripId, task);
  return task;
}

/** Shared list of ACTIVE roll calls across all buses (non-personal metadata only; 10 s + singleflight). */
async function loadActiveRollCallsCached(): Promise<ActiveRollCallLite[]> {
  const cached = await safeCacheGet<ActiveRollCallLite[]>(ACTIVE_LIST_KEY);
  if (Array.isArray(cached)) return cached;
  const pending = activeListInflight.get(ACTIVE_LIST_KEY);
  if (pending) return pending;
  const task = (async () => {
    const { data } = await db.from("roll_calls").select("id, trip_id, round, closes_at, started_at").eq("status", "ACTIVE");
    const rows = ((data || []) as any[]).map((r) => ({
      id: String(r.id),
      trip_id: String(r.trip_id),
      round: Number(r.round) || 1,
      closes_at: r.closes_at ?? null,
      started_at: r.started_at ?? null,
    }));
    await safeCacheSet(ACTIVE_LIST_KEY, rows, ACTIVE_LIST_TTL_S);
    return rows;
  })().finally(() => {
    activeListInflight.delete(ACTIVE_LIST_KEY);
  });
  activeListInflight.set(ACTIVE_LIST_KEY, task);
  return task;
}

const busLabel = (t: TripInfo) => (t.busNumber != null ? `Bus ${t.busNumber}` : "Your bus");

/** Reservations on this trip, plus same shift + date + bus rows that have no trip id yet. */
async function loadTripReservations(trip: TripInfo): Promise<(ReservationLite & { id: string })[]> {
  const cols = "id, student_id, status, roaming_status, trip_id";
  const [{ data: onTrip }, loose] = await Promise.all([
    db.from("bus_reservations").select(cols).eq("trip_id", trip.id),
    trip.shiftId && trip.tripDate && trip.busId != null
      ? db
          .from("bus_reservations")
          .select(cols)
          .is("trip_id", null)
          .eq("shift_id", trip.shiftId)
          .eq("reservation_date", trip.tripDate)
          .eq("bus_id", trip.busId)
      : Promise.resolve({ data: [] }),
  ]);
  return [...(onTrip || []), ...((loose as any)?.data || [])].map((r: any) => ({
    id: String(r.id),
    studentId: String(r.student_id),
    status: r.status,
    roamingStatus: r.roaming_status,
    onTrip: r.trip_id != null,
  }));
}

async function busCameraConfirmed(tripId: string): Promise<Set<string>> {
  const { data } = await db
    .from("attendance_records")
    .select("student_id, verified_by")
    .eq("trip_id", tripId)
    .eq("status", "BOARDED")
    .ilike("verified_by", "Bus camera%");
  return new Set(((data || []) as any[]).filter((a) => isBusCameraVerification(a.verified_by)).map((a) => String(a.student_id)));
}

/** students.id → users.id of commuter accounts only (staff accounts that also have a students row are left out). */
async function userIdsForStudents(studentIds: string[]): Promise<string[]> {
  return studentRecipientUserIds(studentIds, COMMUTER_ROLES);
}
async function notifyStudents(studentIds: string[], trip: TripInfo, rollCallId: string, reminder: boolean) {
  const userIds = await userIdsForStudents(studentIds);
  if (!userIds.length) return { notified: 0, inserted: 0 };
  const when = formatClock12(trip.startTime);
  const title = reminder ? `Reminder: ${busLabel(trip)} is leaving` : `${busLabel(trip)} leaves${when ? ` at ${when}` : " soon"}`;
  const body = reminder
    ? "We still need your answer. Are you in the bus?"
    : "Roll call: are you in the bus? Tap to answer so the bus does not wait for nobody.";
  // For the app's call screen: who is calling and from which bus (the app speaks it). No trip id (rider rule).
  const conductorName = trip.conductorId
    ? ((await db.from("staff").select("full_name").eq("id", trip.conductorId).maybeSingle()).data as { full_name?: string | null } | null)?.full_name ?? null
    : null;
  const url = `/portal?rollcall=${encodeURIComponent(rollCallId)}`;
  // Call-style: rings again every 30 s (up to 3 rings) until the student answers. Tag per trip: a reminder
  // replaces the first call.
  const { inserted } = await ringUsers(
    userIds,
    {
    title,
    message: body,
    url,
    type: "ROLL_CALL",
    tag: `rollcall-${trip.id}`,
    push: {
      actions: [
        { action: "in_bus", title: "I'm in the bus" },
        { action: "coming", title: "Coming, 2 min" },
        { action: "not_coming", title: "Not coming today" },
      ],
      data: {
        kind: "ROLL_CALL",
        rollCallId,
        ...(trip.busNumber != null ? { busNumber: String(trip.busNumber) } : {}),
        ...(trip.shiftName ? { shiftName: trip.shiftName } : {}),
        ...(when ? { departs: when } : {}),
        ...(conductorName ? { callerName: conductorName } : {}),
        ...(reminder ? { reminder: "1" } : {}),
      },
    },
    },
    // Still ringing: students who have not answered at all yet.
    async (ids) => {
      const { data } = await db.from("roll_call_answers").select("student_id").eq("roll_call_id", rollCallId).in("student_id", studentIds).eq("answer", "NO_REPLY");
      const waiting = new Set(await userIdsForStudents(((data as { student_id: string }[]) || []).map((r) => r.student_id)));
      return ids.filter((id) => waiting.has(id));
    }
  );
  return { notified: userIds.length, inserted };
}

async function audit(actor: RollCallActor, action: string, tripId: string, reason: string, value: Record<string, unknown>) {
  await writeAudit(actor, { action, entity: "Trip", entityId: tripId, reason, newValue: value });
}

export async function getActiveRollCall(tripId: string): Promise<RollCallRow | null> {
  const { data } = await db.from("roll_calls").select("*").eq("trip_id", tripId).eq("status", "ACTIVE").maybeSingle();
  return data ?? null;
}

async function getLatestRollCall(tripId: string): Promise<RollCallRow | null> {
  const active = await getActiveRollCall(tripId);
  if (active) return active;
  const { data } = await db.from("roll_calls").select("*").eq("trip_id", tripId).order("started_at", { ascending: false }).limit(1).maybeSingle();
  return data ?? null;
}

export interface StartResult {
  rollCall: RollCallRow;
  created: boolean;
  recipients: number;
  preAnswered: number;
  notified: number;
  inserted: number;
}

/** Start the roll call for a trip (idempotent: an ACTIVE one is returned as is). */
export async function startRollCall(tripId: string, actor: RollCallActor): Promise<StartResult> {
  const trip = await loadTrip(tripId);
  if (!trip) throw new RollCallError("Trip not found.", 404, "NOT_FOUND");
  if (trip.status === "COMPLETED" || trip.status === "CANCELLED") throw new RollCallError("This run has ended.", 409, "TRIP_ENDED");

  const existing = await getActiveRollCall(trip.id);
  if (existing) return { rollCall: existing, created: false, recipients: 0, preAnswered: 0, notified: 0, inserted: 0 };

  const now = Date.now();
  const dep = departureMs(trip);
  const closesAt = new Date(dep && dep > now ? dep + CLOSE_AFTER_DEPARTURE_MS : now + CLOSE_FALLBACK_MS).toISOString();
  const row = {
    id: `rc_${randomUUID().replace(/-/g, "")}`,
    trip_id: trip.id,
    bus_id: trip.busId,
    started_by: actor.name,
    started_at: new Date(now).toISOString(),
    closes_at: closesAt,
    round: 1,
    status: "ACTIVE",
  };
  const { data: inserted, error } = await db.from("roll_calls").insert(row).select("*").single();
  if (error) {
    // Someone else started it a moment ago (one ACTIVE per trip).
    if (error.code === "23505") {
      const again = await getActiveRollCall(trip.id);
      if (again) return { rollCall: again, created: false, recipients: 0, preAnswered: 0, notified: 0, inserted: 0 };
    }
    throw new RollCallError("Could not start the roll call.", 500, "DB_ERROR");
  }

  const [reservations, camera] = await Promise.all([loadTripReservations(trip), busCameraConfirmed(trip.id)]);
  const recipients = selectRecipients(reservations, camera);
  const at = new Date(now).toISOString();
  if (recipients.length) {
    const { error: aErr } = await db.from("roll_call_answers").insert(
      recipients.map((r) => ({
        roll_call_id: inserted.id,
        student_id: r.studentId,
        answer: r.answer,
        answered_at: r.answer === "IN_BUS" ? at : null,
        source: r.source,
      }))
    );
    if (aErr) console.warn("[roll-call] answers:", aErr.message);
  }
  const ask = recipients.filter((r) => r.answer === "NO_REPLY").map((r) => r.studentId);
  await invalidateActiveRollCalls();
  const sent = await notifyStudents(ask, trip, inserted.id, false);
  await audit(actor, "ROLL_CALL_STARTED", trip.id, `Roll call started on ${busLabel(trip)} for ${recipients.length} students.`, {
    rollCallId: inserted.id,
    recipients: recipients.length,
    preAnswered: recipients.length - ask.length,
  });
  return { rollCall: inserted, created: true, recipients: recipients.length, preAnswered: recipients.length - ask.length, ...sent };
}

export interface RemindResult {
  rollCall: RollCallRow;
  reminded: number;
  notified: number;
}

/** Round 2: remind "No reply" and "Coming". At most ROLL_CALL_MAX_ROUNDS rounds per roll call. */
export async function remindRollCall(tripId: string, actor: RollCallActor): Promise<RemindResult> {
  const rc = await getActiveRollCall(tripId);
  if (!rc) throw new RollCallError("No roll call is open for this run.", 404, "NO_ROLL_CALL");
  if (!canRemind(rc.round)) throw new RollCallError(`Already reminded. A roll call has ${ROLL_CALL_MAX_ROUNDS} rounds at most.`, 409, "MAX_ROUNDS");
  // Conditional update: two reminders at the same moment send only one.
  const { data: bumped } = await db
    .from("roll_calls")
    .update({ round: rc.round + 1 })
    .eq("id", rc.id)
    .eq("round", rc.round)
    .eq("status", "ACTIVE")
    .select("*")
    .maybeSingle();
  if (!bumped) throw new RollCallError("Already reminded.", 409, "MAX_ROUNDS");
  await invalidateActiveRollCalls();
  const { data: answers } = await db.from("roll_call_answers").select("student_id, answer").eq("roll_call_id", rc.id);
  const targets = remindTargets(((answers || []) as any[]).map((a) => ({ studentId: String(a.student_id), answer: a.answer as RollCallAnswer })));
  const trip = await loadTrip(tripId);
  const sent = trip ? await notifyStudents(targets, trip, rc.id, true) : { notified: 0, inserted: 0 };
  await audit(actor, "ROLL_CALL_REMINDED", tripId, `Roll call reminder sent to ${targets.length} students.`, { rollCallId: rc.id, round: bumped.round });
  return { rollCall: bumped, reminded: targets.length, notified: sent.notified };
}

export async function closeRollCall(tripId: string, actor: RollCallActor): Promise<RollCallRow | null> {
  const { data } = await db
    .from("roll_calls")
    .update({ status: "CLOSED", closed_at: new Date().toISOString() })
    .eq("trip_id", tripId)
    .eq("status", "ACTIVE")
    .select("*")
    .maybeSingle();
  if (data) {
    await invalidateActiveRollCalls();
    await audit(actor, "ROLL_CALL_CLOSED", tripId, `Roll call closed by ${actor.name}.`, { rollCallId: data.id });
  }
  return data ?? null;
}

// ── Student side ─────────────────────────────────────────────────────────────

async function latestBusFix(busId: number | null): Promise<BusFix | null> {
  if (busId == null) return null;
  const loc = await cacheGet<any>(`telematics:bus:${busId}`).catch(() => null);
  if (loc && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
    return { latitude: Number(loc.latitude), longitude: Number(loc.longitude), at: loc.timestamp || null };
  }
  const { data } = await db.from("mdvr_device_config").select("last_latitude, last_longitude, last_gps_at").eq("bus_id", busId).maybeSingle();
  if (data?.last_latitude != null && data?.last_longitude != null) {
    return { latitude: Number(data.last_latitude), longitude: Number(data.last_longitude), at: data.last_gps_at ?? null };
  }
  return null;
}

export interface AnswerInput {
  answer: StudentAnswer;
  latitude?: number | null;
  longitude?: number | null;
}
export interface AnswerResult {
  answer: StudentAnswer;
  locationOk: boolean | null;
  etaAt: string | null;
  reservationStatus: string | null;
}

/** studentId comes from the session only; the RPC refuses rows that are not this student's. */
export async function answerRollCall(studentId: string, rollCallId: string, input: AnswerInput): Promise<AnswerResult> {
  const { data: rc } = await db.from("roll_calls").select("id, trip_id, bus_id, status").eq("id", rollCallId).maybeSingle();
  if (!rc) throw new RollCallError("Roll call not found.", 404, "NOT_FOUND");
  if (rc.status !== "ACTIVE") throw new RollCallError("This roll call has ended.", 409, "CLOSED");

  const now = Date.now();
  let loc: { locationOk: boolean | null; distanceM: number | null } = { locationOk: null, distanceM: null };
  if (input.answer === "IN_BUS") {
    loc = judgeInBusLocation(
      input.latitude != null && input.longitude != null ? { latitude: input.latitude, longitude: input.longitude } : null,
      await latestBusFix(rc.bus_id != null ? Number(rc.bus_id) : null),
      now
    );
  }
  const etaAt = input.answer === "COMING" ? new Date(now + COMING_ETA_MS).toISOString() : null;
  const keepPoint = input.latitude != null && input.longitude != null && input.answer !== "NOT_COMING";
  const { data, error } = await db.rpc("roll_call_answer", {
    p_roll_call_id: rollCallId,
    p_student_id: studentId,
    p_answer: input.answer,
    p_latitude: keepPoint ? input.latitude : null,
    p_longitude: keepPoint ? input.longitude : null,
    p_distance_m: loc.distanceM,
    p_location_ok: loc.locationOk,
    p_eta_at: etaAt,
  });
  if (error) throw new RollCallError("Could not save your answer.", 500, "DB_ERROR");
  const res = data as { ok: boolean; code?: string; reservationStatus?: string | null };
  if (!res?.ok) {
    if (res?.code === "CLOSED") throw new RollCallError("This roll call has ended.", 409, "CLOSED");
    if (res?.code === "NOT_ON_LIST") throw new RollCallError("You are not on this bus's list.", 403, "NOT_ON_LIST");
    throw new RollCallError("Roll call not found.", 404, "NOT_FOUND");
  }
  await Promise.all([
    invalidateStudentRollCall(studentId),
    safeCacheDel(`roaming:trip:${rc.trip_id}`),
    safeCacheDel(`roaming:student-trip:${studentId}:${getTodayIST()}`),
  ]);
  return { answer: input.answer, locationOk: loc.locationOk, etaAt, reservationStatus: res.reservationStatus ?? null };
}

export interface StudentRollCallView {
  rollCall: {
    id: string;
    busNumber: number | string | null;
    shiftName: string | null;
    routeName: string | null;
    departureTime: string | null; // "07:45 AM"
    round: number;
    closesAt: string | null;
  };
  myAnswer: {
    answer: RollCallAnswer;
    answeredAt: string | null;
    etaAt: string | null;
    locationOk: boolean | null;
  };
}

/** The student's open roll call (newest), with public labels only. Cached safely against the shared active list. */
export async function getStudentActiveRollCall(studentId: string): Promise<StudentRollCallView | null> {
  const now = Date.now();
  const active = await loadActiveRollCallsCached();
  const rcs = active.filter((r) => !r.closes_at || new Date(r.closes_at).getTime() > now);
  if (!rcs.length) return null;

  const studentKey = `rollcall:student:${studentId}`;
  const cached = await safeCacheGet<CachedStudentRollCall>(studentKey);
  if (cached && typeof cached === "object" && "view" in cached) {
    if (cached.view) {
      const live = rcs.find((r) => r.id === cached.view!.rollCall.id);
      if (live && live.round === cached.view.rollCall.round) return cached.view;
    } else if (Array.isArray(cached.seenIds)) {
      const seen = new Set(cached.seenIds);
      if (rcs.every((r) => seen.has(r.id))) return null;
    }
  }

  const { data: mine } = await db
    .from("roll_call_answers")
    .select("roll_call_id, answer, answered_at, eta_at, location_ok")
    .eq("student_id", studentId)
    .in("roll_call_id", rcs.map((r) => r.id));
  const rows = (mine || []) as any[];
  if (!rows.length) {
    await safeCacheSet(studentKey, { view: null, seenIds: rcs.map((r) => r.id) } satisfies CachedStudentRollCall, STUDENT_VIEW_TTL_S);
    return null;
  }
  const byId = new Map(rcs.map((r) => [r.id, r]));
  rows.sort((a, b) => (byId.get(b.roll_call_id)?.started_at || "").localeCompare(byId.get(a.roll_call_id)?.started_at || ""));
  const a = rows[0];
  const rc = byId.get(a.roll_call_id)!;
  const trip = await loadTripPublicCached(rc.trip_id);
  const view: StudentRollCallView = {
    rollCall: {
      id: rc.id,
      busNumber: trip?.busNumber ?? null,
      shiftName: trip?.shiftName ?? null,
      routeName: trip?.routeName ?? null,
      departureTime: formatClock12(trip?.startTime),
      round: Number(rc.round) || 1,
      closesAt: rc.closes_at ?? null,
    },
    myAnswer: { answer: a.answer, answeredAt: a.answered_at ?? null, etaAt: a.eta_at ?? null, locationOk: a.location_ok ?? null },
  };
  await safeCacheSet(studentKey, { view } satisfies CachedStudentRollCall, STUDENT_VIEW_TTL_S);
  return view;
}

// ── Crew / manager tally ────────────────────────────────────────────────────

export interface RollCallTallyView extends RollCallTally {
  rollCall: {
    id: string;
    status: "ACTIVE" | "CLOSED";
    round: number;
    maxRounds: number;
    canRemind: boolean;
    startedAt: string;
    startedBy: string | null;
    closesAt: string | null;
  };
}

export async function getRollCallTally(tripId: string): Promise<RollCallTallyView | null> {
  const rc = await getLatestRollCall(tripId);
  if (!rc) return null;
  const [{ data: answers }, trip] = await Promise.all([db.from("roll_call_answers").select("*").eq("roll_call_id", rc.id), loadTrip(tripId)]);
  const list = (answers || []) as any[];
  const ids = list.map((a) => String(a.student_id));
  const [{ data: students }, reservations, { data: hc }] = await Promise.all([
    ids.length ? db.from("students_full").select("id, full_name, phone").in("id", ids) : Promise.resolve({ data: [] }),
    trip ? loadTripReservations(trip) : Promise.resolve([] as (ReservationLite & { id: string })[]),
    db.from("bus_headcounts").select("people, created_at").eq("trip_id", tripId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const people = new Map(((students || []) as any[]).map((s) => [String(s.id), s]));
  const checked = new Set(reservations.filter((r) => isCheckedIn(r)).map((r) => r.studentId));
  const rows: TallyRow[] = list.map((a) => {
    const s = people.get(String(a.student_id));
    return {
      studentId: String(a.student_id),
      name: s?.full_name || "Name not set",
      phone: s?.phone || null,
      answer: a.answer,
      answeredAt: a.answered_at ?? null,
      etaAt: a.eta_at ?? null,
      locationOk: a.location_ok ?? null,
      distanceM: a.distance_m != null ? Math.round(Number(a.distance_m)) : null,
      source: a.source ?? null,
      checkedIn: checked.has(String(a.student_id)) || a.source === "BUS_CAMERA",
    };
  });
  const tally = tallyRollCall(rows, hc ? { people: Number(hc.people), createdAt: hc.created_at } : null, Date.now());
  return {
    ...tally,
    rollCall: {
      id: rc.id,
      status: rc.status,
      round: rc.round,
      maxRounds: ROLL_CALL_MAX_ROUNDS,
      canRemind: rc.status === "ACTIVE" && canRemind(rc.round),
      startedAt: rc.started_at,
      startedBy: rc.started_by,
      closesAt: rc.closes_at,
    },
  };
}

// ── Automatic start / remind / close (every minute) ─────────────────────────

/** Roll call lead time of a campus (its own transit settings, else the shared default). */
export async function getRollCallMinutesBefore(campusId?: string | null): Promise<number> {
  const data = await readTransportSettings<{ roll_call_minutes_before?: number | null }>("roll_call_minutes_before", campusId);
  if (!data) return clampRollCallMinutes(undefined);
  return clampRollCallMinutes(data.roll_call_minutes_before);
}

export interface RollCallTickResult {
  started: number;
  reminded: number;
  closed: number;
  errors: string[];
}

/**
 * Independent of recorders: looks at today's SCHEDULED trips by shift start time (IST).
 * Starts a roll call when shift start − N ≤ now < shift start and the trip never had one;
 * reminds once from 2 min before departure; closes roll calls past closes_at.
 */
export async function runRollCallTick(now: Date = new Date()): Promise<RollCallTickResult> {
  const out: RollCallTickResult = { started: 0, reminded: 0, closed: 0, errors: [] };
  const nowMs = now.getTime();
  const nowMin = getCurrentMinutesIST(now);

  const { data: closed, error: cErr } = await db
    .from("roll_calls")
    .update({ status: "CLOSED", closed_at: now.toISOString() })
    .eq("status", "ACTIVE")
    .lt("closes_at", now.toISOString())
    .select("id");
  if (cErr) {
    out.errors.push(`close: ${cErr.message}`);
    // Table missing (migration not applied): nothing else can work.
    if (cErr.code === "42P01" || cErr.code === "PGRST205") return out;
  }
  out.closed = (closed || []).length;
  if (out.closed > 0) await invalidateActiveRollCalls();

  // Lead time per campus of the run's bus (memoised for this tick).
  const minutesByCampus = new Map<string, number>();
  const minutesFor = async (busId: number | null) => {
    const campus = (await campusOfBus(busId)) || "";
    if (!minutesByCampus.has(campus)) minutesByCampus.set(campus, await getRollCallMinutesBefore(campus || null));
    return minutesByCampus.get(campus)!;
  };
  const { data: trips, error: tErr } = await db
    .from("trips")
    .select("id, status, bus_id, shift:shifts(start_time)")
    .eq("trip_date", getTodayIST(now))
    .in("status", ["SCHEDULED", "IN_PROGRESS"]);
  if (tErr) {
    out.errors.push(`trips: ${tErr.message}`);
    return out;
  }
  const rows = ((trips || []) as any[]).filter((t) => t.shift?.start_time);
  if (!rows.length) return out;

  const { data: existing } = await db
    .from("roll_calls")
    .select("id, trip_id, status, round, started_at")
    .in("trip_id", rows.map((t) => String(t.id)));
  const byTrip = new Map<string, any[]>();
  for (const r of (existing || []) as any[]) byTrip.set(r.trip_id, [...(byTrip.get(r.trip_id) || []), r]);

  for (const t of rows) {
    const id = String(t.id);
    const start = timeStringToMinutes(String(t.shift.start_time));
    const prior = byTrip.get(id) || [];
    try {
      if (t.status === "SCHEDULED" && prior.length === 0 && inAutoStartWindow(start, nowMin, await minutesFor(t.bus_id ?? null))) {
        const r = await startRollCall(id, SYSTEM_ACTOR);
        if (r.created) out.started += 1;
        continue;
      }
      const active = prior.find((p) => p.status === "ACTIVE");
      if (active && shouldAutoRemind(start, nowMin, Number(active.round), new Date(active.started_at).getTime(), nowMs)) {
        await remindRollCall(id, SYSTEM_ACTOR);
        out.reminded += 1;
      }
    } catch (e) {
      if (isRollCallError(e) && e.code === "MAX_ROUNDS") continue;
      out.errors.push(`trip ${id.slice(0, 8)}: ${(e as Error).message}`);
    }
  }
  return out;
}
