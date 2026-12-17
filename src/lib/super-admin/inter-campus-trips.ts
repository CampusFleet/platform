import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { createTripId } from "@/lib/id";
import { isSafeId } from "@/lib/security/safe-id";
import { getRoute, type Coordinate } from "@/lib/road-distance";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import { saveSuperAdminInterCampusRoute } from "@/lib/super-admin/routes";
import { assignTripSeats } from "@/lib/students/seating";
import { invalidateTripLive } from "@/lib/trips/live-snapshot";
import { STAFF_RAW_KEY } from "@/lib/transport-admin-data";
import { CLIENT_STATE_MASTER_KEY } from "@/lib/client-state-data";
import { notifyUsers } from "@/lib/notifications/notify";
import { COMMUTER_ROLES, filterRecipientsByRole } from "@/lib/notifications/recipients";
import {
  computeArrivalHHMM,
  parseHHMM,
  selectInterCampusBusAndCrew,
  selectInterCampusRoute,
  type AllocatorBus,
  type AllocatorCrewAssignment,
  type AllocatorRoute,
  type AllocatorRouteStop,
  type AllocatorStaffMember,
  type AllocatorTripSlice,
  type BusCrewCandidate,
  type RouteMatch,
  type TimeWindow,
} from "./inter-campus-allocator";

export class InterCampusTripError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type Actor = Omit<AuditActor, "userId"> & { userId: string };

const SAFE_ID_SCHEMA = z.string().trim().min(1).max(128).refine(isSafeId, "Invalid identifier.");
const DATE_SCHEMA = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD.");
const TIME_SCHEMA = z.string().trim().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM.");

export const InterCampusTripCreateSchema = z
  .object({
    title: z.string().trim().min(2, "Trip title is required.").max(120),
    tripDate: DATE_SCHEMA,
    departureTime: TIME_SCHEMA,
    originCampusId: SAFE_ID_SCHEMA,
    destinationCampusId: SAFE_ID_SCHEMA,
    studentIds: z.array(SAFE_ID_SCHEMA).max(120).default([]),
    teacherIds: z.array(SAFE_ID_SCHEMA).max(60).default([]),
    notes: z.string().trim().max(300).optional().nullable(),
    addReturnTrip: z.boolean().default(false),
    returnDepartureTime: TIME_SCHEMA.optional().nullable(),
  })
  .refine((d) => d.originCampusId !== d.destinationCampusId, {
    message: "Origin campus and destination campus must be different.",
    path: ["destinationCampusId"],
  })
  .refine((d) => new Set(d.studentIds).size + new Set(d.teacherIds).size >= 1, {
    message: "Assign at least one student or teacher.",
    path: ["studentIds"],
  })
  .refine((d) => !d.addReturnTrip || Boolean(d.returnDepartureTime), {
    message: "Choose a return departure time when adding a return trip.",
    path: ["returnDepartureTime"],
  });

export const InterCampusTripPreviewSchema = z
  .object({
    tripDate: DATE_SCHEMA,
    departureTime: TIME_SCHEMA,
    originCampusId: SAFE_ID_SCHEMA,
    destinationCampusId: SAFE_ID_SCHEMA,
    riderCount: z.coerce.number().int().min(1).max(120),
    addReturnTrip: z.boolean().default(false),
    returnDepartureTime: TIME_SCHEMA.optional().nullable(),
  })
  .refine((d) => d.originCampusId !== d.destinationCampusId, {
    message: "Origin and destination campuses must be different.",
    path: ["destinationCampusId"],
  })
  .refine((d) => !d.addReturnTrip || Boolean(d.returnDepartureTime), {
    message: "Choose a return departure time.",
    path: ["returnDepartureTime"],
  });

export const InterCampusTripRidersSchema = z
  .object({
    studentIds: z.array(SAFE_ID_SCHEMA).max(120),
    teacherIds: z.array(SAFE_ID_SCHEMA).max(60),
  })
  .refine((d) => new Set(d.studentIds).size + new Set(d.teacherIds).size >= 1, {
    message: "At least one student or teacher must remain assigned.",
    path: ["studentIds"],
  });

export const InterCampusTripCancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export interface InterCampusTripView {
  id: string;
  tripCode: string;
  title: string;
  tripDate: string;
  departureTime: string;
  arrivalTime: string;
  status: string;
  originCampusId: string;
  originCampusName: string;
  destinationCampusId: string;
  destinationCampusName: string;
  routeId: string | null;
  routeName: string;
  busId: number | null;
  busNumber: number | null;
  busCapacity: number | null;
  driverId: string | null;
  driverName: string | null;
  conductorId: string | null;
  conductorName: string | null;
  returnTripId: string | null;
  notes: string | null;
  studentIds: string[];
  teacherIds: string[];
  studentNames: string[];
  teacherNames: string[];
  totalRiders: number;
}

export interface InterCampusWorkspaceData {
  ready: boolean;
  campuses: Array<{ id: string; name: string; code: string; hasCoordinates: boolean }>;
  students: Array<{ id: string; fullName: string; code: string | null; email: string | null; campusId: string | null; department: string | null; semester: string | null }>;
  teachers: Array<{ id: string; fullName: string; email: string | null; campusId: string | null }>;
  routes: Array<{ id: string; name: string; originCampusId: string | null; destinationCampusId: string | null; durationMins: number | null; distanceKm: number | null }>;
  trips: InterCampusTripView[];
}

export interface AllocationPreviewResult {
  route: {
    id: string | null;
    name: string;
    mode: "DIRECT" | "REVERSED" | "AUTO_CREATE";
    distanceKm: number | null;
    durationMins: number;
  };
  outboundWindow: { departureTime: string; arrivalTime: string };
  returnWindow: { departureTime: string; arrivalTime: string } | null;
  allocation: {
    busId: number;
    busNumber: number;
    registrationNo: string;
    capacity: number;
    unusedSeats: number;
    driverId: string | null;
    driverName: string | null;
    conductorId: string | null;
    conductorName: string | null;
    crewSource: BusCrewCandidate["crewSource"];
    warnings: string[];
  } | null;
  error: string | null;
}

const isMissingSchemaError = (err: { code?: string; message?: string } | null | undefined) =>
  Boolean(
    err &&
      (err.code === "42703" ||
        err.code === "PGRST204" ||
        err.code === "PGRST202" ||
        /trip_kind|super_admin_create_inter_campus_trip|does not exist/i.test(err.message || ""))
  );

function todayIst(): string {
  return new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function hhmm(val: string | null | undefined): string {
  return val ? String(val).slice(0, 5) : "";
}

function formatClockReadable(val: string): string {
  const mins = parseHHMM(val);
  if (mins == null) return val;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${ampm}`;
}

async function bustFleetAndCommuterCaches(tripIds: string[], userIds: string[]) {
  await Promise.all([
    cacheDel(STAFF_RAW_KEY),
    cacheDel(CLIENT_STATE_MASTER_KEY),
    cacheDel("client-state:admin-extra:v1"),
    cacheDel("api:routes:all"),
    ...tripIds.map((id) => invalidateTripLive(id)),
    ...userIds.flatMap((uid) => [cacheDel(`ride:v2:${uid}`), cacheDel(`teacher-ride:${uid}`)]),
  ]).catch(() => {});
}

async function loadSchedulingState(tripDate: string) {
  const [
    { data: campuses },
    { data: routes },
    { data: routeStops },
    { data: stops },
    { data: buses },
    { data: trips },
    { data: shifts },
    { data: crew },
    { data: staff },
    { data: users },
  ] = await Promise.all([
    db.from("campuses").select("id, name, code, latitude, longitude").order("name"),
    db.from("routes").select("id, name, code, route_kind, origin_campus_id, destination_campus_id, is_active, total_distance_km, estimated_duration_mins"),
    db.from("route_stops").select("route_id, stop_id, stop_order").order("stop_order"),
    db.from("stops").select("id, name, code, latitude, longitude, campus_id"),
    db.from("buses").select("id, bus_number, registration_no, capacity, status, campus_id, current_route_id").order("bus_number"),
    db
      .from("trips")
      .select("id, bus_id, driver_id, conductor_id, route_id, shift_id, status, departure_time, arrival_time")
      .eq("trip_date", tripDate),
    db.from("shifts").select("id, start_time, end_time, direction, is_active, is_special"),
    db.from("bus_crew_assignments").select("bus_id, driver_id, conductor_id"),
    db.from("staff").select("id, full_name, role, is_active, user_id").in("role", ["driver", "conductor"]),
    db.from("users").select("id, campus_id"),
  ]);

  const shiftById = new Map((shifts || []).map((s) => [s.id, s]));
  const stopsByRouteId = new Map<string, AllocatorRouteStop[]>();
  for (const rs of routeStops || []) {
    if (!rs.route_id || !rs.stop_id) continue;
    const list = stopsByRouteId.get(rs.route_id) || [];
    list.push({ route_id: rs.route_id, stop_id: rs.stop_id, stop_order: Number(rs.stop_order || 0) });
    stopsByRouteId.set(rs.route_id, list);
  }

  const tripSlices: AllocatorTripSlice[] = [];
  for (const t of trips || []) {
    const sh = t.shift_id ? shiftById.get(t.shift_id) : null;
    const startMin = parseHHMM(sh?.start_time || t.departure_time);
    const endMin = parseHHMM(sh?.end_time || t.arrival_time) ?? (startMin != null ? startMin + 90 : null);
    if (startMin == null || endMin == null) continue;
    tripSlices.push({
      id: t.id,
      busId: t.bus_id != null ? Number(t.bus_id) : null,
      driverId: t.driver_id ?? null,
      conductorId: t.conductor_id ?? null,
      routeId: t.route_id ?? null,
      status: t.status ?? null,
      startMin,
      endMin,
    });
  }

  const regularCommuterWindows: TimeWindow[] = (shifts || [])
    .filter((s) => s.is_active !== false && !s.is_special && s.direction !== "CAMPUS_TO_CAMPUS")
    .map((s) => {
      const startMin = parseHHMM(s.start_time);
      const endMin = parseHHMM(s.end_time) ?? (startMin != null ? startMin + 75 : null);
      return startMin != null && endMin != null ? { startMin, endMin } : null;
    })
    .filter(Boolean) as TimeWindow[];

  const peakWindowsByRouteId = new Map<string, TimeWindow[]>();
  for (const r of routes || []) {
    if (r.route_kind !== "INTER_CAMPUS" && r.is_active !== false) {
      peakWindowsByRouteId.set(r.id, regularCommuterWindows);
    }
  }

  const staffById = new Map<string, AllocatorStaffMember>();
  for (const m of staff || []) {
    staffById.set(m.id, {
      id: m.id,
      fullName: m.full_name || "Staff",
      role: m.role || "",
      isActive: m.is_active !== false,
      userId: m.user_id ?? null,
    });
  }

  const userCampusByUserId = new Map<string, string | null>(
    (users || []).map((u) => [u.id, u.campus_id ?? null])
  );

  return {
    campuses: (campuses || []).map((c) => ({ ...c, name: c.name || c.id })),
    routes: (routes || []) as AllocatorRoute[],
    stopsByRouteId,
    stops: stops || [],
    buses: (buses || []).map(
      (b): AllocatorBus => ({
        id: Number(b.id),
        busNumber: Number(b.bus_number),
        registrationNo: b.registration_no || String(b.bus_number),
        capacity: Number(b.capacity || 0),
        status: b.status || "ACTIVE",
        campusId: b.campus_id ?? null,
        currentRouteId: b.current_route_id ?? null,
      })
    ),
    tripSlices,
    crewAssignments: (crew || []).map(
      (c): AllocatorCrewAssignment => ({
        busId: Number(c.bus_id),
        driverId: c.driver_id ?? null,
        conductorId: c.conductor_id ?? null,
      })
    ),
    staffById,
    userCampusByUserId,
    peakWindowsByRouteId,
  };
}

function campusCoord(
  campus: { id: string; name: string; latitude: number | null; longitude: number | null },
  stops: Array<{ id: string; name: string | null; latitude: number | null; longitude: number | null; campus_id: string | null }>
): Coordinate | null {
  if (campus.latitude != null && campus.longitude != null) {
    return { latitude: Number(campus.latitude), longitude: Number(campus.longitude) };
  }
  const stopWithCoord = stops.find((s) => s.campus_id === campus.id && s.latitude != null && s.longitude != null);
  if (stopWithCoord) {
    return { latitude: Number(stopWithCoord.latitude), longitude: Number(stopWithCoord.longitude) };
  }
  return null;
}

function findTerminalStop(
  campus: { id: string; name: string },
  coord: Coordinate,
  stops: Array<{ id: string; name: string | null; latitude: number | null; longitude: number | null; campus_id: string | null }>
) {
  const candidates = stops.filter((s) => s.campus_id === campus.id && s.latitude != null && s.longitude != null);
  const keywordMatch = candidates.find((s) => /gate|campus|terminal|main/i.test(s.name || ""));
  if (keywordMatch) return keywordMatch;
  let best: (typeof candidates)[number] | null = null;
  let bestKm = Infinity;
  for (const s of candidates) {
    const km = calculateHaversineDistanceKm(coord.latitude, coord.longitude, Number(s.latitude), Number(s.longitude));
    if (km <= 0.6 && km < bestKm) {
      best = s;
      bestKm = km;
    }
  }
  return best;
}

async function estimateDirectRoute(
  orig: { id: string; name: string; latitude: number | null; longitude: number | null },
  dest: { id: string; name: string; latitude: number | null; longitude: number | null },
  stops: Array<{ id: string; name: string | null; latitude: number | null; longitude: number | null; campus_id: string | null }>
) {
  const c1 = campusCoord(orig, stops);
  const c2 = campusCoord(dest, stops);
  if (!c1 || !c2) {
    return { distanceKm: null as number | null, durationMins: 45, hasCoords: false };
  }
  try {
    const res = await getRoute([c1, c2]);
    return {
      distanceKm: Math.round(res.totalDistanceKm * 10) / 10,
      durationMins: Math.max(15, Math.round(res.totalDurationMins)),
      hasCoords: true,
    };
  } catch {
    const km = calculateHaversineDistanceKm(c1.latitude, c1.longitude, c2.latitude, c2.longitude) * 1.35;
    return {
      distanceKm: Math.round(km * 10) / 10,
      durationMins: Math.max(15, Math.round((km / 35) * 60)),
      hasCoords: true,
    };
  }
}

/**
 * Resolves an existing INTER_CAMPUS corridor or auto-creates a direct point-to-point
 * corridor between both campuses using real road distance/duration.
 */
async function ensureInterCampusRoute(
  originCampusId: string,
  destinationCampusId: string,
  state: Awaited<ReturnType<typeof loadSchedulingState>>,
  actor: Actor
): Promise<RouteMatch> {
  const existing = selectInterCampusRoute(
    state.routes,
    state.stopsByRouteId,
    originCampusId,
    destinationCampusId
  );
  if (existing) return existing;

  const orig = state.campuses.find((c) => c.id === originCampusId);
  const dest = state.campuses.find((c) => c.id === destinationCampusId);
  if (!orig || !dest) throw new InterCampusTripError("Origin or destination campus not found.", 404);

  const origCoord = campusCoord(orig, state.stops);
  const destCoord = campusCoord(dest, state.stops);
  if (!origCoord || !destCoord) {
    throw new InterCampusTripError(
      `${!origCoord ? orig.name : dest.name} has no map coordinates set yet. Add its coordinates under Campuses first.`,
      400
    );
  }

  const origTerm = findTerminalStop(orig, origCoord, state.stops);
  const destTerm = findTerminalStop(dest, destCoord, state.stops);
  const est = await estimateDirectRoute(orig, dest, state.stops);

  const newStops: Array<{ tempId: string; name: string; code?: string; latitude: number; longitude: number; campusId: string }> = [];
  const originRef = origTerm
    ? origTerm.id
    : (() => {
        const tempId = `tmp-orig-${orig.id}`;
        newStops.push({
          tempId,
          name: `${orig.name} Terminal`,
          code: `${(orig.code || orig.id).slice(0, 5).toUpperCase()}-GT`,
          latitude: origCoord.latitude,
          longitude: origCoord.longitude,
          campusId: orig.id,
        });
        return tempId;
      })();

  const destRef = destTerm
    ? destTerm.id
    : (() => {
        const tempId = `tmp-dest-${dest.id}`;
        newStops.push({
          tempId,
          name: `${dest.name} Terminal`,
          code: `${(dest.code || dest.id).slice(0, 5).toUpperCase()}-GT`,
          latitude: destCoord.latitude,
          longitude: destCoord.longitude,
          campusId: dest.id,
        });
        return tempId;
      })();

  const shortA = (orig.code || orig.id).replace(/[^a-zA-Z0-9]/g, "").slice(0, 5).toUpperCase() || "C1";
  const shortB = (dest.code || dest.id).replace(/[^a-zA-Z0-9]/g, "").slice(0, 5).toUpperCase() || "C2";
  const suffix = Math.floor(100 + Math.random() * 900);

  const saved = await saveSuperAdminInterCampusRoute(
    {
      name: `${orig.name} → ${dest.name}`,
      code: `IC-${shortA}-${shortB}-${suffix}`,
      description: `Direct inter-campus shuttle corridor (${orig.name} to ${dest.name})`,
      routeKind: "INTER_CAMPUS",
      originCampusId,
      destinationCampusId,
      totalDistanceKm: est.distanceKm,
      estimatedDurationMins: est.durationMins,
      isActive: true,
      newStops: newStops.length ? newStops : undefined,
      stops: [
        { stopId: originRef, stopOrder: 1, arrivalOffsetMinutes: 0, bufferTimeMinutes: 0 },
        { stopId: destRef, stopOrder: 2, arrivalOffsetMinutes: est.durationMins, bufferTimeMinutes: 0 },
      ],
    },
    { userId: actor.userId, role: actor.role, name: actor.name ?? null, email: actor.email ?? null }
  );

  // Re-fetch stop IDs created in saveSuperAdminInterCampusRoute.
  const { data: createdStops } = await db
    .from("route_stops")
    .select("stop_id, stop_order")
    .eq("route_id", saved.id)
    .order("stop_order");
  const firstStopId = createdStops?.[0]?.stop_id;
  const lastStopId = createdStops?.[createdStops.length - 1]?.stop_id;
  if (!firstStopId || !lastStopId) {
    throw new InterCampusTripError("Could not resolve shuttle terminal stops for the new corridor.", 500);
  }

  return {
    mode: "DIRECT",
    route: {
      id: saved.id,
      name: `${orig.name} → ${dest.name}`,
      code: `IC-${shortA}-${shortB}-${suffix}`,
      route_kind: "INTER_CAMPUS",
      origin_campus_id: originCampusId,
      destination_campus_id: destinationCampusId,
      is_active: true,
      total_distance_km: est.distanceKm,
      estimated_duration_mins: est.durationMins,
    },
    boardingStopId: firstStopId,
    destinationStopId: lastStopId,
    stopCount: createdStops?.length || 2,
    estimatedDurationMins: est.durationMins,
    totalDistanceKm: est.distanceKm,
  };
}

/**
 * Loads workspace context for /super-admin/trips (campuses, students, teachers, INTER_CAMPUS routes & trips).
 */
export async function loadInterCampusTripsContext(): Promise<InterCampusWorkspaceData> {
  const probe = await db.from("trips").select("id, trip_kind").limit(1);
  if (isMissingSchemaError(probe.error)) {
    return { ready: false, campuses: [], students: [], teachers: [], routes: [], trips: [] };
  }

  const since = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  const [
    { data: campuses },
    { data: students },
    { data: teachers },
    { data: routes },
    { data: trips },
    { data: buses },
    { data: staff },
  ] = await Promise.all([
    db.from("campuses").select("id, name, code, latitude, longitude").order("name"),
    db
      .from("students_full")
      .select("id, full_name, student_id_code, email, campus_id, department, semester, transport_access_suspended")
      .order("full_name"),
    db.from("users").select("id, full_name, email, campus_id").eq("role", "teacher").order("full_name"),
    db
      .from("routes")
      .select("id, name, origin_campus_id, destination_campus_id, estimated_duration_mins, total_distance_km, is_active")
      .eq("route_kind", "INTER_CAMPUS")
      .order("name"),
    db
      .from("trips")
      .select(
        "id, trip_code, title, notes, trip_date, departure_time, arrival_time, status, trip_kind, origin_campus_id, destination_campus_id, route_id, bus_id, driver_id, conductor_id, return_trip_id"
      )
      .eq("trip_kind", "INTER_CAMPUS")
      .or(`trip_date.gte.${since},status.in.(SCHEDULED,DELAYED,IN_PROGRESS)`)
      .order("trip_date", { ascending: false }),
    db.from("buses").select("id, bus_number, capacity"),
    db.from("staff").select("id, full_name"),
  ]);

  const tripIds = (trips || []).map((t) => t.id);
  const [{ data: stuRes }, { data: teaRes }] = tripIds.length
    ? await Promise.all([
        db
          .from("bus_reservations")
          .select("trip_id, student_id, status")
          .in("trip_id", tripIds)
          .neq("status", "CANCELLED"),
        db
          .from("teacher_reservations")
          .select("trip_id, user_id, status")
          .in("trip_id", tripIds)
          .neq("status", "CANCELLED"),
      ])
    : [{ data: [] }, { data: [] }];

  const campusName = new Map((campuses || []).map((c) => [c.id, c.name || c.id]));
  const busById = new Map((buses || []).map((b) => [Number(b.id), b]));
  const routeById = new Map((routes || []).map((r) => [r.id, r]));
  const staffById = new Map((staff || []).map((s) => [s.id, s.full_name]));
  const studentName = new Map((students || []).map((s) => [String(s.id), s.full_name || "Student"]));
  const teacherName = new Map((teachers || []).map((t) => [t.id, t.full_name || t.email || "Teacher"]));

  const stuByTrip = new Map<string, string[]>();
  for (const r of stuRes || []) {
    if (!r.trip_id || !r.student_id) continue;
    const arr = stuByTrip.get(r.trip_id) || [];
    arr.push(r.student_id);
    stuByTrip.set(r.trip_id, arr);
  }
  const teaByTrip = new Map<string, string[]>();
  for (const r of teaRes || []) {
    if (!r.trip_id || !r.user_id) continue;
    const arr = teaByTrip.get(r.trip_id) || [];
    arr.push(r.user_id);
    teaByTrip.set(r.trip_id, arr);
  }

  return {
    ready: true,
    campuses: (campuses || []).map((c) => ({
      id: c.id,
      name: c.name || c.id,
      code: c.code || "",
      hasCoordinates: c.latitude != null && c.longitude != null,
    })),
    students: (students || [])
      .filter((s) => s.id && !s.transport_access_suspended)
      .map((s) => ({
        id: String(s.id),
        fullName: s.full_name || "Student",
        code: s.student_id_code ?? null,
        email: s.email ?? null,
        campusId: s.campus_id ?? null,
        department: s.department ?? null,
        semester: s.semester != null ? String(s.semester) : null,
      })),
    teachers: (teachers || []).map((t) => ({
      id: t.id,
      fullName: t.full_name || t.email || "Teacher",
      email: t.email ?? null,
      campusId: t.campus_id ?? null,
    })),
    routes: (routes || [])
      .filter((r) => r.is_active !== false)
      .map((r) => ({
        id: r.id,
        name: r.name || "Inter-campus corridor",
        originCampusId: r.origin_campus_id ?? null,
        destinationCampusId: r.destination_campus_id ?? null,
        durationMins: r.estimated_duration_mins ?? null,
        distanceKm: r.total_distance_km != null ? Number(r.total_distance_km) : null,
      })),
    trips: (trips || []).map((t) => {
      const bus = t.bus_id != null ? busById.get(Number(t.bus_id)) : undefined;
      const route = t.route_id ? routeById.get(t.route_id) : undefined;
      const sIds = stuByTrip.get(t.id) || [];
      const tIds = teaByTrip.get(t.id) || [];
      const origId = t.origin_campus_id || "";
      const destId = t.destination_campus_id || "";
      return {
        id: t.id,
        tripCode: t.trip_code || "",
        title: t.title || `${campusName.get(origId) || "Origin"} → ${campusName.get(destId) || "Destination"}`,
        tripDate: t.trip_date || "",
        departureTime: hhmm(t.departure_time),
        arrivalTime: hhmm(t.arrival_time),
        status: t.status || "SCHEDULED",
        originCampusId: origId,
        originCampusName: campusName.get(origId) || origId || "Origin",
        destinationCampusId: destId,
        destinationCampusName: campusName.get(destId) || destId || "Destination",
        routeId: t.route_id ?? null,
        routeName: route?.name || "Inter-campus corridor",
        busId: t.bus_id != null ? Number(t.bus_id) : null,
        busNumber: bus ? Number(bus.bus_number) : null,
        busCapacity: bus ? Number(bus.capacity) : null,
        driverId: t.driver_id ?? null,
        driverName: t.driver_id ? staffById.get(t.driver_id) || "Driver" : null,
        conductorId: t.conductor_id ?? null,
        conductorName: t.conductor_id ? staffById.get(t.conductor_id) || "Conductor" : null,
        returnTripId: t.return_trip_id ?? null,
        notes: t.notes ?? null,
        studentIds: sIds,
        teacherIds: tIds,
        studentNames: sIds.map((id) => studentName.get(id) || "Student"),
        teacherNames: tIds.map((id) => teacherName.get(id) || "Teacher"),
        totalRiders: sIds.length + tIds.length,
      };
    }),
  };
}

/**
 * Dry-run preview of auto-allocated route, bus, crew, and timings (never mutates DB).
 */
export async function previewInterCampusTripAllocation(
  input: z.infer<typeof InterCampusTripPreviewSchema>
): Promise<AllocationPreviewResult> {
  const state = await loadSchedulingState(input.tripDate);
  const orig = state.campuses.find((c) => c.id === input.originCampusId);
  const dest = state.campuses.find((c) => c.id === input.destinationCampusId);
  if (!orig || !dest) throw new InterCampusTripError("Origin or destination campus not found.", 404);

  const match = selectInterCampusRoute(
    state.routes,
    state.stopsByRouteId,
    input.originCampusId,
    input.destinationCampusId
  );

  const estimated = match
    ? { distanceKm: match.totalDistanceKm, durationMins: match.estimatedDurationMins }
    : await estimateDirectRoute(orig, dest, state.stops);

  const outTime = computeArrivalHHMM(input.departureTime, estimated.durationMins);
  if (!outTime.ok) {
    return {
      route: {
        id: match?.route.id ?? null,
        name: match?.route.name || `${orig.name} → ${dest.name} (new direct corridor)`,
        mode: match?.mode ?? "AUTO_CREATE",
        distanceKm: estimated.distanceKm,
        durationMins: estimated.durationMins,
      },
      outboundWindow: { departureTime: input.departureTime, arrivalTime: "--:--" },
      returnWindow: null,
      allocation: null,
      error: outTime.error,
    };
  }

  const windows: TimeWindow[] = [{ startMin: outTime.startMin, endMin: outTime.endMin }];
  let returnWindow: { departureTime: string; arrivalTime: string } | null = null;
  if (input.addReturnTrip && input.returnDepartureTime) {
    const retTime = computeArrivalHHMM(input.returnDepartureTime, estimated.durationMins);
    if (!retTime.ok) {
      return {
        route: {
          id: match?.route.id ?? null,
          name: match?.route.name || `${orig.name} → ${dest.name} (new direct corridor)`,
          mode: match?.mode ?? "AUTO_CREATE",
          distanceKm: estimated.distanceKm,
          durationMins: estimated.durationMins,
        },
        outboundWindow: { departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
        returnWindow: null,
        allocation: null,
        error: retTime.error,
      };
    }
    if (retTime.startMin < outTime.endMin + 15) {
      return {
        route: {
          id: match?.route.id ?? null,
          name: match?.route.name || `${orig.name} → ${dest.name} (new direct corridor)`,
          mode: match?.mode ?? "AUTO_CREATE",
          distanceKm: estimated.distanceKm,
          durationMins: estimated.durationMins,
        },
        outboundWindow: { departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
        returnWindow: { departureTime: retTime.departureTime, arrivalTime: retTime.arrivalTime },
        allocation: null,
        error: `Return departure must be at least 15 minutes after outbound arrival (${formatClockReadable(outTime.arrivalTime)}).`,
      };
    }
    windows.push({ startMin: retTime.startMin, endMin: retTime.endMin });
    returnWindow = { departureTime: retTime.departureTime, arrivalTime: retTime.arrivalTime };
  }

  const alloc = selectInterCampusBusAndCrew({
    originCampusId: input.originCampusId,
    totalRiders: input.riderCount,
    windows,
    buses: state.buses,
    existingTripsOnDate: state.tripSlices,
    crewAssignments: state.crewAssignments,
    staffById: state.staffById,
    userCampusByUserId: state.userCampusByUserId,
    peakWindowsByRouteId: state.peakWindowsByRouteId,
  });

  return {
    route: {
      id: match?.route.id ?? null,
      name: match?.route.name || `${orig.name} → ${dest.name} (auto direct corridor)`,
      mode: match?.mode ?? "AUTO_CREATE",
      distanceKm: estimated.distanceKm,
      durationMins: estimated.durationMins,
    },
    outboundWindow: { departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
    returnWindow,
    allocation: alloc.selected
      ? {
          busId: alloc.selected.bus.id,
          busNumber: alloc.selected.bus.busNumber,
          registrationNo: alloc.selected.bus.registrationNo,
          capacity: alloc.selected.bus.capacity,
          unusedSeats: alloc.selected.unusedSeats,
          driverId: alloc.selected.driver?.id ?? null,
          driverName: alloc.selected.driver?.fullName ?? null,
          conductorId: alloc.selected.conductor?.id ?? null,
          conductorName: alloc.selected.conductor?.fullName ?? null,
          crewSource: alloc.selected.crewSource,
          warnings: alloc.selected.warnings,
        }
      : null,
    error: alloc.reasonIfEmpty,
  };
}

/**
 * Atomically creates an occasional Campus-to-Campus trip (plus optional return leg)
 * with app auto-allocated route, bus, crew, seats, notifications, and audit trail.
 */
export async function createInterCampusTrips(
  input: z.infer<typeof InterCampusTripCreateSchema>,
  actor: Actor
) {
  if (input.tripDate < todayIst()) {
    throw new InterCampusTripError("Choose today or an upcoming date.", 400);
  }

  const studentIds = Array.from(new Set(input.studentIds));
  const teacherIds = Array.from(new Set(input.teacherIds));
  const totalRiders = studentIds.length + teacherIds.length;

  const state = await loadSchedulingState(input.tripDate);
  const orig = state.campuses.find((c) => c.id === input.originCampusId);
  const dest = state.campuses.find((c) => c.id === input.destinationCampusId);
  if (!orig || !dest) throw new InterCampusTripError("Origin or destination campus not found.", 404);

  const outboundRoute = await ensureInterCampusRoute(
    input.originCampusId,
    input.destinationCampusId,
    state,
    actor
  );

  // Refresh scheduling state if ensureInterCampusRoute created a brand-new corridor.
  const latestRoutes = state.routes.some((r) => r.id === outboundRoute.route.id)
    ? state.routes
    : [...state.routes, outboundRoute.route];
  if (!state.stopsByRouteId.has(outboundRoute.route.id)) {
    state.stopsByRouteId.set(outboundRoute.route.id, [
      { route_id: outboundRoute.route.id, stop_id: outboundRoute.boardingStopId, stop_order: 1 },
      { route_id: outboundRoute.route.id, stop_id: outboundRoute.destinationStopId, stop_order: 2 },
    ]);
  }

  const outTime = computeArrivalHHMM(input.departureTime, outboundRoute.estimatedDurationMins);
  if (!outTime.ok) throw new InterCampusTripError(outTime.error, 400);

  const windows: TimeWindow[] = [{ startMin: outTime.startMin, endMin: outTime.endMin }];
  let returnRoute: RouteMatch | null = null;
  let retTime: Extract<ReturnType<typeof computeArrivalHHMM>, { ok: true }> | null = null;

  if (input.addReturnTrip && input.returnDepartureTime) {
    returnRoute =
      selectInterCampusRoute(
        latestRoutes,
        state.stopsByRouteId,
        input.destinationCampusId,
        input.originCampusId
      ) || {
        mode: "REVERSED",
        route: outboundRoute.route,
        boardingStopId: outboundRoute.destinationStopId,
        destinationStopId: outboundRoute.boardingStopId,
        stopCount: outboundRoute.stopCount,
        estimatedDurationMins: outboundRoute.estimatedDurationMins,
        totalDistanceKm: outboundRoute.totalDistanceKm,
      };
    const computedRet = computeArrivalHHMM(input.returnDepartureTime, returnRoute.estimatedDurationMins);
    if (!computedRet.ok) throw new InterCampusTripError(computedRet.error, 400);
    if (computedRet.startMin < outTime.endMin + 15) {
      throw new InterCampusTripError(
        `Return departure must be at least 15 minutes after outbound arrival (${formatClockReadable(outTime.arrivalTime)}).`,
        400
      );
    }
    retTime = computedRet;
    windows.push({ startMin: computedRet.startMin, endMin: computedRet.endMin });
  }

  const alloc = selectInterCampusBusAndCrew({
    originCampusId: input.originCampusId,
    totalRiders,
    windows,
    buses: state.buses,
    existingTripsOnDate: state.tripSlices,
    crewAssignments: state.crewAssignments,
    staffById: state.staffById,
    userCampusByUserId: state.userCampusByUserId,
    peakWindowsByRouteId: state.peakWindowsByRouteId,
  });

  if (!alloc.selected || alloc.candidates.length === 0) {
    throw new InterCampusTripError(alloc.reasonIfEmpty || "No suitable bus is free at that time.", 409);
  }

  // Try up to 3 top candidates in case a parallel booking grabs the first bus between read and lock.
  let chosenCandidate: BusCrewCandidate | null = null;
  let rpcResult: { outboundTripId: string; returnTripId: string | null; warnings: string[] } | null = null;
  let lastConflict = "No free bus found.";

  for (const candidate of alloc.candidates.slice(0, 3)) {
    const outTripId = createTripId();
    const compactDate = input.tripDate.replace(/-/g, "");
    const outCode = `IC-${compactDate}-B${candidate.bus.busNumber}-${outTime.departureTime.replace(":", "")}-${outTripId.slice(-4).toUpperCase()}`;

    const outboundPayload = {
      tripId: outTripId,
      tripCode: outCode,
      title: input.title,
      notes: input.notes ?? null,
      tripDate: input.tripDate,
      departureTime: outTime.departureTime,
      arrivalTime: outTime.arrivalTime,
      originCampusId: input.originCampusId,
      destinationCampusId: input.destinationCampusId,
      routeId: outboundRoute.route.id,
      busId: candidate.bus.id,
      driverId: candidate.driver?.id ?? null,
      conductorId: candidate.conductor?.id ?? null,
      boardingStopId: outboundRoute.boardingStopId,
      studentIds,
      teacherIds,
    };

    let returnPayload: Record<string, unknown> | null = null;
    if (retTime && returnRoute) {
      const retTripId = createTripId();
      const retCode = `IC-${compactDate}-B${candidate.bus.busNumber}-${retTime.departureTime.replace(":", "")}-${retTripId.slice(-4).toUpperCase()}`;
      returnPayload = {
        tripId: retTripId,
        tripCode: retCode,
        title: `${input.title} (Return)`,
        notes: input.notes ?? null,
        tripDate: input.tripDate,
        departureTime: retTime.departureTime,
        arrivalTime: retTime.arrivalTime,
        originCampusId: input.destinationCampusId,
        destinationCampusId: input.originCampusId,
        routeId: returnRoute.route.id,
        busId: candidate.bus.id,
        driverId: candidate.driver?.id ?? null,
        conductorId: candidate.conductor?.id ?? null,
        boardingStopId: returnRoute.boardingStopId,
        studentIds,
        teacherIds,
      };
    }

    const { data: raw, error } = await db.rpc("super_admin_create_inter_campus_trip", {
      p_outbound: outboundPayload as never,
      p_return: returnPayload as never,
      p_actor_id: actor.userId,
      p_actor_role: actor.role,
    });

    if (error) {
      if (isMissingSchemaError(error)) {
        throw new InterCampusTripError("Inter-campus trips need the 20270122 database update.", 503);
      }
      throw new InterCampusTripError("Could not schedule the inter-campus trip.", 500);
    }

    const data = raw as {
      ok?: boolean;
      status?: number;
      code?: string;
      error?: string;
      outbound?: { tripId?: string };
      returnLeg?: { tripId?: string } | null;
    } | null;

    if (data?.ok && data.outbound?.tripId) {
      chosenCandidate = candidate;
      rpcResult = {
        outboundTripId: data.outbound.tripId,
        returnTripId: data.returnLeg?.tripId ?? null,
        warnings: candidate.warnings,
      };
      break;
    }

    if (data?.code === "BUS_CONFLICT" || data?.code === "BUS_UNAVAILABLE" || data?.code === "RETURN_CONFLICT") {
      lastConflict = data.error || lastConflict;
      continue;
    }
    throw new InterCampusTripError(data?.error || "Could not schedule the inter-campus trip.", data?.status || 409);
  }

  if (!chosenCandidate || !rpcResult) {
    throw new InterCampusTripError(lastConflict, 409);
  }

  // Assign seats (teachers automatically receive front teacher seats first).
  await Promise.all([
    assignTripSeats(rpcResult.outboundTripId, chosenCandidate.bus.id).catch(() => 0),
    rpcResult.returnTripId ? assignTripSeats(rpcResult.returnTripId, chosenCandidate.bus.id).catch(() => 0) : Promise.resolve(0),
  ]);

  // Resolve commuter & staff recipient user IDs for notifications + cache busting.
  const [stuUsersRes, campusStaffRes] = await Promise.all([
    studentIds.length ? db.from("students").select("user_id").in("id", studentIds) : Promise.resolve({ data: [] as { user_id: string | null }[] }),
    db
      .from("users")
      .select("id")
      .in("role", ["transport_admin", "transport_manager"])
      .in("campus_id", [input.originCampusId, input.destinationCampusId]),
  ]);

  const studentUserIds = ((stuUsersRes.data || []) as { user_id: string | null }[])
    .map((s) => s.user_id)
    .filter(Boolean) as string[];
  const safeStudentUsers = await filterRecipientsByRole(studentUserIds, COMMUTER_ROLES);
  const safeTeacherUsers = await filterRecipientsByRole(teacherIds, ["teacher"]);
  const crewUserIds = [chosenCandidate.driver?.userId, chosenCandidate.conductor?.userId].filter(Boolean) as string[];
  const transportStaffUserIds = (campusStaffRes.data || []).map((u) => u.id).filter(Boolean);

  const legSummary = `${input.title}: Bus ${chosenCandidate.bus.busNumber} · ${orig.name} → ${dest.name} on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${retTime ? ` (return at ${formatClockReadable(retTime.departureTime)})` : ""}`;

  // Transit isolation invariant: never expose raw trip_id or trip_code to students or teachers.
  await Promise.all([
    notifyUsers(safeStudentUsers, {
      title: "Inter-campus shuttle scheduled",
      message: `You are booked on ${legSummary}. Check My Commute for boarding details.`,
      type: "INTER_CAMPUS_TRIP",
      url: "/portal",
    }),
    notifyUsers(safeTeacherUsers, {
      title: "Inter-campus shuttle scheduled",
      message: `You are booked on ${legSummary}. Front seats are reserved for faculty.`,
      type: "INTER_CAMPUS_TRIP",
      url: "/teacher",
    }),
    notifyUsers(crewUserIds, {
      title: "Inter-campus trip duty assigned",
      message: `${legSummary} (${totalRiders} riders). Open Crew Duty for your route manifest.`,
      type: "INTER_CAMPUS_CREW",
      url: "/driver",
    }),
    notifyUsers(transportStaffUserIds, {
      title: "Inter-campus trip using campus fleet",
      message: `Super Admin scheduled ${legSummary} (${totalRiders} riders).`,
      type: "INTER_CAMPUS_CREW",
      url: "/transport-admin/trips",
    }),
  ]).catch(() => {});

  await bustFleetAndCommuterCaches(
    [rpcResult.outboundTripId, ...(rpcResult.returnTripId ? [rpcResult.returnTripId] : [])],
    [...safeStudentUsers, ...safeTeacherUsers]
  );

  return {
    tripId: rpcResult.outboundTripId,
    returnTripId: rpcResult.returnTripId,
    busNumber: chosenCandidate.bus.busNumber,
    routeName: outboundRoute.route.name,
    warnings: rpcResult.warnings,
  };
}

/**
 * Updates students and teachers on an upcoming or active inter-campus trip within bus capacity.
 */
export async function updateInterCampusTripRiders(
  tripId: string,
  input: z.infer<typeof InterCampusTripRidersSchema>,
  actor: Actor
) {
  const { data: trip, error: tErr } = await db
    .from("trips")
    .select("id, title, trip_date, departure_time, route_id, bus_id, origin_campus_id, destination_campus_id, trip_kind")
    .eq("id", tripId)
    .maybeSingle();

  if (tErr) {
    if (isMissingSchemaError(tErr)) throw new InterCampusTripError("Inter-campus trips need the 20270122 database update.", 503);
    throw new InterCampusTripError("Could not load trip.", 500);
  }
  if (!trip || trip.trip_kind !== "INTER_CAMPUS") {
    throw new InterCampusTripError("Inter-campus trip not found.", 404);
  }

  let boardingStopId: string | null = null;
  if (trip.route_id) {
    const [{ data: route }, { data: stops }] = await Promise.all([
      db.from("routes").select("origin_campus_id, destination_campus_id").eq("id", trip.route_id).maybeSingle(),
      db.from("route_stops").select("stop_id, stop_order").eq("route_id", trip.route_id).order("stop_order"),
    ]);
    const reversed = route && trip.origin_campus_id && route.destination_campus_id === trip.origin_campus_id;
    boardingStopId = reversed ? stops?.[stops.length - 1]?.stop_id ?? null : stops?.[0]?.stop_id ?? null;
  }
  if (!boardingStopId && trip.origin_campus_id) {
    const { data: fallbackStop } = await db
      .from("stops")
      .select("id")
      .eq("campus_id", trip.origin_campus_id)
      .limit(1)
      .maybeSingle();
    boardingStopId = fallbackStop?.id ?? null;
  }
  if (!boardingStopId) throw new InterCampusTripError("Origin boarding stop is missing.", 400);

  const studentIds = Array.from(new Set(input.studentIds));
  const teacherIds = Array.from(new Set(input.teacherIds));

  const { data: raw, error } = await db.rpc("super_admin_update_inter_campus_riders", {
    p_trip_id: tripId,
    p_boarding_stop_id: boardingStopId,
    p_student_ids: studentIds,
    p_teacher_ids: teacherIds,
    p_actor_id: actor.userId,
    p_actor_role: actor.role,
  });

  if (error) {
    if (isMissingSchemaError(error)) throw new InterCampusTripError("Inter-campus trips need the 20270122 database update.", 503);
    throw new InterCampusTripError("Could not update riders.", 500);
  }
  const data = raw as { ok?: boolean; status?: number; error?: string; busId?: number | null } | null;
  if (!data?.ok) {
    throw new InterCampusTripError(data?.error || "Could not update riders.", data?.status || 409);
  }

  await assignTripSeats(tripId, data.busId ?? (trip.bus_id != null ? Number(trip.bus_id) : null)).catch(() => 0);

  const { data: stuRows } = studentIds.length
    ? await db.from("students").select("user_id").in("id", studentIds)
    : { data: [] as { user_id: string | null }[] };
  const userIds = Array.from(
    new Set([
      ...((stuRows || []) as { user_id: string | null }[]).map((s) => s.user_id).filter(Boolean) as string[],
      ...teacherIds,
    ])
  );
  await bustFleetAndCommuterCaches([tripId], userIds);

  return { tripId };
}

/**
 * Cancels an unstarted inter-campus trip, releases all riders, notifies them, and logs the cancellation.
 */
export async function cancelInterCampusTrip(tripId: string, reason: string | undefined, actor: Actor) {
  const { data: trip } = await db
    .from("trips")
    .select("id, title, trip_date, departure_time, bus_id, driver_id, conductor_id, origin_campus_id, destination_campus_id")
    .eq("id", tripId)
    .maybeSingle();

  const [{ data: stuRes }, { data: teaRes }] = await Promise.all([
    db.from("bus_reservations").select("student:students(user_id)").eq("trip_id", tripId).neq("status", "CANCELLED"),
    db.from("teacher_reservations").select("user_id").eq("trip_id", tripId).neq("status", "CANCELLED"),
  ]);

  const { data: raw, error } = await db.rpc("super_admin_cancel_inter_campus_trip", {
    p_trip_id: tripId,
    p_reason: reason || "",
    p_actor_id: actor.userId,
    p_actor_role: actor.role,
  });

  if (error) {
    if (isMissingSchemaError(error)) throw new InterCampusTripError("Inter-campus trips need the 20270122 database update.", 503);
    throw new InterCampusTripError("Could not cancel trip.", 500);
  }
  const data = raw as { ok?: boolean; status?: number; error?: string; released?: number } | null;
  if (!data?.ok) {
    throw new InterCampusTripError(data?.error || "Could not cancel trip.", data?.status || 409);
  }

  const stuUsers = ((stuRes || []) as unknown as { student: { user_id: string | null } | null }[])
    .map((r) => r.student?.user_id)
    .filter(Boolean) as string[];
  const teaUsers = (teaRes || []).map((r) => r.user_id).filter(Boolean);
  const crewIds = [trip?.driver_id, trip?.conductor_id].filter(Boolean) as string[];
  const { data: staffRows } = crewIds.length
    ? await db.from("staff").select("user_id").in("id", crewIds)
    : { data: [] as { user_id: string | null }[] };
  const crewUsers = (staffRows || []).map((s) => s.user_id).filter(Boolean) as string[];

  const titleLabel = trip?.title || "Inter-campus shuttle";
  const when = trip?.departure_time ? `${trip.trip_date || ""} at ${formatClockReadable(hhmm(trip.departure_time))}` : trip?.trip_date || "";

  await Promise.all([
    notifyUsers(await filterRecipientsByRole(stuUsers, COMMUTER_ROLES), {
      title: "Inter-campus shuttle cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.${reason ? ` Reason: ${reason}` : ""}`,
      type: "INTER_CAMPUS_TRIP",
      url: "/portal",
    }),
    notifyUsers(await filterRecipientsByRole(teaUsers, ["teacher"]), {
      title: "Inter-campus shuttle cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.${reason ? ` Reason: ${reason}` : ""}`,
      type: "INTER_CAMPUS_TRIP",
      url: "/teacher",
    }),
    notifyUsers(crewUsers, {
      title: "Inter-campus shuttle duty cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.`,
      type: "INTER_CAMPUS_CREW",
      url: "/driver",
    }),
  ]).catch(() => {});

  await bustFleetAndCommuterCaches([tripId], [...stuUsers, ...teaUsers]);
  if (!trip?.id) {
    await writeAudit(actor, { action: "INTER_CAMPUS_TRIP_CANCELLED", entity: "Trip", entityId: tripId, reason: reason || null });
  }
  return { released: data.released ?? 0 };
}
