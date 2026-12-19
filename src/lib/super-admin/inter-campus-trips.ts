import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { createTripId } from "@/lib/id";
import { isSafeEntityId, isSafeId } from "@/lib/security/safe-id";
import { getRoute, type Coordinate } from "@/lib/road-distance";
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import { saveSuperAdminInterCampusRoute } from "@/lib/super-admin/routes";
import { assignTripSeats } from "@/lib/students/seating";
import { invalidateTripLive } from "@/lib/trips/live-snapshot";
import { STAFF_RAW_KEY } from "@/lib/transport-admin-data";
import { CLIENT_STATE_MASTER_KEY } from "@/lib/client-state-data";
import { notifyUsers } from "@/lib/notifications/notify";
import { COMMUTER_ROLES, filterRecipientsByRole } from "@/lib/notifications/recipients";
import { waitUntil } from "@vercel/functions";
import {
  computeDefaultRsvpCutoffIso,
  drainNotificationEmailOutbox,
  generateRsvpToken,
  queueInterCampusEmails,
} from "./inter-campus-rsvp";
import {
  addDaysToDate,
  buildFleetHoldWindows,
  computeArrivalHHMM,
  DEFAULT_TRIP_CUTOFF_MINUTES,
  defaultKeepBusBetweenDays,
  diffDays,
  MAX_INTER_CAMPUS_SPAN_DAYS,
  parseHHMM,
  planDailyRideOverrides,
  selectInterCampusConvoy,
  selectInterCampusRoute,
  type AllocatorBus,
  type AllocatorCrewAssignment,
  type AllocatorRoute,
  type AllocatorRouteStop,
  type AllocatorStaffMember,
  type AllocatorTripSlice,
  type BusCrewCandidate,
  type ConvoyBusAllocation,
  type ConvoyRiderInput,
  type OverrideMode,
  type PlannedOverrideEntry,
  type RegularShiftWindow,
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
const SAFE_ENTITY_ID_SCHEMA = z.string().trim().min(1).max(128).refine(isSafeEntityId, "Invalid identifier.");
const DATE_SCHEMA = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD.");
const TIME_SCHEMA = z.string().trim().regex(/^\d{2}:\d{2}$/, "Time must be HH:MM.");

const OVERRIDE_MODE_SCHEMA = z.enum(["SMART", "FULL_DAY"]).default("SMART");

export const InterCampusTripCreateSchema = z
  .object({
    title: z.string().trim().min(2, "Trip title is required.").max(120),
    tripDate: DATE_SCHEMA,
    departureTime: TIME_SCHEMA,
    originCampusId: SAFE_ID_SCHEMA,
    destinationCampusId: SAFE_ID_SCHEMA,
    studentIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(300).default([]),
    teacherIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(100).default([]),
    notes: z.string().trim().max(300).optional().nullable(),
    addReturnTrip: z.boolean().default(false),
    returnDate: DATE_SCHEMA.optional().nullable(),
    returnDepartureTime: TIME_SCHEMA.optional().nullable(),
    overrideMode: OVERRIDE_MODE_SCHEMA,
    keepBusBetweenDays: z.boolean().optional(),
    rsvpRequired: z.boolean().default(true),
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
  })
  .refine(
    (d) => {
      if (!d.addReturnTrip || !d.returnDate) return true;
      return d.returnDate >= d.tripDate;
    },
    { message: "Return trip date cannot be earlier than departure date.", path: ["returnDate"] }
  )
  .refine(
    (d) => {
      if (!d.addReturnTrip || !d.returnDate) return true;
      return diffDays(d.tripDate, d.returnDate) <= MAX_INTER_CAMPUS_SPAN_DAYS;
    },
    { message: `Return trip date must be within ${MAX_INTER_CAMPUS_SPAN_DAYS} days of departure.`, path: ["returnDate"] }
  );

export const InterCampusTripPreviewSchema = z
  .object({
    tripDate: DATE_SCHEMA,
    departureTime: TIME_SCHEMA,
    originCampusId: SAFE_ID_SCHEMA,
    destinationCampusId: SAFE_ID_SCHEMA,
    riderCount: z.coerce.number().int().min(1).max(400).optional(),
    studentIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(300).optional(),
    teacherIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(100).optional(),
    addReturnTrip: z.boolean().default(false),
    returnDate: DATE_SCHEMA.optional().nullable(),
    returnDepartureTime: TIME_SCHEMA.optional().nullable(),
    overrideMode: OVERRIDE_MODE_SCHEMA,
    keepBusBetweenDays: z.boolean().optional(),
    rsvpRequired: z.boolean().default(true),
  })
  .refine((d) => d.originCampusId !== d.destinationCampusId, {
    message: "Origin and destination campuses must be different.",
    path: ["destinationCampusId"],
  })
  .refine((d) => !d.addReturnTrip || Boolean(d.returnDepartureTime), {
    message: "Choose a return departure time.",
    path: ["returnDepartureTime"],
  })
  .refine(
    (d) => {
      if (!d.addReturnTrip || !d.returnDate) return true;
      return d.returnDate >= d.tripDate;
    },
    { message: "Return trip date cannot be earlier than departure date.", path: ["returnDate"] }
  )
  .refine(
    (d) => {
      if (!d.addReturnTrip || !d.returnDate) return true;
      return diffDays(d.tripDate, d.returnDate) <= MAX_INTER_CAMPUS_SPAN_DAYS;
    },
    { message: `Return trip date must be within ${MAX_INTER_CAMPUS_SPAN_DAYS} days of departure.`, path: ["returnDate"] }
  );

export const InterCampusTripRidersSchema = z
  .object({
    studentIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(300),
    teacherIds: z.array(SAFE_ENTITY_ID_SCHEMA).max(100),
    applyToPairedLeg: z.boolean().default(true),
  })
  .refine((d) => new Set(d.studentIds).size + new Set(d.teacherIds).size >= 1, {
    message: "At least one student or teacher must remain assigned.",
    path: ["studentIds"],
  });

export const InterCampusTripCancelSchema = z.object({
  reason: z.string().trim().max(300).optional(),
  applyToPairedLeg: z.boolean().default(true),
});

export interface InterCampusTripView {
  id: string;
  tripCode: string;
  tripGroupId: string;
  tripLeg: "SINGLE" | "OUTBOUND" | "RETURN";
  convoyIndex: number;
  convoySize: number;
  holdFleetUntilDate: string | null;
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
  pairedTripDate: string | null;
  pairedDepartureTime: string | null;
  pairedArrivalTime: string | null;
  pairedBusNumber: number | null;
  notes: string | null;
  studentIds: string[];
  teacherIds: string[];
  studentNames: string[];
  teacherNames: string[];
  totalRiders: number;
  rsvpRequired: boolean;
  rsvpCutoffAt: string | null;
  rsvpOptimizedAt: string | null;
  rsvpOptimizationNote: string | null;
  rsvpCounts: { accepted: number; invited: number; declined: number; expired: number };
  emailCounts: { sent: number; pending: number; failed: number };
}

export interface InterCampusWorkspaceData {
  ready: boolean;
  campuses: Array<{ id: string; name: string; code: string; hasCoordinates: boolean }>;
  students: Array<{ id: string; fullName: string; code: string | null; email: string | null; campusId: string | null; department: string | null; semester: string | null }>;
  teachers: Array<{ id: string; fullName: string; email: string | null; campusId: string | null }>;
  routes: Array<{ id: string; name: string; originCampusId: string | null; destinationCampusId: string | null; durationMins: number | null; distanceKm: number | null }>;
  trips: InterCampusTripView[];
}

export interface AllocationSummaryBus {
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
}

export interface ConvoyPreviewBus extends AllocationSummaryBus {
  convoyIndex: number;
  assignedStudentCount: number;
  assignedTeacherCount: number;
  assignedTotal: number;
  peakProtected: boolean;
}

export interface OverridePreviewSummary {
  regularRidesToPause: number;
  alreadyBoardedCount: number;
  walletHoldReleasePaise: number;
  riderConflicts: string[];
}

export interface AllocationPreviewResult {
  route: {
    id: string | null;
    name: string;
    mode: "DIRECT" | "REVERSED" | "AUTO_CREATE";
    distanceKm: number | null;
    durationMins: number;
  };
  outboundWindow: { tripDate: string; departureTime: string; arrivalTime: string };
  returnWindow: { tripDate: string; departureTime: string; arrivalTime: string } | null;
  spanDays: number;
  keepBusBetweenDays: boolean;
  overrideMode: OverrideMode;
  overridePlan: PlannedOverrideEntry[];
  overrideSummary: OverridePreviewSummary | null;
  requiredBusCount: number;
  totalCampusActiveBuses: number;
  freeBusCount: number;
  totalFreeCapacity: number;
  cutoffMinutes: number;
  convoy: ConvoyPreviewBus[];
  returnConvoy: ConvoyPreviewBus[];
  warnings: string[];
  allocation: AllocationSummaryBus | null;
  returnAllocation: AllocationSummaryBus | null;
  error: string | null;
}

const isMissingSchemaError = (err: { code?: string; message?: string } | null | undefined) =>
  Boolean(
    err &&
      (err.code === "42703" ||
        err.code === "PGRST204" ||
        err.code === "PGRST202" ||
        /trip_kind|trip_group_id|trip_rider_overrides|hold_fleet_until_date|convoy_index|convoy_size|super_admin_create_inter_campus_trip|super_admin_create_inter_campus_convoy|collapse_inter_campus_convoy|does not exist/i.test(
          err.message || ""
        ))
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

async function loadSchedulingState(startDate: string, endDate = startDate) {
  const safeEnd = endDate >= startDate ? endDate : startDate;
  const [
    { data: campuses },
    { data: routes },
    { data: routeStops },
    { data: stops },
    { data: buses },
    tripsRangeRes,
    holdsRes,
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
    (db as any)
      .from("trips")
      .select("id, bus_id, driver_id, conductor_id, route_id, shift_id, status, trip_date, departure_time, arrival_time, trip_kind, hold_fleet_until_date, return_trip_id")
      .gte("trip_date", startDate)
      .lte("trip_date", safeEnd),
    (db as any)
      .from("trips")
      .select("id, bus_id, driver_id, conductor_id, route_id, shift_id, status, trip_date, departure_time, arrival_time, trip_kind, hold_fleet_until_date, return_trip_id")
      .eq("trip_kind", "INTER_CAMPUS")
      .lt("trip_date", startDate)
      .gte("hold_fleet_until_date", startDate)
      .neq("status", "CANCELLED"),
    db.from("shifts").select("id, start_time, end_time, direction, is_active, is_special"),
    db.from("bus_crew_assignments").select("bus_id, driver_id, conductor_id"),
    db.from("staff").select("id, full_name, role, is_active, user_id").in("role", ["driver", "conductor"]),
    db.from("users").select("id, campus_id"),
  ]);

  let tripsRaw: any[] = [];
  if (tripsRangeRes.error && isMissingSchemaError(tripsRangeRes.error)) {
    const legacy = await db
      .from("trips")
      .select("id, bus_id, driver_id, conductor_id, route_id, shift_id, status, trip_date, departure_time, arrival_time, trip_kind")
      .gte("trip_date", startDate)
      .lte("trip_date", safeEnd);
    tripsRaw = legacy.data || [];
  } else {
    const seen = new Set<string>();
    for (const row of [...(tripsRangeRes.data || []), ...(holdsRes.error ? [] : holdsRes.data || [])]) {
      if (!row?.id || seen.has(row.id)) continue;
      seen.add(row.id);
      tripsRaw.push(row);
    }
  }

  // Fetch linked return legs for any outbound multi-day fleet holds so we know exact return arrival & status.
  const missingReturnIds = Array.from(
    new Set(
      tripsRaw
        .filter((t) => t.hold_fleet_until_date && t.return_trip_id && !tripsRaw.some((x) => x.id === t.return_trip_id))
        .map((t) => t.return_trip_id as string)
    )
  );
  const { data: extraReturns } = missingReturnIds.length
    ? await (db as any).from("trips").select("id, status, arrival_time, departure_time").in("id", missingReturnIds)
    : { data: [] as any[] };
  const returnInfoById = new Map<string, { status: string | null; arrivalMin: number | null }>();
  for (const t of [...tripsRaw, ...(extraReturns || [])]) {
    const arrMin = parseHHMM(t.arrival_time) ?? (parseHHMM(t.departure_time) != null ? parseHHMM(t.departure_time)! + 90 : null);
    returnInfoById.set(t.id, { status: t.status ?? null, arrivalMin: arrMin });
  }

  const shiftById = new Map((shifts || []).map((s) => [s.id, s]));
  const stopsByRouteId = new Map<string, AllocatorRouteStop[]>();
  for (const rs of routeStops || []) {
    if (!rs.route_id || !rs.stop_id) continue;
    const list = stopsByRouteId.get(rs.route_id) || [];
    list.push({ route_id: rs.route_id, stop_id: rs.stop_id, stop_order: Number(rs.stop_order || 0) });
    stopsByRouteId.set(rs.route_id, list);
  }

  const tripSlices: AllocatorTripSlice[] = [];
  for (const t of tripsRaw) {
    const sh = t.shift_id ? shiftById.get(t.shift_id) : null;
    const startMin = parseHHMM(sh?.start_time || t.departure_time);
    const endMin = parseHHMM(sh?.end_time || t.arrival_time) ?? (startMin != null ? startMin + 90 : null);
    if (startMin == null || endMin == null) continue;
    const retInfo = t.return_trip_id ? returnInfoById.get(t.return_trip_id) : undefined;
    tripSlices.push({
      id: t.id,
      busId: t.bus_id != null ? Number(t.bus_id) : null,
      driverId: t.driver_id ?? null,
      conductorId: t.conductor_id ?? null,
      routeId: t.route_id ?? null,
      status: t.status ?? null,
      startMin,
      endMin,
      tripDate: t.trip_date ?? startDate,
      tripKind: t.trip_kind ?? null,
      holdFleetUntilDate: t.hold_fleet_until_date ?? null,
      returnArrivalMin: retInfo?.arrivalMin ?? null,
      returnStatus: retInfo?.status ?? null,
    });
  }

  const regularShifts: RegularShiftWindow[] = (shifts || [])
    .filter((s) => s.is_active !== false && !s.is_special && (s.direction === "HOME_TO_CAMPUS" || s.direction === "CAMPUS_TO_HOME"))
    .map((s) => {
      const startMin = parseHHMM(s.start_time);
      const endMin = parseHHMM(s.end_time) ?? (startMin != null ? startMin + 75 : null);
      return startMin != null && endMin != null
        ? { direction: s.direction as "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME", startMin, endMin }
        : null;
    })
    .filter(Boolean) as RegularShiftWindow[];

  const regularCommuterWindows: TimeWindow[] = regularShifts.map((s) => ({ startMin: s.startMin, endMin: s.endMin }));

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
    regularShifts,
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
    db.from("buses").select("id, bus_number, capacity"),
    db.from("staff").select("id, full_name"),
  ]);

  let trips: any[] = [];
  const tripsWithConvoy = await (db as any)
    .from("trips")
    .select(
      "id, trip_code, trip_group_id, trip_leg, convoy_index, convoy_size, hold_fleet_until_date, rsvp_required, rsvp_cutoff_at, rsvp_optimized_at, rsvp_optimization_note, title, notes, trip_date, departure_time, arrival_time, status, trip_kind, origin_campus_id, destination_campus_id, route_id, bus_id, driver_id, conductor_id, return_trip_id"
    )
    .eq("trip_kind", "INTER_CAMPUS")
    .or(`trip_date.gte.${since},status.in.(SCHEDULED,DELAYED,IN_PROGRESS)`)
    .order("trip_date", { ascending: false });
  if (tripsWithConvoy.error && isMissingSchemaError(tripsWithConvoy.error)) {
    const tripsWithRsvp = await (db as any)
      .from("trips")
      .select(
        "id, trip_code, trip_group_id, trip_leg, hold_fleet_until_date, rsvp_required, rsvp_cutoff_at, rsvp_optimized_at, rsvp_optimization_note, title, notes, trip_date, departure_time, arrival_time, status, trip_kind, origin_campus_id, destination_campus_id, route_id, bus_id, driver_id, conductor_id, return_trip_id"
      )
      .eq("trip_kind", "INTER_CAMPUS")
      .or(`trip_date.gte.${since},status.in.(SCHEDULED,DELAYED,IN_PROGRESS)`)
      .order("trip_date", { ascending: false });
    if (tripsWithRsvp.error && isMissingSchemaError(tripsWithRsvp.error)) {
      const tripsWithGroup = await (db as any)
        .from("trips")
        .select(
          "id, trip_code, trip_group_id, trip_leg, hold_fleet_until_date, title, notes, trip_date, departure_time, arrival_time, status, trip_kind, origin_campus_id, destination_campus_id, route_id, bus_id, driver_id, conductor_id, return_trip_id"
        )
        .eq("trip_kind", "INTER_CAMPUS")
        .or(`trip_date.gte.${since},status.in.(SCHEDULED,DELAYED,IN_PROGRESS)`)
        .order("trip_date", { ascending: false });
      trips = tripsWithGroup.error ? [] : tripsWithGroup.data || [];
    } else {
      trips = tripsWithRsvp.data || [];
    }
  } else {
    trips = tripsWithConvoy.data || [];
  }

  const tripIds = trips.map((t) => t.id);
  const groupIds = Array.from(new Set(trips.map((t) => String(t.trip_group_id || t.id))));
  const tripById = new Map<string, any>(trips.map((t) => [t.id, t]));
  const outboundByReturnId = new Map<string, any>();
  for (const t of trips) {
    if (t.return_trip_id) outboundByReturnId.set(t.return_trip_id, t);
  }
  const [stuResWrap, teaResWrap, emailWrap] = tripIds.length
    ? await Promise.all([
        (db as any)
          .from("bus_reservations")
          .select("trip_id, student_id, status, rsvp_status")
          .in("trip_id", tripIds),
        (db as any)
          .from("teacher_reservations")
          .select("trip_id, user_id, status, rsvp_status")
          .in("trip_id", tripIds),
        (db as any)
          .from("notification_emails")
          .select("trip_group_id, status")
          .in("trip_group_id", groupIds),
      ])
    : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];

  const stuRes = stuResWrap.error?.code === "42703"
    ? (await db.from("bus_reservations").select("trip_id, student_id, status").in("trip_id", tripIds)).data
    : stuResWrap.data;
  const teaRes = teaResWrap.error?.code === "42703"
    ? (await db.from("teacher_reservations").select("trip_id, user_id, status").in("trip_id", tripIds)).data
    : teaResWrap.data;

  const rsvpByTrip = new Map<string, { accepted: number; invited: number; declined: number; expired: number }>();
  const bumpRsvp = (tid: string, st: string | null | undefined, rsvp: string | null | undefined) => {
    const cur = rsvpByTrip.get(tid) || { accepted: 0, invited: 0, declined: 0, expired: 0 };
    if (rsvp === "ACCEPTED") cur.accepted++;
    else if (rsvp === "INVITED") cur.invited++;
    else if (rsvp === "DECLINED") cur.declined++;
    else if (rsvp === "EXPIRED") cur.expired++;
    else if (st !== "CANCELLED") cur.accepted++;
    rsvpByTrip.set(tid, cur);
  };
  for (const r of (stuRes || []) as any[]) if (r.trip_id) bumpRsvp(r.trip_id, r.status, r.rsvp_status);
  for (const r of (teaRes || []) as any[]) if (r.trip_id) bumpRsvp(r.trip_id, r.status, r.rsvp_status);

  const emailByGroup = new Map<string, { sent: number; pending: number; failed: number }>();
  if (!emailWrap.error) {
    for (const e of (emailWrap.data || []) as any[]) {
      const gid = String(e.trip_group_id || "");
      if (!gid) continue;
      const cur = emailByGroup.get(gid) || { sent: 0, pending: 0, failed: 0 };
      if (e.status === "SENT") cur.sent++;
      else if (e.status === "PENDING" || e.status === "SENDING") cur.pending++;
      else if (e.status === "FAILED") cur.failed++;
      emailByGroup.set(gid, cur);
    }
  }

  const campusName = new Map((campuses || []).map((c) => [c.id, c.name || c.id]));
  const busById = new Map((buses || []).map((b) => [Number(b.id), b]));
  const routeById = new Map((routes || []).map((r) => [r.id, r]));
  const staffById = new Map((staff || []).map((s) => [s.id, s.full_name]));
  const studentName = new Map((students || []).map((s) => [String(s.id), s.full_name || "Student"]));
  const teacherName = new Map((teachers || []).map((t) => [t.id, t.full_name || t.email || "Teacher"]));

  const stuByTrip = new Map<string, string[]>();
  for (const r of (stuRes || []) as any[]) {
    if (!r.trip_id || !r.student_id || r.status === "CANCELLED") continue;
    const arr = stuByTrip.get(r.trip_id) || [];
    arr.push(r.student_id);
    stuByTrip.set(r.trip_id, arr);
  }
  const teaByTrip = new Map<string, string[]>();
  for (const r of (teaRes || []) as any[]) {
    if (!r.trip_id || !r.user_id || r.status === "CANCELLED") continue;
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
    trips: trips.map((t) => {
      const bus = t.bus_id != null ? busById.get(Number(t.bus_id)) : undefined;
      const route = t.route_id ? routeById.get(t.route_id) : undefined;
      const sIds = stuByTrip.get(t.id) || [];
      const tIds = teaByTrip.get(t.id) || [];
      const origId = t.origin_campus_id || "";
      const destId = t.destination_campus_id || "";
      const paired = t.return_trip_id ? tripById.get(t.return_trip_id) : outboundByReturnId.get(t.id);
      const pairedBus = paired?.bus_id != null ? busById.get(Number(paired.bus_id)) : undefined;
      const inferredLeg: InterCampusTripView["tripLeg"] =
        t.trip_leg === "OUTBOUND" || t.trip_leg === "RETURN" || t.trip_leg === "SINGLE"
          ? t.trip_leg
          : t.return_trip_id
            ? "OUTBOUND"
            : outboundByReturnId.has(t.id)
              ? "RETURN"
              : "SINGLE";
      return {
        id: t.id,
        tripCode: t.trip_code || "",
        tripGroupId: t.trip_group_id || (inferredLeg === "RETURN" && paired ? paired.id : t.id),
        tripLeg: inferredLeg,
        convoyIndex: Number(t.convoy_index || 1),
        convoySize: Number(t.convoy_size || 1),
        holdFleetUntilDate: t.hold_fleet_until_date ?? null,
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
        pairedTripDate: paired?.trip_date ?? null,
        pairedDepartureTime: paired?.departure_time ? hhmm(paired.departure_time) : null,
        pairedArrivalTime: paired?.arrival_time ? hhmm(paired.arrival_time) : null,
        pairedBusNumber: pairedBus ? Number(pairedBus.bus_number) : null,
        notes: t.notes ?? null,
        studentIds: sIds,
        teacherIds: tIds,
        studentNames: sIds.map((id) => studentName.get(id) || "Student"),
        teacherNames: tIds.map((id) => teacherName.get(id) || "Teacher"),
        totalRiders: sIds.length + tIds.length,
        rsvpRequired: Boolean(t.rsvp_required),
        rsvpCutoffAt: t.rsvp_cutoff_at ?? null,
        rsvpOptimizedAt: t.rsvp_optimized_at ?? null,
        rsvpOptimizationNote: t.rsvp_optimization_note ?? null,
        rsvpCounts: rsvpByTrip.get(t.id) || { accepted: 0, invited: 0, declined: 0, expired: 0 },
        emailCounts: emailByGroup.get(String(t.trip_group_id || (inferredLeg === "RETURN" && paired ? paired.id : t.id))) || {
          sent: 0,
          pending: 0,
          failed: 0,
        },
      };
    }),
  };
}

function toConvoyPreviewBus(c: ConvoyBusAllocation): ConvoyPreviewBus {
  return {
    convoyIndex: c.convoyIndex,
    busId: c.bus.id,
    busNumber: c.bus.busNumber,
    registrationNo: c.bus.registrationNo,
    capacity: c.bus.capacity,
    unusedSeats: c.unusedSeats,
    assignedStudentCount: c.assignedStudentCount,
    assignedTeacherCount: c.assignedTeacherCount,
    assignedTotal: c.assignedTotal,
    peakProtected: c.peakProtected,
    driverId: c.driver?.id ?? null,
    driverName: c.driver?.fullName ?? null,
    conductorId: c.conductor?.id ?? null,
    conductorName: c.conductor?.fullName ?? null,
    crewSource: c.crewSource,
    warnings: c.warnings,
  };
}

async function buildStudentCohortInputs(studentIds: string[]): Promise<ConvoyRiderInput[]> {
  if (studentIds.length === 0) return [];
  const { data } = await db
    .from("students_full")
    .select("id, department, semester")
    .in("id", studentIds);
  const byId = new Map(
    (data || []).map((s) => [String(s.id), `${s.department || ""}:${s.semester != null ? String(s.semester) : ""}`])
  );
  return studentIds.map((id) => ({ id, groupKey: byId.get(id) || null }));
}

/**
 * Counts existing regular daily rides that would be paused, already-boarded rides preserved,
 * wallet holds auto-released, and any overlapping inter-campus rider conflicts.
 */
async function computeOverrideImpactPreview(input: {
  studentIds: string[];
  teacherIds: string[];
  overridePlan: PlannedOverrideEntry[];
  tripDate: string;
  outboundWindow: TimeWindow;
  returnDate: string | null;
  returnWindow: TimeWindow | null;
}): Promise<OverridePreviewSummary> {
  const { studentIds, teacherIds, overridePlan, tripDate, outboundWindow, returnDate, returnWindow } = input;
  if ((studentIds.length === 0 && teacherIds.length === 0) || overridePlan.length === 0) {
    return { regularRidesToPause: 0, alreadyBoardedCount: 0, walletHoldReleasePaise: 0, riderConflicts: [] };
  }
  const dates = Array.from(new Set(overridePlan.map((e) => e.date)));
  const scopesByDate = new Map<string, Set<string>>();
  for (const e of overridePlan) {
    const set = scopesByDate.get(e.date) || new Set<string>();
    set.add(e.scope);
    scopesByDate.set(e.date, set);
  }
  const matchesOverride = (date: string, direction: string | null | undefined) => {
    const scopes = scopesByDate.get(date);
    if (!scopes) return false;
    return scopes.has("FULL_DAY") || (direction ? scopes.has(direction) : false);
  };

  const [stuRes, teaRes, shiftsRes, activeIcOv] = await Promise.all([
    studentIds.length
      ? db
          .from("bus_reservations")
          .select("id, status, shift_id, reservation_date, boarded_at, trip:trips(title, trip_kind, trip_date, departure_time, arrival_time)")
          .in("student_id", studentIds)
          .in("reservation_date", dates)
          .neq("status", "CANCELLED")
      : Promise.resolve({ data: [] as any[] }),
    teacherIds.length
      ? db
          .from("teacher_reservations")
          .select("id, status, shift_id, reservation_date, boarded_at, trip:trips(title, trip_kind, trip_date, departure_time, arrival_time)")
          .in("user_id", teacherIds)
          .in("reservation_date", dates)
          .neq("status", "CANCELLED")
      : Promise.resolve({ data: [] as any[] }),
    db.from("shifts").select("id, direction"),
    (db as any)
      .from("trip_rider_overrides")
      .select("override_date, reason, trip_id, scope")
      .eq("is_active", true)
      .in("override_date", dates)
      .eq("scope", "FULL_DAY"),
  ]);

  const shiftDir = new Map((shiftsRes.data || []).map((s) => [s.id, s.direction || ""]));
  let regularRidesToPause = 0;
  let alreadyBoardedCount = 0;
  const pausedResIds: string[] = [];
  const conflicts = new Set<string>();

  const checkIcOverlap = (legDate: string, legWin: TimeWindow, trip: any) => {
    if (!trip || trip.trip_kind !== "INTER_CAMPUS" || trip.trip_date !== legDate) return;
    const s = parseHHMM(trip.departure_time);
    const e = parseHHMM(trip.arrival_time) ?? (s != null ? s + 90 : null);
    if (s != null && e != null && legWin.startMin < e + 20 && s < legWin.endMin + 20) {
      conflicts.add(`Already booked on "${trip.title || "another inter-campus trip"}" on ${legDate}.`);
    }
  };

  for (const r of (stuRes.data || []) as any[]) {
    if (r.trip?.trip_kind === "INTER_CAMPUS") {
      checkIcOverlap(tripDate, outboundWindow, r.trip);
      if (returnDate && returnWindow) checkIcOverlap(returnDate, returnWindow, r.trip);
      continue;
    }
    if (!r.shift_id) continue;
    if (!matchesOverride(r.reservation_date, shiftDir.get(r.shift_id))) continue;
    if (r.status === "BOARDED" || r.status === "ALIGHTED" || r.status === "COMPLETED" || r.boarded_at) {
      alreadyBoardedCount++;
    } else if (r.status === "ASSIGNED" || r.status === "SEAT_SELECTED") {
      regularRidesToPause++;
      pausedResIds.push(String(r.id));
    }
  }

  for (const r of (teaRes.data || []) as any[]) {
    if (r.trip?.trip_kind === "INTER_CAMPUS") {
      checkIcOverlap(tripDate, outboundWindow, r.trip);
      if (returnDate && returnWindow) checkIcOverlap(returnDate, returnWindow, r.trip);
      continue;
    }
    if (!r.shift_id) continue;
    if (!matchesOverride(r.reservation_date, shiftDir.get(r.shift_id))) continue;
    if (r.status === "BOARDED" || r.boarded_at) {
      alreadyBoardedCount++;
    } else if (r.status === "ASSIGNED") {
      regularRidesToPause++;
    }
  }

  // Flag riders already away all day on another multi-day inter-campus trip.
  if (!activeIcOv.error && activeIcOv.data?.length) {
    const intermediateDates = new Set(dates.filter((d) => d > tripDate && (!returnDate || d < returnDate)));
    if (intermediateDates.size > 0) {
      for (const row of activeIcOv.data as any[]) {
        if (intermediateDates.has(row.override_date)) {
          conflicts.add(`One or more riders are already away on "${row.reason || "another inter-campus trip"}" on ${row.override_date}.`);
        }
      }
    }
  }

  let walletHoldReleasePaise = 0;
  if (pausedResIds.length > 0) {
    const { data: holds } = await db
      .from("fare_holds")
      .select("amount_paise")
      .in("reservation_id", pausedResIds)
      .eq("status", "HELD");
    walletHoldReleasePaise = (holds || []).reduce((acc, h) => acc + Number(h.amount_paise || 0), 0);
  }

  return {
    regularRidesToPause,
    alreadyBoardedCount,
    walletHoldReleasePaise,
    riderConflicts: Array.from(conflicts).slice(0, 5),
  };
}

/**
 * Dry-run preview of auto-allocated route, bus, crew, timings, and daily-ride overrides (never mutates DB).
 */
export async function previewInterCampusTripAllocation(
  input: z.infer<typeof InterCampusTripPreviewSchema>
): Promise<AllocationPreviewResult> {
  const effectiveReturnDate = input.addReturnTrip ? input.returnDate || input.tripDate : null;
  const spanDays = effectiveReturnDate ? Math.max(0, diffDays(input.tripDate, effectiveReturnDate)) : 0;
  const keepBusBetweenDays =
    input.keepBusBetweenDays ?? defaultKeepBusBetweenDays(input.tripDate, effectiveReturnDate);
  const overrideMode: OverrideMode = input.overrideMode ?? "SMART";
  const studentIds = Array.from(new Set(input.studentIds || []));
  const teacherIds = Array.from(new Set(input.teacherIds || []));
  const riderCount = Math.max(1, studentIds.length + teacherIds.length || input.riderCount || 1);

  const state = await loadSchedulingState(input.tripDate, effectiveReturnDate || input.tripDate);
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

  const routeMeta = {
    id: match?.route.id ?? null,
    name: match?.route.name || `${orig.name} → ${dest.name} (auto direct corridor)`,
    mode: (match?.mode ?? "AUTO_CREATE") as "DIRECT" | "REVERSED" | "AUTO_CREATE",
    distanceKm: estimated.distanceKm,
    durationMins: estimated.durationMins,
  };

  const outTime = computeArrivalHHMM(input.departureTime, estimated.durationMins);
  if (!outTime.ok) {
    return {
      route: routeMeta,
      outboundWindow: { tripDate: input.tripDate, departureTime: input.departureTime, arrivalTime: "--:--" },
      returnWindow: null,
      spanDays,
      keepBusBetweenDays,
      overrideMode,
      overridePlan: [],
      overrideSummary: null,
      requiredBusCount: 0,
      totalCampusActiveBuses: 0,
      freeBusCount: 0,
      totalFreeCapacity: 0,
      cutoffMinutes: DEFAULT_TRIP_CUTOFF_MINUTES,
      convoy: [],
      returnConvoy: [],
      warnings: [],
      allocation: null,
      returnAllocation: null,
      error: outTime.error,
    };
  }

  let returnWindow: AllocationPreviewResult["returnWindow"] = null;
  let retTime: Extract<ReturnType<typeof computeArrivalHHMM>, { ok: true }> | null = null;
  if (input.addReturnTrip && input.returnDepartureTime && effectiveReturnDate) {
    const computedRet = computeArrivalHHMM(input.returnDepartureTime, estimated.durationMins);
    if (!computedRet.ok) {
      return {
        route: routeMeta,
        outboundWindow: { tripDate: input.tripDate, departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
        returnWindow: null,
        spanDays,
        keepBusBetweenDays,
        overrideMode,
        overridePlan: [],
        overrideSummary: null,
        requiredBusCount: 0,
        totalCampusActiveBuses: 0,
        freeBusCount: 0,
        totalFreeCapacity: 0,
        cutoffMinutes: DEFAULT_TRIP_CUTOFF_MINUTES,
        convoy: [],
        returnConvoy: [],
        warnings: [],
        allocation: null,
        returnAllocation: null,
        error: computedRet.error,
      };
    }
    if (effectiveReturnDate === input.tripDate && computedRet.startMin < outTime.endMin + 15) {
      return {
        route: routeMeta,
        outboundWindow: { tripDate: input.tripDate, departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
        returnWindow: { tripDate: effectiveReturnDate, departureTime: computedRet.departureTime, arrivalTime: computedRet.arrivalTime },
        spanDays,
        keepBusBetweenDays,
        overrideMode,
        overridePlan: [],
        overrideSummary: null,
        requiredBusCount: 0,
        totalCampusActiveBuses: 0,
        freeBusCount: 0,
        totalFreeCapacity: 0,
        cutoffMinutes: DEFAULT_TRIP_CUTOFF_MINUTES,
        convoy: [],
        returnConvoy: [],
        warnings: [],
        allocation: null,
        returnAllocation: null,
        error: `Return departure must be at least 15 minutes after outbound arrival (${formatClockReadable(outTime.arrivalTime)}).`,
      };
    }
    retTime = computedRet;
    returnWindow = { tripDate: effectiveReturnDate, departureTime: computedRet.departureTime, arrivalTime: computedRet.arrivalTime };
  }

  const outboundDatedWindows = buildFleetHoldWindows({
    tripDate: input.tripDate,
    outboundWindow: { startMin: outTime.startMin, endMin: outTime.endMin },
    returnDate: effectiveReturnDate,
    returnWindow: retTime ? { startMin: retTime.startMin, endMin: retTime.endMin } : null,
    keepBusBetweenDays,
  });

  const studentInputs = await buildStudentCohortInputs(studentIds);
  const teacherInputs: ConvoyRiderInput[] = teacherIds.map((id) => ({ id }));
  const hasExplicitRiders = studentInputs.length + teacherInputs.length > 0;

  const convoyAlloc = selectInterCampusConvoy({
    originCampusId: input.originCampusId,
    students: studentInputs,
    teachers: teacherInputs,
    totalRidersOverride: hasExplicitRiders ? undefined : riderCount,
    datedWindows: outboundDatedWindows,
    buses: state.buses,
    existingTripsOnDate: state.tripSlices,
    crewAssignments: state.crewAssignments,
    staffById: state.staffById,
    userCampusByUserId: state.userCampusByUserId,
    peakWindowsByRouteId: state.peakWindowsByRouteId,
  });

  let returnConvoyPreview: ConvoyPreviewBus[] = [];
  let returnError: string | null = null;
  if (retTime && effectiveReturnDate && !keepBusBetweenDays) {
    const retWin = [{ date: effectiveReturnDate, startMin: retTime.startMin, endMin: retTime.endMin }];
    const destAlloc = selectInterCampusConvoy({
      originCampusId: input.destinationCampusId,
      students: studentInputs,
      teachers: teacherInputs,
      totalRidersOverride: hasExplicitRiders ? undefined : riderCount,
      datedWindows: retWin,
      buses: state.buses,
      existingTripsOnDate: state.tripSlices,
      crewAssignments: state.crewAssignments,
      staffById: state.staffById,
      userCampusByUserId: state.userCampusByUserId,
      peakWindowsByRouteId: state.peakWindowsByRouteId,
    });
    if (destAlloc.buses.length > 0) {
      returnConvoyPreview = destAlloc.buses.map(toConvoyPreviewBus);
    } else {
      const originFallback = selectInterCampusConvoy({
        originCampusId: input.originCampusId,
        students: studentInputs,
        teachers: teacherInputs,
        totalRidersOverride: hasExplicitRiders ? undefined : riderCount,
        datedWindows: retWin,
        buses: state.buses,
        existingTripsOnDate: state.tripSlices,
        crewAssignments: state.crewAssignments,
        staffById: state.staffById,
        userCampusByUserId: state.userCampusByUserId,
        peakWindowsByRouteId: state.peakWindowsByRouteId,
      });
      returnConvoyPreview = originFallback.buses.map(toConvoyPreviewBus);
      if (returnConvoyPreview.length === 0) {
        returnError = `Return trip (${effectiveReturnDate}): ${destAlloc.reasonIfEmpty || originFallback.reasonIfEmpty || "No free bus found."}`;
      }
    }
  }

  const overridePlan = planDailyRideOverrides({
    tripDate: input.tripDate,
    outboundWindow: { startMin: outTime.startMin, endMin: outTime.endMin },
    returnDate: effectiveReturnDate,
    returnWindow: retTime ? { startMin: retTime.startMin, endMin: retTime.endMin } : null,
    overrideMode,
    regularShifts: state.regularShifts,
  });

  const overrideSummary =
    studentIds.length > 0 || teacherIds.length > 0
      ? await computeOverrideImpactPreview({
          studentIds,
          teacherIds,
          overridePlan,
          tripDate: input.tripDate,
          outboundWindow: { startMin: outTime.startMin, endMin: outTime.endMin },
          returnDate: effectiveReturnDate,
          returnWindow: retTime ? { startMin: retTime.startMin, endMin: retTime.endMin } : null,
        }).catch(() => null)
      : null;

  const convoyPreview = convoyAlloc.buses.map(toConvoyPreviewBus);
  return {
    route: routeMeta,
    outboundWindow: { tripDate: input.tripDate, departureTime: outTime.departureTime, arrivalTime: outTime.arrivalTime },
    returnWindow,
    spanDays,
    keepBusBetweenDays,
    overrideMode,
    overridePlan,
    overrideSummary,
    requiredBusCount: convoyAlloc.requiredBusCount,
    totalCampusActiveBuses: convoyAlloc.totalCampusActiveBuses,
    freeBusCount: convoyAlloc.freeBusCount,
    totalFreeCapacity: convoyAlloc.totalFreeCapacity,
    cutoffMinutes: DEFAULT_TRIP_CUTOFF_MINUTES,
    convoy: convoyPreview,
    returnConvoy: returnConvoyPreview,
    warnings: convoyAlloc.warnings,
    allocation: convoyPreview[0] ?? null,
    returnAllocation: returnConvoyPreview[0] ?? null,
    error: convoyAlloc.reasonIfEmpty || returnError || overrideSummary?.riderConflicts[0] || null,
  };
}

/**
 * Atomically creates an occasional Campus-to-Campus trip (plus optional same-day or multi-day return leg)
 * with app auto-allocated route, bus, crew, seats, regular daily ride overrides, notifications, and audit trail.
 */
export async function createInterCampusTrips(
  input: z.infer<typeof InterCampusTripCreateSchema>,
  actor: Actor
) {
  if (input.tripDate < todayIst()) {
    throw new InterCampusTripError("Choose today or an upcoming date.", 400);
  }

  const effectiveReturnDate = input.addReturnTrip ? input.returnDate || input.tripDate : null;
  if (effectiveReturnDate && effectiveReturnDate < input.tripDate) {
    throw new InterCampusTripError("Return trip date cannot be earlier than departure date.", 400);
  }
  if (effectiveReturnDate && diffDays(input.tripDate, effectiveReturnDate) > MAX_INTER_CAMPUS_SPAN_DAYS) {
    throw new InterCampusTripError(`Return trip date must be within ${MAX_INTER_CAMPUS_SPAN_DAYS} days of departure.`, 400);
  }

  const keepBusBetweenDays =
    input.keepBusBetweenDays ?? defaultKeepBusBetweenDays(input.tripDate, effectiveReturnDate);
  const overrideMode: OverrideMode = input.overrideMode ?? "SMART";
  const studentIds = Array.from(new Set(input.studentIds));
  const teacherIds = Array.from(new Set(input.teacherIds));
  const totalRiders = studentIds.length + teacherIds.length;

  const state = await loadSchedulingState(input.tripDate, effectiveReturnDate || input.tripDate);
  const orig = state.campuses.find((c) => c.id === input.originCampusId);
  const dest = state.campuses.find((c) => c.id === input.destinationCampusId);
  if (!orig || !dest) throw new InterCampusTripError("Origin or destination campus not found.", 404);

  // Pre-check route timing and fleet availability BEFORE auto-creating a new corridor (avoids orphan routes).
  const existingRoute = selectInterCampusRoute(
    state.routes,
    state.stopsByRouteId,
    input.originCampusId,
    input.destinationCampusId
  );
  const preEst = existingRoute
    ? { distanceKm: existingRoute.totalDistanceKm, durationMins: existingRoute.estimatedDurationMins }
    : await estimateDirectRoute(orig, dest, state.stops);

  const preOutTime = computeArrivalHHMM(input.departureTime, preEst.durationMins);
  if (!preOutTime.ok) throw new InterCampusTripError(preOutTime.error, 400);

  let preRetTime: Extract<ReturnType<typeof computeArrivalHHMM>, { ok: true }> | null = null;
  if (input.addReturnTrip && input.returnDepartureTime && effectiveReturnDate) {
    const computedRet = computeArrivalHHMM(input.returnDepartureTime, preEst.durationMins);
    if (!computedRet.ok) throw new InterCampusTripError(computedRet.error, 400);
    if (effectiveReturnDate === input.tripDate && computedRet.startMin < preOutTime.endMin + 15) {
      throw new InterCampusTripError(
        `Return departure must be at least 15 minutes after outbound arrival (${formatClockReadable(preOutTime.arrivalTime)}).`,
        400
      );
    }
    preRetTime = computedRet;
  }

  const outboundDatedWindows = buildFleetHoldWindows({
    tripDate: input.tripDate,
    outboundWindow: { startMin: preOutTime.startMin, endMin: preOutTime.endMin },
    returnDate: effectiveReturnDate,
    returnWindow: preRetTime ? { startMin: preRetTime.startMin, endMin: preRetTime.endMin } : null,
    keepBusBetweenDays,
  });

  const studentInputs = await buildStudentCohortInputs(studentIds);
  const teacherInputs: ConvoyRiderInput[] = teacherIds.map((id) => ({ id }));

  const outboundConvoy = selectInterCampusConvoy({
    originCampusId: input.originCampusId,
    students: studentInputs,
    teachers: teacherInputs,
    datedWindows: outboundDatedWindows,
    buses: state.buses,
    existingTripsOnDate: state.tripSlices,
    crewAssignments: state.crewAssignments,
    staffById: state.staffById,
    userCampusByUserId: state.userCampusByUserId,
    peakWindowsByRouteId: state.peakWindowsByRouteId,
  });

  if (outboundConvoy.buses.length === 0) {
    throw new InterCampusTripError(
      outboundConvoy.reasonIfEmpty || "No suitable bus or convoy is free during that date/time window.",
      409
    );
  }

  let separateReturnConvoy: ConvoyBusAllocation[] = [];
  if (preRetTime && effectiveReturnDate && !keepBusBetweenDays) {
    const retWin = [{ date: effectiveReturnDate, startMin: preRetTime.startMin, endMin: preRetTime.endMin }];
    const destAlloc = selectInterCampusConvoy({
      originCampusId: input.destinationCampusId,
      students: studentInputs,
      teachers: teacherInputs,
      datedWindows: retWin,
      buses: state.buses,
      existingTripsOnDate: state.tripSlices,
      crewAssignments: state.crewAssignments,
      staffById: state.staffById,
      userCampusByUserId: state.userCampusByUserId,
      peakWindowsByRouteId: state.peakWindowsByRouteId,
    });
    const originFallback = destAlloc.buses.length
      ? destAlloc
      : selectInterCampusConvoy({
          originCampusId: input.originCampusId,
          students: studentInputs,
          teachers: teacherInputs,
          datedWindows: retWin,
          buses: state.buses,
          existingTripsOnDate: state.tripSlices,
          crewAssignments: state.crewAssignments,
          staffById: state.staffById,
          userCampusByUserId: state.userCampusByUserId,
          peakWindowsByRouteId: state.peakWindowsByRouteId,
        });
    if (originFallback.buses.length === 0) {
      throw new InterCampusTripError(
        `Return trip (${effectiveReturnDate}): ${destAlloc.reasonIfEmpty || originFallback.reasonIfEmpty || "No suitable bus is free."}`,
        409
      );
    }
    separateReturnConvoy = originFallback.buses;
  }

  // Always lock RSVP at the standard regular-trip cutoff (30 minutes before departure).
  const rsvpRequired = input.rsvpRequired !== false;
  let rsvpCutoffAt: string | null = null;
  if (rsvpRequired) {
    const depMs = new Date(`${input.tripDate}T${preOutTime.departureTime}:00+05:30`).getTime();
    const cutoffMs = depMs - DEFAULT_TRIP_CUTOFF_MINUTES * 60_000;
    if (cutoffMs < Date.now() + 5 * 60_000) {
      throw new InterCampusTripError(
        `Trips asking for RSVP must depart at least ${DEFAULT_TRIP_CUTOFF_MINUTES + 5} minutes from now (or switch off confirmation for mandatory trips).`,
        400
      );
    }
    rsvpCutoffAt = computeDefaultRsvpCutoffIso(input.tripDate, preOutTime.departureTime);
  }

  // Now safe to ensure route exists.
  const outboundRoute =
    existingRoute || (await ensureInterCampusRoute(input.originCampusId, input.destinationCampusId, state, actor));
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

  let returnRoute: RouteMatch | null = null;
  let retTime: Extract<ReturnType<typeof computeArrivalHHMM>, { ok: true }> | null = null;
  if (input.addReturnTrip && input.returnDepartureTime && effectiveReturnDate) {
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
    if (effectiveReturnDate === input.tripDate && computedRet.startMin < outTime.endMin + 15) {
      throw new InterCampusTripError(
        `Return departure must be at least 15 minutes after outbound arrival (${formatClockReadable(outTime.arrivalTime)}).`,
        400
      );
    }
    retTime = computedRet;
  }

  const overrideEntries = planDailyRideOverrides({
    tripDate: input.tripDate,
    outboundWindow: { startMin: outTime.startMin, endMin: outTime.endMin },
    returnDate: effectiveReturnDate,
    returnWindow: retTime ? { startMin: retTime.startMin, endMin: retTime.endMin } : null,
    overrideMode,
    regularShifts: state.regularShifts,
  });

  const holdFleetUntilDate =
    retTime && effectiveReturnDate && effectiveReturnDate > input.tripDate && keepBusBetweenDays
      ? effectiveReturnDate
      : null;

  // Generate unique 256-bit RSVP tokens per rider (only SHA-256 hashes enter `trips` / reservations).
  const rawTokenByStudentId = new Map<string, string>();
  const hashByStudentId = new Map<string, string>();
  const rawTokenByTeacherId = new Map<string, string>();
  const hashByTeacherId = new Map<string, string>();
  if (rsvpRequired) {
    for (const sid of studentIds) {
      const tok = generateRsvpToken();
      rawTokenByStudentId.set(sid, tok.raw);
      hashByStudentId.set(sid, tok.hash);
    }
    for (const tid of teacherIds) {
      const tok = generateRsvpToken();
      rawTokenByTeacherId.set(tid, tok.raw);
      hashByTeacherId.set(tid, tok.hash);
    }
  }

  const outboundBuses = outboundConvoy.buses;
  const returnBuses =
    retTime && effectiveReturnDate
      ? keepBusBetweenDays
        ? outboundBuses
        : separateReturnConvoy
      : [];
  const compactDate = input.tripDate.replace(/-/g, "");
  const outTripIdsPlanned = outboundBuses.map(() => createTripId());
  const tripGroupId = outTripIdsPlanned[0];
  const isConvoy = outboundBuses.length > 1;

  const outboundPayloads = outboundBuses.map((leg, idx) => {
    const legTripId = outTripIdsPlanned[idx];
    const legStuHashes: Record<string, string> = {};
    const legTeaHashes: Record<string, string> = {};
    if (rsvpRequired) {
      for (const sid of leg.studentIds) if (hashByStudentId.has(sid)) legStuHashes[sid] = hashByStudentId.get(sid)!;
      for (const tid of leg.teacherIds) if (hashByTeacherId.has(tid)) legTeaHashes[tid] = hashByTeacherId.get(tid)!;
    }
    return {
      tripId: legTripId,
      tripCode: `IC-${compactDate}-B${leg.bus.busNumber}-${outTime.departureTime.replace(":", "")}-${legTripId.slice(-4).toUpperCase()}`,
      tripGroupId,
      tripLeg: retTime ? "OUTBOUND" : "SINGLE",
      holdFleetUntilDate,
      rsvpRequired,
      rsvpCutoffAt,
      overrideMode,
      overrideEntries,
      studentTokenHashes: legStuHashes,
      teacherTokenHashes: legTeaHashes,
      title: isConvoy ? `${input.title} (Bus ${idx + 1}/${outboundBuses.length})` : input.title,
      notes: input.notes ?? null,
      tripDate: input.tripDate,
      departureTime: outTime.departureTime,
      arrivalTime: outTime.arrivalTime,
      originCampusId: input.originCampusId,
      destinationCampusId: input.destinationCampusId,
      routeId: outboundRoute.route.id,
      busId: leg.bus.id,
      driverId: leg.driver?.id ?? null,
      conductorId: leg.conductor?.id ?? null,
      boardingStopId: outboundRoute.boardingStopId,
      studentIds: leg.studentIds,
      teacherIds: leg.teacherIds,
    };
  });

  const returnPayloads =
    retTime && returnRoute && effectiveReturnDate
      ? returnBuses.map((leg, idx) => {
          const retTripId = createTripId();
          const compactRetDate = effectiveReturnDate.replace(/-/g, "");
          const isRetConvoy = returnBuses.length > 1;
          return {
            tripId: retTripId,
            tripCode: `IC-${compactRetDate}-B${leg.bus.busNumber}-${retTime.departureTime.replace(":", "")}-${retTripId.slice(-4).toUpperCase()}`,
            tripGroupId,
            tripLeg: "RETURN",
            holdFleetUntilDate: null,
            rsvpRequired,
            rsvpCutoffAt,
            overrideMode,
            overrideEntries: [],
            title: isRetConvoy
              ? `${input.title} (Return · Bus ${idx + 1}/${returnBuses.length})`
              : `${input.title} (Return)`,
            notes: input.notes ?? null,
            tripDate: effectiveReturnDate,
            departureTime: retTime.departureTime,
            arrivalTime: retTime.arrivalTime,
            originCampusId: input.destinationCampusId,
            destinationCampusId: input.originCampusId,
            routeId: returnRoute.route.id,
            busId: leg.bus.id,
            driverId: leg.driver?.id ?? null,
            conductorId: leg.conductor?.id ?? null,
            boardingStopId: returnRoute.boardingStopId,
            studentIds: leg.studentIds,
            teacherIds: leg.teacherIds,
          };
        })
      : [];

  const { data: raw, error } = await (db as any).rpc("super_admin_create_inter_campus_convoy", {
    p_outbound_legs: outboundPayloads,
    p_return_legs: returnPayloads,
    p_actor_id: actor.userId,
    p_actor_role: actor.role,
  });

  if (error) {
    if (isMissingSchemaError(error)) {
      throw new InterCampusTripError("Inter-campus convoy scheduling needs the 20270125 database update.", 503);
    }
    throw new InterCampusTripError("Could not schedule the inter-campus trip.", 500);
  }

  const rpcData = raw as {
    ok?: boolean;
    status?: number;
    code?: string;
    error?: string;
    tripGroupId?: string;
    outboundTripIds?: string[];
    returnTripIds?: string[];
    overrides?: Record<string, number> | null;
  } | null;

  if (!rpcData?.ok || !rpcData.outboundTripIds?.length) {
    throw new InterCampusTripError(
      rpcData?.error || "Could not allocate the requested convoy buses. Please refresh and try again.",
      rpcData?.status || 409
    );
  }

  const createdOutIds = rpcData.outboundTripIds;
  const createdRetIds = rpcData.returnTripIds || [];
  const allCreatedTripIds = [...createdOutIds, ...createdRetIds];
  const combinedWarnings = Array.from(
    new Set([
      ...outboundConvoy.warnings,
      ...(keepBusBetweenDays ? [] : returnBuses.flatMap((b) => b.warnings)),
    ])
  );

  await Promise.all([
    ...createdOutIds.map((id, i) => assignTripSeats(id, outboundBuses[i]?.bus.id ?? null).catch(() => 0)),
    ...createdRetIds.map((id, i) => assignTripSeats(id, returnBuses[i]?.bus.id ?? null).catch(() => 0)),
  ]);

  const [stuUsersRes, teaUsersRes, campusStaffRes] = await Promise.all([
    studentIds.length
      ? db.from("students_full").select("id, user_id, email, full_name").in("id", studentIds)
      : Promise.resolve({ data: [] as { id: string; user_id: string | null; email: string | null; full_name: string | null }[] }),
    teacherIds.length
      ? db.from("users").select("id, email, full_name").in("id", teacherIds)
      : Promise.resolve({ data: [] as { id: string; email: string | null; full_name: string | null }[] }),
    db
      .from("users")
      .select("id")
      .in("role", ["transport_admin", "transport_manager"])
      .in("campus_id", [input.originCampusId, input.destinationCampusId]),
  ]);

  const stuFullRows = (stuUsersRes.data || []) as { id: string; user_id: string | null; email: string | null; full_name: string | null }[];
  const teaFullRows = (teaUsersRes.data || []) as { id: string; email: string | null; full_name: string | null }[];
  const studentUserIds = stuFullRows.map((s) => s.user_id).filter(Boolean) as string[];
  const safeStudentUsers = await filterRecipientsByRole(studentUserIds, COMMUTER_ROLES);
  const safeTeacherUsers = await filterRecipientsByRole(teacherIds, ["teacher"]);
  const crewUserIds = Array.from(
    new Set(
      [...outboundBuses, ...returnBuses]
        .flatMap((leg) => [leg.driver?.userId, leg.conductor?.userId])
        .filter(Boolean) as string[]
    )
  );
  const transportStaffUserIds = (campusStaffRes.data || []).map((u) => u.id).filter(Boolean);

  const busNumByStudentId = new Map<string, number>();
  const busNumByTeacherId = new Map<string, number>();
  for (const leg of outboundBuses) {
    for (const sid of leg.studentIds) busNumByStudentId.set(sid, leg.bus.busNumber);
    for (const tid of leg.teacherIds) busNumByTeacherId.set(tid, leg.bus.busNumber);
  }

  const busNumbers = outboundBuses.map((b) => b.bus.busNumber);
  const returnBusNumbers = returnBuses.map((b) => b.bus.busNumber);
  const busLabelAll = busNumbers.length > 1 ? `Buses ${busNumbers.join(", ")}` : `Bus ${busNumbers[0]}`;
  const returnPhrase =
    retTime && effectiveReturnDate
      ? effectiveReturnDate === input.tripDate
        ? ` (return at ${formatClockReadable(retTime.departureTime)})`
        : ` (return ${effectiveReturnDate} at ${formatClockReadable(retTime.departureTime)}${
            !keepBusBetweenDays && returnBusNumbers.length > 0
              ? ` on ${returnBusNumbers.length > 1 ? `Buses ${returnBusNumbers.join(", ")}` : `Bus ${returnBusNumbers[0]}`}`
              : ""
          })`
      : "";
  const legSummary = `${input.title}: ${busLabelAll} · ${orig.name} → ${dest.name} on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${returnPhrase}`;
  const cutoffHuman = rsvpCutoffAt
    ? new Date(rsvpCutoffAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) + " IST"
    : null;
  const overrideNotice = rsvpRequired
    ? ` Please accept or decline by ${cutoffHuman} (30 min before departure) — your regular daily bus stays unchanged unless you accept.`
    : overrideEntries.length > 0
      ? " Conflicting regular daily rides are paused automatically and will not be charged."
      : "";
  const fleetHoldNote = holdFleetUntilDate
    ? ` ${busLabelAll} reserved until ${holdFleetUntilDate}.`
    : "";

  // Queue durable email invitations (paced sequentially by cron; immediate burst via waitUntil for <= 12 riders).
  const emailItems = [
    ...stuFullRows
      .filter((s) => s.email)
      .map((s) => ({
        dedupeKey: `ic_invite:${tripGroupId}:${s.user_id || s.id}`,
        tripGroupId,
        recipientUserId: s.user_id,
        recipientEmail: s.email!,
        template: (rsvpRequired ? "IC_INVITE" : "IC_FINAL_BUS") as "IC_INVITE" | "IC_FINAL_BUS",
        rawToken: rsvpRequired ? rawTokenByStudentId.get(s.id) ?? null : null,
        payload: {
          recipientName: s.full_name,
          title: input.title,
          originCampusName: orig.name,
          destinationCampusName: dest.name,
          tripDateLabel: input.tripDate,
          departureTimeLabel: formatClockReadable(outTime.departureTime),
          returnDateLabel: retTime && effectiveReturnDate ? effectiveReturnDate : null,
          returnTimeLabel: retTime ? formatClockReadable(retTime.departureTime) : null,
          cutoffLabel: rsvpRequired ? cutoffHuman : null,
          busLabel: rsvpRequired ? null : `Bus ${busNumByStudentId.get(s.id) ?? busNumbers[0]}`,
          overrideSummary: rsvpRequired
            ? "Accepting pauses conflicting regular daily rides with zero charge. Declining keeps your regular daily bus."
            : overrideEntries.length > 0
              ? "Conflicting regular daily rides are paused automatically with zero charge."
              : null,
        },
      })),
    ...teaFullRows
      .filter((t) => t.email)
      .map((t) => ({
        dedupeKey: `ic_invite:${tripGroupId}:${t.id}`,
        tripGroupId,
        recipientUserId: t.id,
        recipientEmail: t.email!,
        template: (rsvpRequired ? "IC_INVITE" : "IC_FINAL_BUS") as "IC_INVITE" | "IC_FINAL_BUS",
        rawToken: rsvpRequired ? rawTokenByTeacherId.get(t.id) ?? null : null,
        payload: {
          recipientName: t.full_name,
          title: input.title,
          originCampusName: orig.name,
          destinationCampusName: dest.name,
          tripDateLabel: input.tripDate,
          departureTimeLabel: formatClockReadable(outTime.departureTime),
          returnDateLabel: retTime && effectiveReturnDate ? effectiveReturnDate : null,
          returnTimeLabel: retTime ? formatClockReadable(retTime.departureTime) : null,
          cutoffLabel: rsvpRequired ? cutoffHuman : null,
          busLabel: rsvpRequired ? null : `Bus ${busNumByTeacherId.get(t.id) ?? busNumbers[0]}`,
          overrideSummary: rsvpRequired
            ? "Accepting reserves a front faculty seat and pauses conflicting regular rides."
            : "Front seats are reserved for faculty.",
          portalPath: "/teacher/commute" as const,
        },
      })),
  ];

  const { queued: emailsQueued } = await queueInterCampusEmails(emailItems);
  if (emailsQueued > 0 && emailsQueued <= 12) {
    waitUntil(drainNotificationEmailOutbox(emailsQueued).catch(() => {}));
  }

  // Transit isolation invariant: never expose raw trip_id, trip_code, or trip_group_id to students or teachers.
  await Promise.all([
    notifyUsers(safeStudentUsers, {
      title: rsvpRequired ? "Congratulations — inter-campus trip invite!" : "Inter-campus shuttle scheduled",
      message: rsvpRequired
        ? `You are invited to ${input.title} (${orig.name} → ${dest.name}) on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${returnPhrase}.${overrideNotice}`
        : `You are booked on ${input.title} (${orig.name} → ${dest.name}) on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${returnPhrase}.${overrideNotice} Check My Commute for your assigned bus.`,
      type: "INTER_CAMPUS_TRIP",
      url: "/portal",
    }),
    notifyUsers(safeTeacherUsers, {
      title: rsvpRequired ? "Inter-campus trip invitation" : "Inter-campus shuttle scheduled",
      message: rsvpRequired
        ? `You are invited to ${input.title} (${orig.name} → ${dest.name}) on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${returnPhrase}.${overrideNotice}`
        : `You are booked on ${input.title} (${orig.name} → ${dest.name}) on ${input.tripDate} at ${formatClockReadable(outTime.departureTime)}${returnPhrase}.${overrideNotice} Front seats are reserved for faculty.`,
      type: "INTER_CAMPUS_TRIP",
      url: "/teacher/commute",
    }),
    notifyUsers(crewUserIds, {
      title: "Inter-campus trip duty assigned",
      message: `${legSummary} (${totalRiders} ${rsvpRequired ? "invited" : "riders"}).${fleetHoldNote}${rsvpRequired ? " Final bus size locks at cutoff." : ""} Open Crew Duty for your route manifest.`,
      type: "INTER_CAMPUS_CREW",
      url: "/driver",
    }),
    notifyUsers(transportStaffUserIds, {
      title: "Inter-campus trip using campus fleet",
      message: `Super Admin scheduled ${legSummary} (${totalRiders} ${rsvpRequired ? "invited" : "riders"}).${fleetHoldNote}`,
      type: "INTER_CAMPUS_CREW",
      url: "/transport-admin/trips",
    }),
  ]).catch(() => {});

  await bustFleetAndCommuterCaches(allCreatedTripIds, [...safeStudentUsers, ...safeTeacherUsers]);

  return {
    tripId: createdOutIds[0],
    outboundTripIds: createdOutIds,
    returnTripId: createdRetIds[0] ?? null,
    returnTripIds: createdRetIds,
    busNumber: busNumbers[0],
    busNumbers,
    convoySize: busNumbers.length,
    returnBusNumber: returnBusNumbers[0] ?? null,
    returnBusNumbers,
    routeName: outboundRoute.route.name,
    warnings: combinedWarnings,
    overrides: rpcData.overrides ?? null,
    rsvpRequired,
    rsvpCutoffAt,
    emailsQueued,
  };
}

async function resolveBoardingStopIdForTrip(trip: {
  route_id: string | null;
  origin_campus_id: string | null;
}): Promise<string | null> {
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
  return boardingStopId;
}

/**
 * Updates students and teachers on an upcoming or active inter-campus trip within bus capacity.
 * When applyToPairedLeg is true (default), syncs the directly paired return/outbound leg (never sibling convoy buses),
 * sends congratulations/invite emails + fresh RSVP tokens to newly added riders, and sends
 * "We regret to inform you" removal emails to dropped riders (while cancelling their pending invites).
 */
export async function updateInterCampusTripRiders(
  tripId: string,
  input: z.infer<typeof InterCampusTripRidersSchema>,
  actor: Actor
) {
  const { data: trip, error: tErr } = await (db as any)
    .from("trips")
    .select(
      "id, title, trip_date, departure_time, trip_leg, route_id, bus_id, origin_campus_id, destination_campus_id, trip_kind, return_trip_id, trip_group_id, rsvp_required, rsvp_cutoff_at, manifest_locked"
    )
    .eq("id", tripId)
    .maybeSingle();

  if (tErr) {
    if (isMissingSchemaError(tErr)) throw new InterCampusTripError("Inter-campus trips need the 20270126 database update.", 503);
    throw new InterCampusTripError("Could not load trip.", 500);
  }
  if (!trip || trip.trip_kind !== "INTER_CAMPUS") {
    throw new InterCampusTripError("Inter-campus trip not found.", 404);
  }

  const groupId = String(trip.trip_group_id || trip.id);
  const boardingStopId = await resolveBoardingStopIdForTrip(trip);
  if (!boardingStopId) throw new InterCampusTripError("Origin boarding stop is missing.", 400);

  let pairedTrip: any = null;
  let pairedBoardingStopId: string | null = null;
  const pairedLookup = trip.return_trip_id
    ? (db as any)
        .from("trips")
        .select("id, route_id, origin_campus_id, destination_campus_id, trip_date, departure_time, trip_leg, status")
        .eq("id", trip.return_trip_id)
        .maybeSingle()
    : (db as any)
        .from("trips")
        .select("id, route_id, origin_campus_id, destination_campus_id, trip_date, departure_time, trip_leg, status")
        .eq("return_trip_id", tripId)
        .limit(1)
        .maybeSingle();
  const { data: pairedDirect } = await pairedLookup;
  pairedTrip = pairedDirect || null;
  if (input.applyToPairedLeg && pairedTrip) {
    pairedBoardingStopId = await resolveBoardingStopIdForTrip(pairedTrip);
  }

  const studentIds = Array.from(new Set(input.studentIds));
  const teacherIds = Array.from(new Set(input.teacherIds));

  // Pre-generate 256-bit RSVP tokens for any rider not currently active on this leg (only hashes reach Postgres).
  const [{ data: oldStu }, { data: oldTea }] = await Promise.all([
    db.from("bus_reservations").select("student_id").eq("trip_id", tripId).neq("status", "CANCELLED"),
    db.from("teacher_reservations").select("user_id").eq("trip_id", tripId).neq("status", "CANCELLED"),
  ]);
  const oldStuSet = new Set((oldStu || []).map((r) => String(r.student_id)));
  const oldTeaSet = new Set((oldTea || []).map((r) => String(r.user_id)));

  const willInvite = Boolean(
    trip.rsvp_required &&
      !trip.manifest_locked &&
      (!trip.rsvp_cutoff_at || Date.now() < new Date(trip.rsvp_cutoff_at).getTime())
  );

  const rawTokenByStudentId = new Map<string, string>();
  const studentTokenHashes: Record<string, string> = {};
  const rawTokenByTeacherId = new Map<string, string>();
  const teacherTokenHashes: Record<string, string> = {};
  if (willInvite) {
    for (const sid of studentIds) {
      if (oldStuSet.has(sid)) continue;
      const tok = generateRsvpToken();
      rawTokenByStudentId.set(sid, tok.raw);
      studentTokenHashes[sid] = tok.hash;
    }
    for (const tid of teacherIds) {
      if (oldTeaSet.has(tid)) continue;
      const tok = generateRsvpToken();
      rawTokenByTeacherId.set(tid, tok.raw);
      teacherTokenHashes[tid] = tok.hash;
    }
  }

  const { data: raw, error } = await (db as any).rpc("super_admin_update_inter_campus_riders", {
    p_trip_id: tripId,
    p_boarding_stop_id: boardingStopId,
    p_student_ids: studentIds,
    p_teacher_ids: teacherIds,
    p_actor_id: actor.userId,
    p_actor_role: actor.role,
    p_apply_paired: input.applyToPairedLeg ?? true,
    p_paired_boarding_stop_id: pairedBoardingStopId,
    p_student_token_hashes: studentTokenHashes,
    p_teacher_token_hashes: teacherTokenHashes,
  });

  if (error) {
    if (isMissingSchemaError(error)) throw new InterCampusTripError("Inter-campus trips need the 20270126 database update.", 503);
    throw new InterCampusTripError("Could not update riders.", 500);
  }
  const data = raw as {
    ok?: boolean;
    status?: number;
    error?: string;
    busId?: number | null;
    updatedTripIds?: string[];
    inviteMode?: boolean;
    addedStudentIds?: string[];
    addedTeacherIds?: string[];
    removedStudentIds?: string[];
    removedTeacherIds?: string[];
    restored?: { studentsRestored?: number; teachersRestored?: number; studentsSkipped?: number; teachersSkipped?: number };
  } | null;
  if (!data?.ok) {
    throw new InterCampusTripError(data?.error || "Could not update riders.", data?.status || 409);
  }

  const updatedTripIds = data.updatedTripIds?.length ? data.updatedTripIds : [tripId];
  const addedStuIds = data.addedStudentIds ?? studentIds.filter((id) => !oldStuSet.has(id));
  const addedTeaIds = data.addedTeacherIds ?? teacherIds.filter((id) => !oldTeaSet.has(id));
  const removedStuIds = data.removedStudentIds ?? Array.from(oldStuSet).filter((id) => !studentIds.includes(id));
  const removedTeaIds = data.removedTeacherIds ?? Array.from(oldTeaSet).filter((id) => !teacherIds.includes(id));
  const inviteMode = data.inviteMode ?? willInvite;

  await Promise.all(
    updatedTripIds.map((id) => assignTripSeats(id, data.busId ?? (trip.bus_id != null ? Number(trip.bus_id) : null)).catch(() => 0))
  );

  const allAffectedStuIds = Array.from(new Set([...studentIds, ...removedStuIds]));
  const allAffectedTeaIds = Array.from(new Set([...teacherIds, ...removedTeaIds]));
  const [stuRes, teaRes, campusesRes, busRes] = await Promise.all([
    allAffectedStuIds.length
      ? db.from("students_full").select("id, user_id, email, full_name").in("id", allAffectedStuIds)
      : Promise.resolve({ data: [] as { id: string; user_id: string | null; email: string | null; full_name: string | null }[] }),
    allAffectedTeaIds.length
      ? db.from("users").select("id, email, full_name").in("id", allAffectedTeaIds)
      : Promise.resolve({ data: [] as { id: string; email: string | null; full_name: string | null }[] }),
    db.from("campuses").select("id, name").in("id", [trip.origin_campus_id, trip.destination_campus_id].filter(Boolean) as string[]),
    trip.bus_id != null ? db.from("buses").select("bus_number").eq("id", trip.bus_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const stuRows = (stuRes.data || []) as { id: string; user_id: string | null; email: string | null; full_name: string | null }[];
  const teaRows = (teaRes.data || []) as { id: string; email: string | null; full_name: string | null }[];
  const stuById = new Map(stuRows.map((s) => [String(s.id), s]));
  const teaById = new Map(teaRows.map((t) => [String(t.id), t]));
  const campMap = new Map((campusesRes.data || []).map((c) => [c.id, c.name || c.id]));

  const primaryTrip = trip.trip_leg === "RETURN" && pairedTrip ? pairedTrip : trip;
  const returnLeg = trip.trip_leg === "RETURN" ? trip : pairedTrip && pairedTrip.status !== "CANCELLED" ? pairedTrip : null;
  const titleLabel = primaryTrip.title || trip.title || "Inter-campus shuttle";
  const origName = campMap.get(primaryTrip.origin_campus_id) || "Origin campus";
  const destName = campMap.get(primaryTrip.destination_campus_id) || "Destination campus";
  const depTimeLabel = primaryTrip.departure_time ? formatClockReadable(hhmm(primaryTrip.departure_time)) : "";
  const retDateLabel = input.applyToPairedLeg !== false && returnLeg?.trip_date ? String(returnLeg.trip_date) : null;
  const retTimeLabel = input.applyToPairedLeg !== false && returnLeg?.departure_time ? formatClockReadable(hhmm(returnLeg.departure_time)) : null;
  const busLabel = busRes.data ? `Bus ${busRes.data.bus_number}` : "Assigned bus";
  const cutoffHuman =
    inviteMode && trip.rsvp_cutoff_at
      ? new Date(trip.rsvp_cutoff_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) + " IST"
      : null;

  const editTag = Date.now().toString(36);
  let emailsQueued = 0;

  // Cancel any unsent invite/reminder emails for removed riders and wipe encrypted tokens before sending IC_REMOVED.
  const rmStuUsers = removedStuIds.map((id) => stuById.get(id)?.user_id).filter(Boolean) as string[];
  const allRemovedUsers = Array.from(new Set([...rmStuUsers, ...removedTeaIds]));
  if (allRemovedUsers.length > 0) {
    await (db as any)
      .from("notification_emails")
      .update({ status: "CANCELLED", encrypted_token: null, last_error: "Removed by Super Admin" })
      .eq("trip_group_id", groupId)
      .in("recipient_user_id", allRemovedUsers)
      .in("template", ["IC_INVITE", "IC_REMINDER"])
      .eq("status", "PENDING");
  }

  const emailItems = [
    // Newly added students -> Congratulations invite (or confirmed bus notice if locked/mandatory)
    ...addedStuIds
      .map((id) => stuById.get(id))
      .filter((s): s is { id: string; user_id: string | null; email: string; full_name: string | null } => Boolean(s?.email))
      .map((s) => ({
        dedupeKey: `ic_invite:${groupId}:${s.user_id || s.id}:${editTag}`,
        tripGroupId: groupId,
        recipientUserId: s.user_id,
        recipientEmail: s.email,
        template: (inviteMode ? "IC_INVITE" : "IC_FINAL_BUS") as "IC_INVITE" | "IC_FINAL_BUS",
        rawToken: inviteMode ? rawTokenByStudentId.get(s.id) ?? null : null,
        payload: {
          recipientName: s.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: retDateLabel,
          returnTimeLabel: retTimeLabel,
          cutoffLabel: inviteMode ? cutoffHuman : null,
          busLabel: inviteMode ? null : busLabel,
          overrideSummary: inviteMode
            ? "Accepting pauses conflicting regular daily rides with zero charge. Declining keeps your regular daily bus."
            : "Conflicting regular daily rides are paused automatically with zero charge.",
          portalPath: "/portal" as const,
        },
      })),
    // Newly added teachers -> Congratulations invite (or confirmed bus notice)
    ...addedTeaIds
      .map((id) => teaById.get(id))
      .filter((t): t is { id: string; email: string; full_name: string | null } => Boolean(t?.email))
      .map((t) => ({
        dedupeKey: `ic_invite:${groupId}:${t.id}:${editTag}`,
        tripGroupId: groupId,
        recipientUserId: t.id,
        recipientEmail: t.email,
        template: (inviteMode ? "IC_INVITE" : "IC_FINAL_BUS") as "IC_INVITE" | "IC_FINAL_BUS",
        rawToken: inviteMode ? rawTokenByTeacherId.get(t.id) ?? null : null,
        payload: {
          recipientName: t.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: retDateLabel,
          returnTimeLabel: retTimeLabel,
          cutoffLabel: inviteMode ? cutoffHuman : null,
          busLabel: inviteMode ? null : busLabel,
          overrideSummary: inviteMode
            ? "Accepting reserves a front faculty seat and pauses conflicting regular rides."
            : "Front seats are reserved for faculty.",
          portalPath: "/teacher/commute" as const,
        },
      })),
    // Removed students -> "We regret to inform you" email
    ...removedStuIds
      .map((id) => stuById.get(id))
      .filter((s): s is { id: string; user_id: string | null; email: string; full_name: string | null } => Boolean(s?.email))
      .map((s) => ({
        dedupeKey: `ic_removed:${groupId}:${s.user_id || s.id}:${editTag}`,
        tripGroupId: groupId,
        recipientUserId: s.user_id,
        recipientEmail: s.email,
        template: "IC_REMOVED" as const,
        payload: {
          recipientName: s.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: retDateLabel,
          returnTimeLabel: retTimeLabel,
          portalPath: "/portal" as const,
        },
      })),
    // Removed teachers -> "We regret to inform you" email
    ...removedTeaIds
      .map((id) => teaById.get(id))
      .filter((t): t is { id: string; email: string; full_name: string | null } => Boolean(t?.email))
      .map((t) => ({
        dedupeKey: `ic_removed:${groupId}:${t.id}:${editTag}`,
        tripGroupId: groupId,
        recipientUserId: t.id,
        recipientEmail: t.email,
        template: "IC_REMOVED" as const,
        payload: {
          recipientName: t.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: retDateLabel,
          returnTimeLabel: retTimeLabel,
          portalPath: "/teacher/commute" as const,
        },
      })),
  ];

  if (emailItems.length > 0) {
    const qRes = await queueInterCampusEmails(emailItems);
    emailsQueued = qRes.queued;
    if (emailsQueued > 0 && emailsQueued <= 12) {
      waitUntil(drainNotificationEmailOutbox(emailsQueued).catch(() => {}));
    }
  }

  const addStuUsers = addedStuIds.map((id) => stuById.get(id)?.user_id).filter(Boolean) as string[];
  const notifTasks: Promise<unknown>[] = [];

  if (addStuUsers.length > 0 || addedTeaIds.length > 0) {
    const inviteNote = inviteMode && cutoffHuman
      ? ` Please accept or decline by ${cutoffHuman} — your regular daily bus stays unchanged unless you accept.`
      : ` Check My Commute for boarding details on ${busLabel}.`;
    if (addStuUsers.length > 0) {
      notifTasks.push(
        notifyUsers(await filterRecipientsByRole(addStuUsers, COMMUTER_ROLES), {
          title: inviteMode ? "Congratulations — inter-campus trip invite!" : "Added to inter-campus shuttle",
          message: `You were added to ${titleLabel} (${origName} → ${destName}) on ${primaryTrip.trip_date || ""} at ${depTimeLabel}.${inviteNote}`,
          type: "INTER_CAMPUS_TRIP",
          url: "/portal",
        }).catch(() => {})
      );
    }
    if (addedTeaIds.length > 0) {
      notifTasks.push(
        notifyUsers(await filterRecipientsByRole(addedTeaIds, ["teacher"]), {
          title: inviteMode ? "Inter-campus trip invitation" : "Added to inter-campus shuttle",
          message: `You were added to ${titleLabel} (${origName} → ${destName}) on ${primaryTrip.trip_date || ""} at ${depTimeLabel}.${inviteNote}`,
          type: "INTER_CAMPUS_TRIP",
          url: "/teacher/commute",
        }).catch(() => {})
      );
    }
  }

  if (rmStuUsers.length > 0 || removedTeaIds.length > 0) {
    const restoreNote =
      input.applyToPairedLeg !== false
        ? " Any eligible regular daily rides whose booking cutoff hasn't passed have been restored."
        : "";
    if (rmStuUsers.length > 0) {
      notifTasks.push(
        notifyUsers(await filterRecipientsByRole(rmStuUsers, COMMUTER_ROLES), {
          title: "Removed from inter-campus shuttle",
          message: `We regret to inform you that you were removed from ${titleLabel}.${restoreNote}`,
          type: "INTER_CAMPUS_TRIP",
          url: "/portal",
        }).catch(() => {})
      );
    }
    if (removedTeaIds.length > 0) {
      notifTasks.push(
        notifyUsers(await filterRecipientsByRole(removedTeaIds, ["teacher"]), {
          title: "Removed from inter-campus shuttle",
          message: `We regret to inform you that you were removed from ${titleLabel}.${restoreNote}`,
          type: "INTER_CAMPUS_TRIP",
          url: "/teacher/commute",
        }).catch(() => {})
      );
    }
  }

  if (notifTasks.length > 0) await Promise.all(notifTasks);

  const userIds = Array.from(
    new Set([
      ...allAffectedStuIds.map((id) => stuById.get(id)?.user_id).filter(Boolean) as string[],
      ...allAffectedTeaIds,
    ])
  );
  await bustFleetAndCommuterCaches(updatedTripIds, userIds);

  return {
    tripId,
    updatedTripIds,
    restored: data.restored ?? null,
    addedCount: addedStuIds.length + addedTeaIds.length,
    removedCount: removedStuIds.length + removedTeaIds.length,
    emailsQueued,
  };
}

/**
 * Cancels an unstarted inter-campus trip (and paired return leg by default), restores eligible
 * regular daily rides, emails & notifies riders/crew, and logs the cancellation.
 */
export async function cancelInterCampusTrip(
  tripId: string,
  reason: string | undefined,
  actor: Actor,
  applyToPairedLeg = true
) {
  const { data: trip } = await (db as any)
    .from("trips")
    .select("id, title, trip_date, departure_time, trip_leg, bus_id, driver_id, conductor_id, origin_campus_id, destination_campus_id, trip_group_id")
    .eq("id", tripId)
    .maybeSingle();

  const groupId = String(trip?.trip_group_id || tripId);
  const targetTripsRes = applyToPairedLeg && trip?.trip_group_id
    ? await (db as any)
        .from("trips")
        .select("id, title, trip_date, departure_time, trip_leg, driver_id, conductor_id, origin_campus_id, destination_campus_id")
        .eq("trip_group_id", groupId)
        .neq("status", "CANCELLED")
    : { data: trip ? [trip] : [] };
  const targetTrips = (targetTripsRes.data || []) as Array<{
    id: string;
    title?: string | null;
    trip_date?: string | null;
    departure_time?: string | null;
    trip_leg?: string | null;
    driver_id?: string | null;
    conductor_id?: string | null;
    origin_campus_id?: string | null;
    destination_campus_id?: string | null;
  }>;
  const targetIds = targetTrips.map((t) => t.id);
  const lookupIds = targetIds.length ? targetIds : [tripId];

  const [{ data: stuRes }, { data: teaRes }] = await Promise.all([
    db.from("bus_reservations").select("student_id").in("trip_id", lookupIds).neq("status", "CANCELLED"),
    db.from("teacher_reservations").select("user_id").in("trip_id", lookupIds).neq("status", "CANCELLED"),
  ]);
  const stuIds = Array.from(new Set((stuRes || []).map((r) => String(r.student_id)).filter(Boolean)));
  const teaIds = Array.from(new Set((teaRes || []).map((r) => String(r.user_id)).filter(Boolean)));

  const primaryTrip =
    targetTrips.find((t) => t.trip_leg === "OUTBOUND" || t.trip_leg === "SINGLE") || trip || targetTrips[0];
  const returnLeg =
    applyToPairedLeg ? targetTrips.find((t) => t.trip_leg === "RETURN") || null : null;

  const [stuUsersRes, teaUsersRes, campusesRes] = await Promise.all([
    stuIds.length
      ? db.from("students_full").select("id, user_id, email, full_name").in("id", stuIds)
      : Promise.resolve({ data: [] as { id: string; user_id: string | null; email: string | null; full_name: string | null }[] }),
    teaIds.length
      ? db.from("users").select("id, email, full_name").in("id", teaIds)
      : Promise.resolve({ data: [] as { id: string; email: string | null; full_name: string | null }[] }),
    primaryTrip
      ? db
          .from("campuses")
          .select("id, name")
          .in("id", [primaryTrip.origin_campus_id, primaryTrip.destination_campus_id].filter(Boolean) as string[])
      : Promise.resolve({ data: [] as { id: string; name: string | null }[] }),
  ]);

  const { data: raw, error } = await (db as any).rpc("super_admin_cancel_inter_campus_trip", {
    p_trip_id: tripId,
    p_reason: reason || "",
    p_actor_id: actor.userId,
    p_actor_role: actor.role,
    p_cancel_paired: applyToPairedLeg,
  });

  if (error) {
    if (isMissingSchemaError(error)) throw new InterCampusTripError("Inter-campus trips need the 20270126 database update.", 503);
    throw new InterCampusTripError("Could not cancel trip.", 500);
  }
  const data = raw as {
    ok?: boolean;
    status?: number;
    error?: string;
    released?: number;
    cancelledTripIds?: string[];
    restored?: { studentsRestored?: number; teachersRestored?: number; studentsSkipped?: number; teachersSkipped?: number };
  } | null;
  if (!data?.ok) {
    throw new InterCampusTripError(data?.error || "Could not cancel trip.", data?.status || 409);
  }

  const cancelledIds = data.cancelledTripIds?.length ? data.cancelledTripIds : lookupIds;
  const stuFullRows = (stuUsersRes.data || []) as { id: string; user_id: string | null; email: string | null; full_name: string | null }[];
  const teaFullRows = (teaUsersRes.data || []) as { id: string; email: string | null; full_name: string | null }[];
  const stuUsers = Array.from(new Set(stuFullRows.map((s) => s.user_id).filter(Boolean) as string[]));
  const teaUsers = Array.from(new Set(teaFullRows.map((t) => t.id).filter(Boolean)));
  const crewIds = Array.from(
    new Set(targetTrips.flatMap((t) => [t.driver_id, t.conductor_id]).filter(Boolean) as string[])
  );
  const { data: staffRows } = crewIds.length
    ? await db.from("staff").select("user_id").in("id", crewIds)
    : { data: [] as { user_id: string | null }[] };
  const crewUsers = (staffRows || []).map((s) => s.user_id).filter(Boolean) as string[];

  const campMap = new Map((campusesRes.data || []).map((c) => [c.id, c.name || c.id]));
  const titleLabel = primaryTrip?.title || trip?.title || "Inter-campus shuttle";
  const origName = primaryTrip?.origin_campus_id ? campMap.get(primaryTrip.origin_campus_id) || "Origin campus" : "Origin campus";
  const destName = primaryTrip?.destination_campus_id ? campMap.get(primaryTrip.destination_campus_id) || "Destination campus" : "Destination campus";
  const depTimeLabel = primaryTrip?.departure_time ? formatClockReadable(hhmm(primaryTrip.departure_time)) : "";
  const when = depTimeLabel ? `${primaryTrip?.trip_date || ""} at ${depTimeLabel}` : primaryTrip?.trip_date || "";
  const restoredAny =
    ((data.restored?.studentsRestored ?? 0) > 0) || ((data.restored?.teachersRestored ?? 0) > 0);
  const restoredNote = restoredAny
    ? " Your eligible regular daily rides have been restored."
    : "";

  // Cancel any unsent invite/reminder emails and scrub encrypted RSVP tokens FIRST,
  // before enqueueing IC_CANCELLED emails so we don't cancel our own cancellation notices.
  await (db as any)
    .from("notification_emails")
    .update({ status: "CANCELLED", encrypted_token: null, last_error: "Trip cancelled" })
    .eq("trip_group_id", groupId)
    .in("template", ["IC_INVITE", "IC_REMINDER"])
    .eq("status", "PENDING");

  const cancelTag = Date.now().toString(36);
  const cancelEmails = [
    ...stuFullRows
      .filter((s) => s.email)
      .map((s) => ({
        dedupeKey: `ic_cancelled:${groupId}:${s.user_id || s.id}:${cancelTag}`,
        tripGroupId: groupId,
        recipientUserId: s.user_id,
        recipientEmail: s.email!,
        template: "IC_CANCELLED" as const,
        payload: {
          recipientName: s.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip?.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: returnLeg?.trip_date ?? null,
          returnTimeLabel: returnLeg?.departure_time ? formatClockReadable(hhmm(returnLeg.departure_time)) : null,
          reason: reason || null,
          portalPath: "/portal" as const,
        },
      })),
    ...teaFullRows
      .filter((t) => t.email)
      .map((t) => ({
        dedupeKey: `ic_cancelled:${groupId}:${t.id}:${cancelTag}`,
        tripGroupId: groupId,
        recipientUserId: t.id,
        recipientEmail: t.email!,
        template: "IC_CANCELLED" as const,
        payload: {
          recipientName: t.full_name,
          title: titleLabel,
          originCampusName: origName,
          destinationCampusName: destName,
          tripDateLabel: primaryTrip?.trip_date || "",
          departureTimeLabel: depTimeLabel,
          returnDateLabel: returnLeg?.trip_date ?? null,
          returnTimeLabel: returnLeg?.departure_time ? formatClockReadable(hhmm(returnLeg.departure_time)) : null,
          reason: reason || null,
          portalPath: "/teacher/commute" as const,
        },
      })),
  ];

  let emailsQueued = 0;
  if (cancelEmails.length > 0) {
    const qRes = await queueInterCampusEmails(cancelEmails);
    emailsQueued = qRes.queued;
    if (emailsQueued > 0 && emailsQueued <= 12) {
      waitUntil(drainNotificationEmailOutbox(emailsQueued).catch(() => {}));
    }
  }

  await Promise.all([
    notifyUsers(await filterRecipientsByRole(stuUsers, COMMUTER_ROLES), {
      title: "Inter-campus shuttle cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.${reason ? ` Reason: ${reason}.` : ""}${restoredNote}`,
      type: "INTER_CAMPUS_TRIP",
      url: "/portal",
    }),
    notifyUsers(await filterRecipientsByRole(teaUsers, ["teacher"]), {
      title: "Inter-campus shuttle cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.${reason ? ` Reason: ${reason}.` : ""}${restoredNote}`,
      type: "INTER_CAMPUS_TRIP",
      url: "/teacher/commute",
    }),
    notifyUsers(crewUsers, {
      title: "Inter-campus shuttle duty cancelled",
      message: `${titleLabel} (${when}) was cancelled by Super Admin.`,
      type: "INTER_CAMPUS_CREW",
      url: "/driver",
    }),
  ]).catch(() => {});

  await bustFleetAndCommuterCaches(cancelledIds, [...stuUsers, ...teaUsers]);
  if (!trip?.id) {
    await writeAudit(actor, { action: "INTER_CAMPUS_TRIP_CANCELLED", entity: "Trip", entityId: tripId, reason: reason || null });
  }
  return { released: data.released ?? 0, cancelledTripIds: cancelledIds, restored: data.restored ?? null, emailsQueued };
}
