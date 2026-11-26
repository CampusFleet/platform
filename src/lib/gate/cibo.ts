import { supabaseAdmin } from "@/lib/supabaseClient";

/**
 * CIBO ("Check-In / Be-Out") Reconciler for Single-Camera Cabin Gate (Phase 2).
 *
 * Solves back-to-camera exits on a single student-facing cabin camera:
 *   1. On evening drop-off (CAMPUS_TO_HOME), when the bus advances past a student's home stop
 *      and they were not seen inside the cabin after that stop, auto-marks ALIGHTED (INFERRED_CIBO).
 *      If the cabin camera DID see them after their home stop, flags a "still onboard past stop"
 *      warning for the conductor.
 *   2. On trip END, marks any remaining BOARDED riders as ALIGHTED at the terminus (morning)
 *      or their last-seen/home stop (evening) with confidence TRIP_END.
 */

export interface CiboReservation {
  id: string;
  studentId: string;
  status: string;
  boardingStopId: string | null;
  homeStopId: string | null;
  lastSeenStopId: string | null;
  lastSeenAt: string | null;
}

export interface CiboAlightAction {
  reservationId: string;
  studentId: string;
  alightedStopId: string | null;
  confidence: "INFERRED_CIBO" | "TRIP_END";
}

export interface CiboPastStopWarning {
  studentId: string;
  expectedStopId: string;
  currentStopId: string;
}

const RECENT_CABIN_SIGHTING_MS = 180_000; // 3 min: if seen recently at a post-home stop, don't auto-alight

export function evaluateCiboForStopAdvance(input: {
  direction: string | null;
  currentStopIndex: number;
  orderedStopIds: string[];
  reservations: CiboReservation[];
  nowMs?: number;
}): { toAutoAlight: CiboAlightAction[]; pastStopWarnings: CiboPastStopWarning[] } {
  const toAutoAlight: CiboAlightAction[] = [];
  const pastStopWarnings: CiboPastStopWarning[] = [];

  if (input.direction !== "CAMPUS_TO_HOME") return { toAutoAlight, pastStopWarnings };
  if (input.currentStopIndex < 0 || input.currentStopIndex >= input.orderedStopIds.length) {
    return { toAutoAlight, pastStopWarnings };
  }

  const nowMs = input.nowMs ?? Date.now();
  const currentStopId = input.orderedStopIds[input.currentStopIndex];
  const indexOf = new Map<string, number>();
  input.orderedStopIds.forEach((id, idx) => {
    if (!indexOf.has(id)) indexOf.set(id, idx);
  });

  for (const r of input.reservations) {
    if (r.status !== "BOARDED") continue;
    const expectedStopId = r.homeStopId || r.boardingStopId;
    if (!expectedStopId) continue;
    const homeIndex = indexOf.get(expectedStopId);
    if (homeIndex === undefined || input.currentStopIndex <= homeIndex) continue;

    const lastSeenStopId = r.lastSeenStopId || r.boardingStopId;
    const lastSeenIndex = lastSeenStopId ? (indexOf.get(lastSeenStopId) ?? 0) : 0;
    const seenRecently = r.lastSeenAt ? nowMs - new Date(r.lastSeenAt).getTime() < RECENT_CABIN_SIGHTING_MS : false;

    if (lastSeenIndex > homeIndex || (seenRecently && lastSeenIndex >= homeIndex && input.currentStopIndex > homeIndex)) {
      // Cabin camera still saw the rider after passing their scheduled drop-off stop.
      pastStopWarnings.push({
        studentId: r.studentId,
        expectedStopId,
        currentStopId,
      });
    } else {
      toAutoAlight.push({
        reservationId: r.id,
        studentId: r.studentId,
        alightedStopId: r.lastSeenStopId || expectedStopId,
        confidence: "INFERRED_CIBO",
      });
    }
  }

  return { toAutoAlight, pastStopWarnings };
}

export function evaluateCiboForTripEnd(input: {
  direction: string | null;
  orderedStopIds: string[];
  reservations: CiboReservation[];
}): CiboAlightAction[] {
  const lastStopId = input.orderedStopIds.length > 0 ? input.orderedStopIds[input.orderedStopIds.length - 1] : null;
  const out: CiboAlightAction[] = [];

  for (const r of input.reservations) {
    if (r.status !== "BOARDED") continue;
    const alightedStopId =
      input.direction === "HOME_TO_CAMPUS"
        ? lastStopId
        : r.lastSeenStopId || r.homeStopId || lastStopId;
    out.push({
      reservationId: r.id,
      studentId: r.studentId,
      alightedStopId,
      confidence: "TRIP_END",
    });
  }
  return out;
}

async function loadTripCiboContext(tripId: string) {
  const { data: trip } = await supabaseAdmin
    .from("trips")
    .select("id, bus_id, route_id, shift_id, current_stop_index, shift:shifts(direction)")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return null;

  const [{ data: rs }, resQuery] = await Promise.all([
    trip.route_id
      ? supabaseAdmin
          .from("route_stops")
          .select("stop_id, stop_order")
          .eq("route_id", trip.route_id)
          .order("stop_order", { ascending: true })
      : Promise.resolve({ data: [] as any[] }),
    loadBoardedReservations(tripId),
  ]);

  const orderedStopIds = (rs || []).map((r: any) => r.stop_id).filter(Boolean) as string[];
  const direction = (trip as any).shift?.direction ?? null;

  return { trip, direction, orderedStopIds, reservations: resQuery };
}

async function loadBoardedReservations(tripId: string): Promise<CiboReservation[]> {
  let { data: res, error } = await supabaseAdmin
    .from("bus_reservations")
    .select("id, student_id, status, boarding_stop_id, last_seen_stop_id, last_seen_at")
    .eq("trip_id", tripId)
    .eq("status", "BOARDED");
  if (error?.code === "42703") {
    const fallback = await supabaseAdmin
      .from("bus_reservations")
      .select("id, student_id, status, boarding_stop_id")
      .eq("trip_id", tripId)
      .eq("status", "BOARDED");
    res = (fallback.data || []) as any;
  }
  const rows = (res || []) as any[];
  if (rows.length === 0) return [];

  const studentIds = Array.from(new Set(rows.map((r) => r.student_id).filter(Boolean)));
  const { data: students } = await supabaseAdmin
    .from("students")
    .select("id, auto_assigned_stop_id, primary_stop_id")
    .in("id", studentIds);
  const homeByStudent = new Map<string, string | null>();
  for (const s of students || []) {
    homeByStudent.set(s.id, s.auto_assigned_stop_id || s.primary_stop_id || null);
  }

  return rows.map((r) => ({
    id: r.id,
    studentId: r.student_id,
    status: r.status,
    boardingStopId: r.boarding_stop_id ?? null,
    homeStopId: homeByStudent.get(r.student_id) ?? null,
    lastSeenStopId: r.last_seen_stop_id ?? null,
    lastSeenAt: r.last_seen_at ?? null,
  }));
}

async function applyAlightActions(actions: CiboAlightAction[], atIso: string): Promise<number> {
  let count = 0;
  for (const a of actions) {
    const base = {
      status: "ALIGHTED",
      alighted_at: atIso,
      alighted_stop_id: a.alightedStopId,
      roaming_status: null,
    };
    let { error } = await supabaseAdmin
      .from("bus_reservations")
      .update({ ...base, alighting_confidence: a.confidence } as any)
      .eq("id", a.reservationId)
      .eq("status", "BOARDED");
    if (error?.code === "42703") {
      ({ error } = await supabaseAdmin
        .from("bus_reservations")
        .update(base)
        .eq("id", a.reservationId)
        .eq("status", "BOARDED"));
    }
    if (!error) count++;
  }
  return count;
}

export async function reconcileCiboOnStopAdvance(tripId: string, stopIndex: number) {
  try {
    const ctx = await loadTripCiboContext(tripId);
    if (!ctx || ctx.reservations.length === 0) return { alightedCount: 0, warnings: [] as CiboPastStopWarning[] };

    const { toAutoAlight, pastStopWarnings } = evaluateCiboForStopAdvance({
      direction: ctx.direction,
      currentStopIndex: stopIndex,
      orderedStopIds: ctx.orderedStopIds,
      reservations: ctx.reservations,
    });

    const alightedCount = await applyAlightActions(toAutoAlight, new Date().toISOString());
    return { alightedCount, warnings: pastStopWarnings };
  } catch (err) {
    console.warn("[cibo] stop-advance reconcile failed:", err);
    return { alightedCount: 0, warnings: [] as CiboPastStopWarning[] };
  }
}

export async function reconcileCiboOnTripEnd(tripId: string, actor?: { userId: string; role: string }) {
  try {
    const ctx = await loadTripCiboContext(tripId);
    if (!ctx || ctx.reservations.length === 0) return { alightedCount: 0 };

    const actions = evaluateCiboForTripEnd({
      direction: ctx.direction,
      orderedStopIds: ctx.orderedStopIds,
      reservations: ctx.reservations,
    });

    const alightedCount = await applyAlightActions(actions, new Date().toISOString());
    if (alightedCount > 0) {
      await supabaseAdmin.from("audit_logs").insert({
        user_id: actor?.userId || null,
        user_role: actor?.role || "system",
        action: "CIBO_TRIP_END_RECONCILED",
        entity: "Trip",
        entity_id: tripId,
        reason: `Auto-alighted ${alightedCount} rider(s) at trip end via CIBO.`,
        new_value: { alightedCount, direction: ctx.direction },
      });
    }
    return { alightedCount };
  } catch (err) {
    console.warn("[cibo] trip-end reconcile failed:", err);
    return { alightedCount: 0 };
  }
}

export async function getPastStopAlertsForTrip(trip: {
  id: string;
  currentStopIndex: number;
  route: { stops: { stopId: string; name: string }[] } | null;
  shift: { direction: string } | null;
}): Promise<{ studentId: string; fullName: string; expectedStopName: string; currentStopName: string }[]> {
  if (!trip.route || trip.shift?.direction !== "CAMPUS_TO_HOME") return [];
  const orderedStopIds = trip.route.stops.map((s) => s.stopId);
  if (trip.currentStopIndex <= 0 || trip.currentStopIndex >= orderedStopIds.length) return [];

  const reservations = await loadBoardedReservations(trip.id);
  if (reservations.length === 0) return [];

  const { pastStopWarnings } = evaluateCiboForStopAdvance({
    direction: trip.shift.direction,
    currentStopIndex: trip.currentStopIndex,
    orderedStopIds,
    reservations,
  });
  if (pastStopWarnings.length === 0) return [];

  const stopName = new Map(trip.route.stops.map((s) => [s.stopId, s.name]));
  const ids = pastStopWarnings.map((w) => w.studentId);
  const { data: students } = await supabaseAdmin.from("students_full").select("id, full_name").in("id", ids);
  const nameMap = new Map((students || []).map((s: any) => [s.id, s.full_name || "Student"]));

  return pastStopWarnings.map((w) => ({
    studentId: w.studentId,
    fullName: nameMap.get(w.studentId) || "Student",
    expectedStopName: stopName.get(w.expectedStopId) || "Scheduled stop",
    currentStopName: stopName.get(w.currentStopId) || "Current stop",
  }));
}

