/**
 * Pure decisions for the pre-departure roll call (no I/O; unit-tested in src/test/roll-call.test.ts).
 * The service that reads and writes the database is ./roll-call.ts.
 */

export type RollCallAnswer = "IN_BUS" | "COMING" | "NOT_COMING" | "NO_REPLY";
export type StudentAnswer = Exclude<RollCallAnswer, "NO_REPLY">;
export const ROLL_CALL_ANSWERS: readonly RollCallAnswer[] = ["IN_BUS", "COMING", "NOT_COMING", "NO_REPLY"];

/** Round 1 = the first call, round 2 = one reminder. Never more per roll call. */
export const ROLL_CALL_MAX_ROUNDS = 2;
/** "I'm in the bus" counts as near the bus within this distance of a fresh bus GPS fix. */
export const IN_BUS_RADIUS_M = 50;
/** A bus GPS fix older than this is not used to judge "in the bus". */
export const BUS_FIX_MAX_AGE_MS = 3 * 60_000;
/** "Coming, 2 min": the conductor sees an ETA this far ahead (same 2-minute hold as "Running to bus"). */
export const COMING_ETA_MS = 2 * 60_000;
/** A camera head count older than this is ignored in the cross-check. */
export const HEADCOUNT_MAX_AGE_MS = 5 * 60_000;
/** Auto-reminder fires this many minutes before departure. */
export const AUTO_REMIND_MINUTES_BEFORE = 2;
/** Default and limits of transport_settings.roll_call_minutes_before. */
export const ROLL_CALL_MINUTES_DEFAULT = 5;
export const ROLL_CALL_MINUTES_MIN = 1;
export const ROLL_CALL_MINUTES_MAX = 30;

export function clampRollCallMinutes(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return ROLL_CALL_MINUTES_DEFAULT;
  return Math.min(ROLL_CALL_MINUTES_MAX, Math.max(ROLL_CALL_MINUTES_MIN, n));
}

// ── Recipients ───────────────────────────────────────────────────────────────

/** Reservation statuses that are not on the bus list for this trip. */
const OFF_LIST = new Set(["CANCELLED", "ABSENT", "SWITCHED", "ALIGHTED", "NO_SHOW"]);
/** roaming_status values that mean the student already checked in (seat hold). */
const CHECKED_IN_ROAMING = new Set(["ROAMING", "RUNNING_TO_BUS", "ONBOARD_CONFIRMED"]);

export interface ReservationLite {
  studentId: string;
  status: string | null;
  roamingStatus?: string | null;
  /** True when the reservation names this trip (a row without trip id matched by shift + date ranks lower). */
  onTrip?: boolean;
}

export interface Recipient {
  studentId: string;
  checkedIn: boolean;
  /** IN_BUS when "Scan my face on the bus" already confirmed them; otherwise NO_REPLY. */
  answer: "IN_BUS" | "NO_REPLY";
  source: "BUS_CAMERA" | null;
}

export function isOnList(r: Pick<ReservationLite, "status">): boolean {
  return !OFF_LIST.has(String(r.status || "").toUpperCase());
}

export function isCheckedIn(r: Pick<ReservationLite, "status" | "roamingStatus">): boolean {
  return String(r.status || "").toUpperCase() === "BOARDED" || CHECKED_IN_ROAMING.has(String(r.roamingStatus || "").toUpperCase());
}

/**
 * Everyone on this trip's list: checked in (boarded or seat hold) plus booked but not checked in.
 * Off-list statuses are dropped; one entry per student (a reservation naming the trip wins).
 * Students the bus camera already confirmed ("Bus camera …" attendance) are pre-answered IN_BUS.
 */
export function selectRecipients(reservations: ReservationLite[], busCameraStudentIds: ReadonlySet<string>): Recipient[] {
  const best = new Map<string, ReservationLite>();
  for (const r of reservations) {
    if (!r.studentId || !isOnList(r)) continue;
    const prev = best.get(r.studentId);
    if (!prev || (r.onTrip && !prev.onTrip)) best.set(r.studentId, r);
  }
  return Array.from(best.values()).map((r) => {
    const cam = busCameraStudentIds.has(r.studentId);
    return { studentId: r.studentId, checkedIn: isCheckedIn(r) || cam, answer: cam ? "IN_BUS" : "NO_REPLY", source: cam ? "BUS_CAMERA" : null };
  });
}

/** attendance_records.verified_by written by "Scan my face on the bus" (lib/mdvr/bus-camera.ts). */
export const isBusCameraVerification = (verifiedBy: string | null | undefined) => /^bus camera/i.test(String(verifiedBy || "").trim());

// ── Location check for "I'm in the bus" ──────────────────────────────────────

export interface LatLng {
  latitude: number;
  longitude: number;
}
export interface BusFix extends LatLng {
  /** ISO time of the fix. */
  at: string | null;
}

export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const validPoint = (p: Partial<LatLng> | null | undefined): p is LatLng =>
  !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude!) <= 90 && Math.abs(p.longitude!) <= 180;

/**
 * true: phone within 50 m of a bus fix younger than 3 min. false: farther ("Says in bus, far away").
 * null: no phone location, or no fresh bus fix to compare with.
 */
export function judgeInBusLocation(phone: Partial<LatLng> | null | undefined, bus: BusFix | null | undefined, nowMs: number): { locationOk: boolean | null; distanceM: number | null } {
  if (!validPoint(phone)) return { locationOk: null, distanceM: null };
  if (!validPoint(bus) || !bus.at) return { locationOk: null, distanceM: null };
  const age = nowMs - new Date(bus.at).getTime();
  if (!Number.isFinite(age) || age > BUS_FIX_MAX_AGE_MS || age < -60_000) return { locationOk: null, distanceM: null };
  const d = Math.round(distanceMeters(phone, bus));
  return { locationOk: d <= IN_BUS_RADIUS_M, distanceM: d };
}

// ── Rounds and timing ───────────────────────────────────────────────────────

export const canRemind = (round: number) => round < ROLL_CALL_MAX_ROUNDS;

/** Who gets the reminder: everyone who has not answered, or said they are coming. */
export function remindTargets(rows: { studentId: string; answer: RollCallAnswer }[]): string[] {
  return rows.filter((r) => r.answer === "NO_REPLY" || r.answer === "COMING").map((r) => r.studentId);
}

/** Auto start window: shift start − N ≤ now < shift start (minutes from midnight, IST). */
export function inAutoStartWindow(shiftStartMin: number, nowMin: number, minutesBefore: number): boolean {
  return nowMin >= shiftStartMin - minutesBefore && nowMin < shiftStartMin;
}

/**
 * Auto reminder: once (round 1 → 2), from 2 min before departure until departure,
 * and only if the first call went out at least a minute ago (a short N would otherwise ring twice at once).
 */
export function shouldAutoRemind(shiftStartMin: number, nowMin: number, round: number, startedAtMs: number, nowMs: number): boolean {
  if (round !== 1) return false;
  if (nowMs - startedAtMs < 60_000) return false;
  return nowMin >= shiftStartMin - AUTO_REMIND_MINUTES_BEFORE && nowMin < shiftStartMin;
}

// ── Tally ───────────────────────────────────────────────────────────────────

export interface TallyRow {
  studentId: string;
  name: string;
  phone: string | null;
  answer: RollCallAnswer;
  answeredAt: string | null;
  etaAt: string | null;
  locationOk: boolean | null;
  distanceM: number | null;
  source: string | null;
  checkedIn: boolean;
}

export interface HeadcountLite {
  people: number;
  createdAt: string;
}

export interface RollCallTally {
  counts: Record<RollCallAnswer, number> & { total: number };
  buckets: Record<RollCallAnswer, TallyRow[]>;
  /** Said "I'm in the bus" but the phone was far from the bus. */
  farAway: TallyRow[];
  /** Said "I'm in the bus" but never checked in (no scan, face, card or seat hold). */
  notCheckedIn: TallyRow[];
  /** Bus cameras counted fewer people than "in the bus" answers (latest count, last 5 min). */
  headcountWarning: { people: number; inBus: number; countedAt: string } | null;
}

export function headcountWarning(inBus: number, headcount: HeadcountLite | null | undefined, nowMs: number): RollCallTally["headcountWarning"] {
  if (!headcount || !Number.isFinite(headcount.people)) return null;
  const age = nowMs - new Date(headcount.createdAt).getTime();
  if (!Number.isFinite(age) || age > HEADCOUNT_MAX_AGE_MS) return null;
  return headcount.people < inBus ? { people: headcount.people, inBus, countedAt: headcount.createdAt } : null;
}

export function tallyRollCall(rows: TallyRow[], headcount: HeadcountLite | null | undefined, nowMs: number): RollCallTally {
  const buckets: Record<RollCallAnswer, TallyRow[]> = { IN_BUS: [], COMING: [], NOT_COMING: [], NO_REPLY: [] };
  for (const r of rows) (buckets[r.answer] ?? buckets.NO_REPLY).push(r);
  for (const k of ROLL_CALL_ANSWERS) buckets[k].sort((a, b) => a.name.localeCompare(b.name));
  const counts = {
    IN_BUS: buckets.IN_BUS.length,
    COMING: buckets.COMING.length,
    NOT_COMING: buckets.NOT_COMING.length,
    NO_REPLY: buckets.NO_REPLY.length,
    total: rows.length,
  };
  return {
    counts,
    buckets,
    farAway: buckets.IN_BUS.filter((r) => r.locationOk === false),
    notCheckedIn: buckets.IN_BUS.filter((r) => !r.checkedIn),
    headcountWarning: headcountWarning(counts.IN_BUS, headcount, nowMs),
  };
}

/** "In bus 31 · Coming 3 · Not coming 1 · No reply 4" */
export function tallyLine(c: Pick<RollCallTally["counts"], RollCallAnswer>): string {
  return `In bus ${c.IN_BUS} · Coming ${c.COMING} · Not coming ${c.NOT_COMING} · No reply ${c.NO_REPLY}`;
}

/** Push notification action ids (public/sw.js passes them back as ?pushAction=). */
export const PUSH_ACTION_TO_ANSWER: Record<string, StudentAnswer> = { in_bus: "IN_BUS", coming: "COMING", not_coming: "NOT_COMING" };
