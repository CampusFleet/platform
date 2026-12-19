import { db as supabaseAdmin } from "@/lib/supabaseClient";
import { parseSeatMap, type SeatMap } from "@/lib/seat-map";
import { assignTripSeats } from "@/lib/students/seating";
import type { SessionPayload } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getTodayIST, getCurrentMinutesIST, timeStringToMinutes } from "@/lib/time-manager";
import { getPastStopAlertsForTrip } from "@/lib/gate/cibo";
import { getRunPlans, type RunPlan } from "@/lib/trips/run-plan";

/**
 * Crew duty: which trip a driver / conductor works today and who is on it.
 * Server-only. Crew never choose a bus: trips.driver_id / conductor_id (staff ids) are set by the
 * transport manager (/transport-admin/crew) or the daily rollover.
 */

export type CrewRole = "driver" | "conductor";

export interface DutyStop {
  stopId: string;
  order: number;
  name: string;
  latitude: number;
  longitude: number;
  arrivalOffsetMinutes: number;
  /** From the run's plan (locked chart): riders getting on or off here, and whether the bus can skip it. */
  riders?: number | null;
  skipped?: boolean;
}

export interface DutyTrip {
  id: string; // internal trip id: crew-only, never sent to riders
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  currentStopIndex: number;
  manifestLocked: boolean;
  bus: { id: number; busNumber: number; registrationNo: string; capacity: number; seatLayout: string; totalRows: number | null; teacherSeatsCount: number; seatMap: SeatMap | null };
  route: { id: string; name: string; routeKind: "COMMUTER" | "INTER_CAMPUS"; direction: string; stops: DutyStop[] } | null;
  shift: { id: string; name: string; direction: string; startTime: string; endTime: string; cutoffMinutes: number } | null;
  driverName: string | null;
  conductorName: string | null;
}

export interface DutyPassenger {
  reservationId: string;
  studentId: string;
  fullName: string;
  studentIdCode: string;
  photoUrl: string;
  phone: string | null;
  className: string;
  boardingStopId: string;
  boardingStopName: string;
  seat: string | null;
  status: string; // ASSIGNED | SEAT_SELECTED | BOARDED | ALIGHTED | ABSENT
  assignedBy: string;
  boardedAt: string | null;
  unlockedBy: string | null;
  roamingStatus: string | null;
  needsConfirmation: boolean;
  /** RSVP state for optional inter-campus shuttles (NOT_REQUIRED | INVITED | ACCEPTED). */
  rsvpStatus?: string | null;
  /** TEACHER rows come from teacher_reservations (shown and seated; boarding is not marked here). */
  kind: "STUDENT" | "TEACHER";
}

export interface DutyAttendance {
  id: string;
  studentId: string;
  method: string;
  status: string;
  verifiedBy: string;
  timestamp: string;
}

export interface CrewDuty {
  me: { name: string; role: string; staffId: string | null };
  trips: DutyTrip[]; // today's trips for this crew member (managers: all of today's trips)
  trip: DutyTrip | null; // the trip being shown
  manifest: DutyPassenger[];
  attendance: DutyAttendance[];
  departureAlert: { id: string; message: string; triggeredAt: string } | null;
  pendingHaltRequests: number;
  /** "Wait for me" requests on this trip, newest first (Redis, 15 min). */
  haltRequests: DutyHalt[];
  /** Last bus GPS fix (Redis telematics:bus:{busId}); null when none in the last 3 minutes. */
  busLocation: { latitude: number; longitude: number; ageSeconds: number } | null;
  /** Riders still detected in the cabin past their scheduled drop-off stop (single-camera CIBO). */
  pastStopAlerts: { studentId: string; fullName: string; expectedStopName: string; currentStopName: string }[];
}

export interface DutyHalt {
  studentId: string;
  studentName: string;
  studentPhoto: string | null;
  latitude: number;
  longitude: number;
  status: string;
  createdAt: string;
  updatedAt: string;
}

const TRIP_SELECT =
  "id, status, started_at, completed_at, current_stop_index, manifest_locked, route_id, driver_id, conductor_id, " +
  "title, trip_kind, origin_campus_id, destination_campus_id, departure_time, arrival_time, " +
  "bus:buses(*), " /* all columns: seat_map is read when migration 20261212 is applied */ +
  "shift:shifts(id, name, direction, start_time, end_time, booking_cutoff_minutes)";

export async function getStaffIdForUser(userId: string): Promise<string | null> {
  const { data } = await supabaseAdmin.from("staff").select("id").eq("user_id", userId).maybeSingle();
  return data?.id ?? null;
}

type DutyRouteWithEndpoints = NonNullable<DutyTrip["route"]> & { originCampusId?: string | null; destinationCampusId?: string | null };

async function loadRoutes(routeIds: string[]) {
  if (routeIds.length === 0) return new Map<string, DutyRouteWithEndpoints>();
  const [{ data: routes }, { data: rs }] = await Promise.all([
    supabaseAdmin.from("routes").select("id, name, route_kind, origin_campus_id, destination_campus_id").in("id", routeIds),
    supabaseAdmin
      .from("route_stops")
      .select("route_id, stop_order, arrival_offset_minutes, stop:stops(id, name, latitude, longitude)")
      .in("route_id", routeIds)
      .order("stop_order", { ascending: true }),
  ]);
  const map = new Map<string, DutyRouteWithEndpoints>();
  for (const r of routes || []) {
    const stops = (rs || [])
      .filter((x: any) => x.route_id === r.id && x.stop)
      .map((x: any) => ({
        stopId: x.stop.id,
        order: x.stop_order,
        name: x.stop.name,
        latitude: Number(x.stop.latitude),
        longitude: Number(x.stop.longitude),
        arrivalOffsetMinutes: Number(x.arrival_offset_minutes || 0),
      }));
    const routeKind = (r as any).route_kind === "INTER_CAMPUS" ? "INTER_CAMPUS" : "COMMUTER";
    map.set(r.id, {
      id: r.id,
      name: r.name || "Route",
      routeKind,
      direction: routeKind === "INTER_CAMPUS" ? "CAMPUS_TO_CAMPUS" : "HOME_TO_CAMPUS",
      stops,
      originCampusId: (r as any).origin_campus_id ?? null,
      destinationCampusId: (r as any).destination_campus_id ?? null,
    });
  }
  return map;
}

async function loadStaffNames(ids: string[]) {
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const { data } = await supabaseAdmin.from("staff_full").select("id, full_name").in("id", ids);
  for (const s of data || []) if (s.full_name) map.set(s.id, s.full_name);
  return map;
}

async function loadTodayTrips(filter: { column: "driver_id" | "conductor_id"; staffId: string } | null): Promise<DutyTrip[]> {
  let q = supabaseAdmin.from("trips").select(TRIP_SELECT).eq("trip_date", getTodayIST()).neq("status", "CANCELLED");
  if (filter) q = q.eq(filter.column, filter.staffId);
  const { data } = await q;
  return toDutyTrips((data as any[]) || []);
}

/** One run on any date (staff screens, e.g. the transport admin's trip history). null = not found or no bus. */
export async function loadTripById(tripId: string): Promise<(DutyTrip & { routeId: string | null; tripDate: string | null }) | null> {
  const { data } = await supabaseAdmin.from("trips").select(TRIP_SELECT + ", trip_date").eq("id", tripId).maybeSingle();
  if (!data) return null;
  const [t] = await toDutyTrips([data as any]);
  return t ? { ...t, routeId: (data as any).route_id ?? null, tripDate: (data as any).trip_date ?? null } : null;
}

/** Orients bidirectional route stops for the trip's shift (reverses evening drops so Campus Terminal comes first). */
export function orientDutyRouteForShift(
  route: NonNullable<DutyTrip["route"]> | undefined,
  shiftDirection: string | null | undefined,
  plan: RunPlan | undefined,
  known: Map<string, DutyStop>
): DutyTrip["route"] {
  if (!route) return null;
  const effectiveDirection = shiftDirection || (route.routeKind === "INTER_CAMPUS" ? "CAMPUS_TO_CAMPUS" : "HOME_TO_CAMPUS");
  const flipStops = effectiveDirection === "CAMPUS_TO_HOME" && route.routeKind !== "INTER_CAMPUS";
  const baseStops = flipStops
    ? [...route.stops].reverse().map((st, idx) => ({ ...st, order: idx + 1 }))
    : route.stops;

  if (!plan) {
    return { ...route, direction: effectiveDirection, stops: baseStops };
  }
  if (plan.consolidated && plan.sequence.length) {
    // Campus first (index 0 after flip when evening runs share a HOME_TO_CAMPUS route), then combined stops in planned order.
    const first = baseStops[0] ? [{ ...baseStops[0], riders: null, skipped: false }] : [];
    const seq = plan.sequence
      .map((id, i) => known.get(id) && { ...known.get(id)!, order: i + 2, riders: plan.riders.get(id) ?? null, skipped: false })
      .filter(Boolean) as DutyStop[];
    return { ...route, direction: effectiveDirection, name: `${route.name} (combined)`, stops: [...first, ...seq] };
  }
  return {
    ...route,
    direction: effectiveDirection,
    stops: baseStops.map((st) => ({ ...st, riders: plan.riders.get(st.stopId) ?? null, skipped: plan.skipped.has(st.stopId) })),
  };
}

async function toDutyTrips(rows: any[]): Promise<DutyTrip[]> {
  const [routes, names, plans] = await Promise.all([
    loadRoutes(Array.from(new Set(rows.map((t) => t.route_id).filter(Boolean)))),
    loadStaffNames(Array.from(new Set(rows.flatMap((t) => [t.driver_id, t.conductor_id]).filter(Boolean)))),
    getRunPlans(rows.map((t) => String(t.id))),
  ]);
  // A combined outgoing run (fleet plan Task 10) serves stops of several routes: load the ones not on its own route.
  const known = new Map<string, DutyStop>();
  for (const r of Array.from(routes.values())) for (const st of r?.stops || []) known.set(st.stopId, st);
  const extra = Array.from(new Set(Array.from(plans.values()).filter((p) => p.consolidated).flatMap((p) => p.sequence))).filter((id) => !known.has(id));
  if (extra.length) {
    const { data: ex } = await supabaseAdmin.from("stops").select("id, name, latitude, longitude").in("id", extra);
    for (const s of ex || []) known.set(s.id, { stopId: s.id, order: 0, name: s.name || "Stop", latitude: Number(s.latitude), longitude: Number(s.longitude), arrivalOffsetMinutes: 0 });
  }
  // The run's plan marks stops nobody uses (the bus may skip them); no plan yet = every stop served.
  const withPlan = (t: any): DutyTrip["route"] => {
    const rawRoute = routes.get(t.route_id);
    if (!rawRoute) return null;
    const isRevInter =
      t.trip_kind === "INTER_CAMPUS" &&
      Boolean(t.origin_campus_id && rawRoute.destinationCampusId === t.origin_campus_id);
    const orientedInput = isRevInter
      ? {
          ...rawRoute,
          stops: [...rawRoute.stops].reverse().map((st, idx) => ({ ...st, order: idx + 1 })),
        }
      : rawRoute;
    const { originCampusId: _o, destinationCampusId: _d, ...cleanRoute } = orientedInput;
    return orientDutyRouteForShift(cleanRoute, t.shift?.direction ?? null, plans.get(String(t.id)), known);
  };
  return rows
    .filter((t) => t.bus)
    .map((t) => {
      const startTime = (t.shift?.start_time || t.departure_time || "").slice(0, 5);
      const endTime = (t.shift?.end_time || t.arrival_time || "").slice(0, 5);
      return {
        id: t.id,
        status: t.status || "SCHEDULED",
        startedAt: t.started_at,
        completedAt: t.completed_at,
        currentStopIndex: t.current_stop_index || 0,
        manifestLocked: Boolean(t.manifest_locked),
        bus: {
          id: Number(t.bus.id),
          busNumber: Number(t.bus.bus_number),
          registrationNo: t.bus.registration_no || "",
          capacity: Number(t.bus.capacity || 40),
          seatLayout: t.bus.seat_layout || "2x2",
          totalRows: t.bus.total_rows ?? null,
          teacherSeatsCount: Number(t.bus.teacher_seats_count ?? 0),
          seatMap: parseSeatMap(t.bus.seat_map),
        },
        route: withPlan(t),
        shift: t.shift
          ? {
              id: t.shift.id,
              name: t.shift.name,
              direction: t.shift.direction,
              startTime,
              endTime,
              cutoffMinutes: Number(t.shift.booking_cutoff_minutes ?? 30),
            }
          : startTime || t.trip_kind === "INTER_CAMPUS"
            ? {
                id: "",
                name: t.title || "Inter-campus shuttle",
                direction: "CAMPUS_TO_CAMPUS",
                startTime,
                endTime,
                cutoffMinutes: 30,
              }
            : null,
        driverName: names.get(t.driver_id) || null,
        conductorName: names.get(t.conductor_id) || null,
      };
    })
    .sort((a, b) => timeStringToMinutes(a.shift?.startTime) - timeStringToMinutes(b.shift?.startTime) || a.bus.busNumber - b.bus.busNumber);
}

/** Running trip first, else the next one that has not ended, else the last one of the day. */
export function pickCurrentTrip(trips: DutyTrip[], nowMinutes = getCurrentMinutesIST()): DutyTrip | null {
  if (trips.length === 0) return null;
  const running = trips.find((t) => t.status === "IN_PROGRESS");
  if (running) return running;
  const upcoming = trips.find(
    (t) => t.status !== "COMPLETED" && (!t.shift?.endTime || timeStringToMinutes(t.shift.endTime) > nowMinutes)
  );
  return upcoming || trips[trips.length - 1];
}

export async function loadManifest(
  trip: DutyTrip,
  opts: { assignSeats?: boolean } = {}
): Promise<{ manifest: DutyPassenger[]; attendance: DutyAttendance[] }> {
  // Give chart passengers their seat before the list is read (lib/students/seating.ts). Read-only views skip it.
  if (opts.assignSeats !== false) await assignTripSeats(trip.id, trip.bus?.id ?? null).catch((e) => console.warn("[duty] seat assignment:", e?.message));
  const [resPrimary, { data: att }] = await Promise.all([
    (supabaseAdmin as any)
      .from("bus_reservations")
      .select("id, student_id, boarding_stop_id, chosen_seat, auto_assigned_seat, status, assigned_by, boarded_at, unlocked_by, roaming_status, needs_confirmation, rsvp_status")
      .eq("trip_id", trip.id)
      .neq("status", "CANCELLED"),
    supabaseAdmin
      .from("attendance_records")
      .select("id, student_id, method, status, verified_by, timestamp")
      .eq("trip_id", trip.id)
      .order("timestamp", { ascending: false })
      .limit(300),
  ]);
  const res = resPrimary.error?.code === "42703"
    ? (await supabaseAdmin
        .from("bus_reservations")
        .select("id, student_id, boarding_stop_id, chosen_seat, auto_assigned_seat, status, assigned_by, boarded_at, unlocked_by, roaming_status, needs_confirmation")
        .eq("trip_id", trip.id)
        .neq("status", "CANCELLED")).data
    : resPrimary.data;
  const rows: any[] = res || [];
  const ids = Array.from(new Set([...rows.map((r) => r.student_id), ...(att || []).map((a: any) => a.student_id)].filter(Boolean)));
  const { data: students } = ids.length
    ? await supabaseAdmin.from("students_full").select("id, full_name, student_id_code, photo_url, phone, class_name").in("id", ids)
    : { data: [] as any[] };
  const byId = new Map((students || []).map((s: any) => [s.id, s]));
  const stopName = new Map((trip.route?.stops || []).map((s) => [s.stopId, s.name]));

  const manifest: DutyPassenger[] = rows.map((r) => {
    const s: any = byId.get(r.student_id) || {};
    return {
      reservationId: r.id,
      studentId: r.student_id,
      fullName: s.full_name || "Student",
      studentIdCode: s.student_id_code || "",
      photoUrl: s.photo_url || "",
      phone: s.phone || null,
      className: s.class_name || "",
      boardingStopId: r.boarding_stop_id || "",
      boardingStopName: stopName.get(r.boarding_stop_id) || "",
      seat: r.chosen_seat || null,
      status: r.status,
      assignedBy: r.assigned_by,
      boardedAt: r.boarded_at,
      unlockedBy: r.unlocked_by,
      roamingStatus: r.roaming_status,
      needsConfirmation: Boolean(r.needs_confirmation),
      rsvpStatus: r.rsvp_status ?? null,
      kind: "STUDENT" as const,
    };
  });
  // Teachers on this trip (migration 20261114; a missing table just means no teachers).
  let tResWrap = await (supabaseAdmin as any)
    .from("teacher_reservations")
    .select("id, user_id, boarding_stop_id, chosen_seat, status, boarded_at, rsvp_status")
    .eq("trip_id", trip.id)
    .neq("status", "CANCELLED");
  if (tResWrap.error?.code === "42703") {
    tResWrap = await (supabaseAdmin as any)
      .from("teacher_reservations")
      .select("id, user_id, boarding_stop_id, chosen_seat, status, boarded_at")
      .eq("trip_id", trip.id)
      .neq("status", "CANCELLED");
  }
  const { data: tRes, error: tErr } = tResWrap;
  if (!tErr && tRes?.length) {
    const { data: tUsers } = await supabaseAdmin.from("users").select("id, full_name, phone, photo_url").in("id", tRes.map((t: any) => t.user_id));
    const uById = new Map((tUsers || []).map((u: any) => [u.id, u]));
    for (const t of tRes as any[]) {
      const u: any = uById.get(t.user_id) || {};
      manifest.push({
        reservationId: t.id,
        studentId: t.user_id,
        fullName: u.full_name || "Teacher",
        studentIdCode: "",
        photoUrl: u.photo_url || "",
        phone: u.phone || null,
        className: "Teacher",
        boardingStopId: t.boarding_stop_id || "",
        boardingStopName: stopName.get(t.boarding_stop_id) || "",
        seat: t.chosen_seat || null,
        status: t.status,
        assignedBy: "TEACHER_CHART",
        boardedAt: t.boarded_at,
        unlockedBy: null,
        roamingStatus: null,
        needsConfirmation: false,
        rsvpStatus: t.rsvp_status ?? null,
        kind: "TEACHER",
      });
    }
  }
  const order = new Map((trip.route?.stops || []).map((s) => [s.stopId, s.order]));
  manifest.sort((a, b) => (order.get(a.boardingStopId) ?? 999) - (order.get(b.boardingStopId) ?? 999) || a.fullName.localeCompare(b.fullName));

  const attendance: DutyAttendance[] = (att || []).map((a: any) => ({
    id: a.id,
    studentId: a.student_id,
    method: a.method,
    status: a.status,
    verifiedBy: a.verified_by || "",
    timestamp: a.timestamp,
  }));
  return { manifest, attendance };
}

/**
 * Today's duty for the signed-in user. Crew see only their own trips; managers see all of today's
 * trips (to supervise) and may pick one with `requestedTripId`.
 */
export async function getCrewDuty(session: SessionPayload, requestedTripId?: string | null): Promise<CrewDuty> {
  const manager = isManageRole(session.role);
  const staffId = manager ? null : await getStaffIdForUser(session.userId);
  const column = session.role === "driver" ? "driver_id" : "conductor_id";

  const trips = manager ? await loadTodayTrips(null) : staffId ? await loadTodayTrips({ column, staffId }) : [];
  // Crew always work on the current run (no manual switching); managers may open any trip.
  const trip = (manager && requestedTripId && trips.find((t) => t.id === requestedTripId)) || pickCurrentTrip(trips);

  const empty = { manifest: [] as DutyPassenger[], attendance: [] as DutyAttendance[] };
  const [{ manifest, attendance }, alert, haltRequests, busLocation, pastStopAlerts] = await Promise.all([
    trip ? loadManifest(trip) : Promise.resolve(empty),
    trip
      ? supabaseAdmin
          .from("bus_departure_alerts")
          .select("id, message, triggered_at")
          .eq("trip_id", trip.id)
          .eq("status", "ACTIVE")
          .order("triggered_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    trip ? loadHalts(trip.id) : Promise.resolve([] as DutyHalt[]),
    trip ? loadBusLocation(trip.bus.id) : Promise.resolve(null),
    trip ? getPastStopAlertsForTrip(trip) : Promise.resolve([]),
  ]);

  return {
    me: { name: session.fullName || session.email, role: session.role, staffId },
    trips,
    trip,
    manifest,
    attendance,
    departureAlert: alert.data ? { id: alert.data.id, message: alert.data.message || "Bus is about to leave. Please board now.", triggeredAt: alert.data.triggered_at || new Date().toISOString() } : null,
    pendingHaltRequests: haltRequests.filter((h) => h.status === "PENDING").length,
    haltRequests,
    busLocation,
    pastStopAlerts,
  };
}

async function loadHalts(tripId: string): Promise<DutyHalt[]> {
  try {
    const { redis } = await import("@/lib/redis");
    if (!redis) return [];
    const keys = await redis.keys(`halt_request:${tripId}:*`);
    if (keys.length === 0) return [];
    const rows = ((await redis.mget(...keys)) as any[]).filter(Boolean);
    return rows
      .map((r) => ({
        studentId: r.studentId,
        studentName: r.studentName || "Student",
        studentPhoto: r.studentPhoto || null,
        latitude: Number(r.latitude),
        longitude: Number(r.longitude),
        status: r.status,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch {
    return [];
  }
}

async function loadBusLocation(busId: number | null | undefined) {
  if (busId == null) return null;
  try {
    const { cacheGet } = await import("@/lib/redis");
    const loc = await cacheGet<any>(`telematics:bus:${busId}`);
    if (!loc || !Number.isFinite(Number(loc.latitude))) return null;
    const ts = new Date(loc.timestamp || loc.lastPingAt || 0).getTime();
    const ageSeconds = ts ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : 9999;
    if (ageSeconds > 180) return null;
    return { latitude: Number(loc.latitude), longitude: Number(loc.longitude), ageSeconds };
  } catch {
    return null;
  }
}

/** True if the session may act on this trip as `role` (own assignment, or a manager). */
export async function canActOnTrip(session: SessionPayload, tripId: string, role: CrewRole): Promise<boolean> {
  if (isManageRole(session.role)) return true;
  if (session.role !== role) return false;
  const staffId = await getStaffIdForUser(session.userId);
  if (!staffId) return false;
  const { data } = await supabaseAdmin
    .from("trips")
    .select("id")
    .eq("id", tripId)
    .eq(role === "driver" ? "driver_id" : "conductor_id", staffId)
    .maybeSingle();
  return Boolean(data);
}
