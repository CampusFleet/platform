import { db } from "@/lib/supabaseClient";
import { cacheGet, getOrFetchWithCache } from "@/lib/redis";
import { getHaltRequest } from "@/lib/dispatch/halt";
import { assignTripSeats } from "./seating";
import { estimatedStopOffsets } from "@/lib/routes/stop-eta";
import { resolveRideStatus } from "./ride-times";
import { getRunPlans } from "@/lib/trips/run-plan";
import { getTripLiveSnapshot } from "@/lib/trips/live-snapshot";
import { pendingReservationIds, pendingRideFor, toPublicPending, type PublicPendingRide } from "@/lib/fares/pending-ride";

/**
 * The signed-in student's ride today, for the live radar. Server-only.
 *
 * Built only from the student's own reservation and its trip. Trip ids stay on the server
 * (AGENTS.md transit rule): `RideInternal.tripId` is used here and never returned to the browser.
 * Nothing is guessed: no first-bus / first-route / any-conductor fallbacks.
 */

export interface RideStop {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  order: number;
  /** "HH:MM" planned time from shift start + route offset, when both are known. */
  plannedTime: string | null;
  /** True when the time comes from a road-time estimate (stop offset not set on the route). */
  estimatedTime?: boolean;
  /** The run's plan (locked chart): nobody gets on or off here, so the bus may not stop. */
  skipped?: boolean;
}

export interface PublicInterCampusNotice {
  title: string;
  originCampusName: string | null;
  destinationCampusName: string | null;
  returnDate: string | null;
  returnDepartureTime: string | null;
  pausedScopes: Array<"FULL_DAY" | "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME">;
}

export interface PublicRide {
  hasRide: boolean;
  busId: number | null;
  busNumber: string | null;
  busModel: string | null;
  registrationNo: string | null;
  capacity: number | null;
  shiftName: string | null;
  /** Trip date YYYY-MM-DD (IST). */
  tripDate: string | null;
  departureTime: string | null;
  arrivalTime: string | null;
  direction: string | null;
  /** Rider's own reservation status for the picked trip (e.g. ASSIGNED, BOARDED, ABSENT). */
  reservationStatus?: string | null;
  /** Shown when today's return seat was auto-released after a missed morning ride. */
  cancelledReturnNote?: string | null;
  routeName: string | null;
  routeColor: string | null;
  stops: RideStop[];
  myStopId: string | null;
  myStopLandmark: string | null;
  home: { latitude: number; longitude: number } | null;
  campus: { name: string | null; latitude: number; longitude: number } | null;
  conductor: { name: string | null; phone: string | null } | null;
  /**
   * Pay-per-trip ride waiting for payment (fares F5): shift, time, fare and cutoff only. A pending ride is
   * never the ride above: its bus, seat, conductor, stops and live position stay hidden until it is paid.
   */
  paymentPending: PublicPendingRide | null;
  /**
   * Public notice when today's regular daily commute is paused or overridden by an inter-campus trip.
   * Never contains trip_id, trip_code, or trip_group_id.
   */
  interCampusNotice?: PublicInterCampusNotice | null;
}

export interface RideInternal extends PublicRide {
  studentId: string | null;
  tripId: string | null;
}

export interface RideLive {
  status: "NO_RIDE" | "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "DELAYED";
  currentStopIndex: number | null;
  delayMinutes: number;
  boarded: boolean;
  /** Only once the student is on board (seat numbers are not shown before check-in). */
  seat: string | null;
  bus: { latitude: number; longitude: number; speedKmh: number; headingDeg: number; ageSeconds: number } | null;
  halt: { status: string; updatedAt: string } | null;
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const hhmm = (t?: string | null) => (t ? t.slice(0, 5) : null);
function addMinutes(t: string, mins: number) {
  const [h, m] = t.split(":").map(Number);
  const total = (((h * 60 + m + mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
const nowIstMinutes = () => {
  const d = new Date(Date.now() + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const toMin = (t: string | null | undefined) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0);

export const EMPTY_RIDE: RideInternal = {
  hasRide: false, studentId: null, tripId: null, busId: null, busNumber: null, busModel: null, registrationNo: null, capacity: null,
  shiftName: null, tripDate: null, departureTime: null, arrivalTime: null, direction: null, reservationStatus: null, cancelledReturnNote: null,
  routeName: null, routeColor: null, stops: [], myStopId: null, myStopLandmark: null, home: null, campus: null, conductor: null, paymentPending: null, interCampusNotice: null,
};

/**
 * Looks up today's active inter-campus daily-ride override for a student or teacher.
 * Returns only public human-readable fields (never trip_id, trip_code, or trip_group_id).
 */
export async function getInterCampusNoticeForToday(
  riderKind: "STUDENT" | "TEACHER",
  riderId: string,
  today = todayIst()
): Promise<PublicInterCampusNotice | null> {
  const col = riderKind === "STUDENT" ? "student_id" : "user_id";
  const { data: rows, error } = await (db as any)
    .from("trip_rider_overrides")
    .select("trip_id, scope, reason")
    .eq("rider_kind", riderKind)
    .eq(col, riderId)
    .eq("override_date", today)
    .eq("is_active", true);
  if (error || !rows || rows.length === 0) return null;
  const tripId = String(rows[0].trip_id || "");
  if (!tripId) return null;
  const pausedScopes = Array.from(new Set((rows as any[]).map((r) => r.scope).filter(Boolean))) as PublicInterCampusNotice["pausedScopes"];
  const { data: trip } = await (db as any)
    .from("trips")
    .select("title, status, origin_campus_id, destination_campus_id, return_trip_id")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || trip.status === "CANCELLED") return null;
  const [retRes, campRes] = await Promise.all([
    trip.return_trip_id
      ? (db as any).from("trips").select("trip_date, departure_time, status").eq("id", trip.return_trip_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from("campuses").select("id, name").in("id", [trip.origin_campus_id, trip.destination_campus_id].filter(Boolean) as string[]),
  ]);
  const ret = retRes.data && retRes.data.status !== "CANCELLED" ? retRes.data : null;
  const campMap = new Map((campRes.data || []).map((c) => [c.id, c.name || c.id]));
  return {
    title: trip.title || rows[0].reason || "Inter-campus shuttle",
    originCampusName: trip.origin_campus_id ? campMap.get(trip.origin_campus_id) || null : null,
    destinationCampusName: trip.destination_campus_id ? campMap.get(trip.destination_campus_id) || null : null,
    returnDate: ret?.trip_date ?? null,
    returnDepartureTime: ret?.departure_time ? hhmm(ret.departure_time) : null,
    pausedScopes,
  };
}

async function buildRide(userId: string): Promise<RideInternal> {
  const { data: s } = await db
    .from("students_full")
    .select("id, campus_id, primary_stop_id, home_latitude, home_longitude")
    .eq("user_id", userId)
    .maybeSingle();
  if (!s) return EMPTY_RIDE;

  const base: RideInternal = {
    ...EMPTY_RIDE,
    studentId: s.id,
    myStopId: s.primary_stop_id,
    home: s.home_latitude != null && s.home_longitude != null ? { latitude: Number(s.home_latitude), longitude: Number(s.home_longitude) } : null,
  };

  const today = todayIst();
  const [{ data: reservations }, interCampusNotice] = await Promise.all([
    db
      .from("bus_reservations")
      .select("id, trip_id, bus_id, boarding_stop_id, status, cancel_reason, reservation_date, shift:shifts(name, start_time, end_time, direction)")
      .eq("student_id", s.id)
      .eq("reservation_date", today),
    getInterCampusNoticeForToday("STUDENT", s.id, today).catch(() => null),
  ]);
  base.interCampusNotice = interCampusNotice;
  const rows = (reservations || []) as any[];
  const missedReturn = rows.find(
    (r) => r.status === "CANCELLED" && r.cancel_reason === "NOT_CONFIRMED_AFTER_ABSENCE" && r.shift?.direction === "CAMPUS_TO_HOME"
  );
  if (missedReturn) {
    const shName = missedReturn.shift?.name || "return bus";
    const startRaw = hhmm(missedReturn.shift?.start_time);
    const timeLabel = startRaw
      ? (() => {
          const [h, m] = startRaw.split(":").map(Number);
          return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
        })()
      : null;
    base.cancelledReturnNote = `Your ${shName}${timeLabel ? ` (${timeLabel})` : ""} seat was released because it wasn't confirmed after a missed morning ride.`;
  }
  const all = rows.filter((r) => r.trip_id && r.status !== "CANCELLED");
  // Pay per trip: rides still waiting for payment are not shown as a ride (no bus details).
  const [pendingIds, pending] = await Promise.all([
    pendingReservationIds(s.id, all.map((r) => String(r.id))),
    pendingRideFor(s.id).catch(() => null),
  ]);
  base.paymentPending = toPublicPending(pending);
  const list = all.filter((r) => !pendingIds.has(String(r.id)));
  if (list.length === 0) return base;

  return rideFromReservations(base, list, s.campus_id ?? null, s.primary_stop_id ?? null);
}

export interface RideReservation {
  trip_id: string;
  bus_id: number | null;
  boarding_stop_id: string | null;
  reservation_date?: string;
  status?: string | null;
  shift: { name: string | null; start_time: string | null; end_time: string | null; direction: string | null } | null;
}

/** Shared by students and teachers: today's reservations → the ride that matters now, with details. */
export async function rideFromReservations(base: RideInternal, list: RideReservation[], campusId: string | null, defaultStopId: string | null): Promise<RideInternal> {
  if (list.length === 0) return base;
  // The ride that matters now: one in progress, else the next one, else the last one today.
  const tripIds = list.map((r) => r.trip_id);
  const { data: trips } = await db
    .from("trips")
    .select("id, bus_id, route_id, status, conductor_id, title, trip_date, departure_time, arrival_time, trip_kind, origin_campus_id, destination_campus_id")
    .in("id", tripIds);
  const tripById = new Map((trips || []).map((t) => [t.id, t]));
  const effStart = (r: RideReservation) => r.shift?.start_time || tripById.get(r.trip_id)?.departure_time || null;
  const effEnd = (r: RideReservation) => r.shift?.end_time || tripById.get(r.trip_id)?.arrival_time || null;
  const now = nowIstMinutes();
  const sorted = [...list].sort((a, b) => toMin(effStart(a)) - toMin(effStart(b)));
  const pick =
    sorted.find((r) => tripById.get(r.trip_id)?.status === "IN_PROGRESS") ||
    sorted.find((r) => toMin(hhmm(effEnd(r))) >= now && tripById.get(r.trip_id)?.status !== "COMPLETED") ||
    sorted[sorted.length - 1];
  const trip = tripById.get(pick.trip_id);
  if (!trip) return base;

  const busId = trip.bus_id ?? pick.bus_id ?? null;
  await assignTripSeats(trip.id, busId != null ? Number(busId) : null).catch(() => 0);
  const resolvedCampusId = trip.origin_campus_id || campusId;
  const [busRes, routeRes, rsRes, conductorRes, campusRes] = await Promise.all([
    busId != null ? db.from("buses").select("bus_number, model, registration_no, capacity").eq("id", busId).maybeSingle() : Promise.resolve({ data: null }),
    trip.route_id ? db.from("routes").select("name, color, origin_campus_id, destination_campus_id").eq("id", trip.route_id).maybeSingle() : Promise.resolve({ data: null }),
    trip.route_id
      ? db.from("route_stops").select("stop_id, stop_order, arrival_offset_minutes, stop:stops(id, name, landmark, latitude, longitude)").eq("route_id", trip.route_id).order("stop_order")
      : Promise.resolve({ data: [] as any[] }),
    trip.conductor_id ? db.from("staff").select("full_name, phone").eq("id", trip.conductor_id).maybeSingle() : Promise.resolve({ data: null }),
    resolvedCampusId ? db.from("campuses").select("name, latitude, longitude").eq("id", resolvedCampusId).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const start = hhmm(pick.shift?.start_time || trip.departure_time);
  const routeRow = routeRes.data as { name: string | null; color: string | null; origin_campus_id: string | null; destination_campus_id: string | null } | null;
  const isReversedInterCampus =
    trip.trip_kind === "INTER_CAMPUS" &&
    Boolean(trip.origin_campus_id && routeRow?.destination_campus_id === trip.origin_campus_id);
  const orderedRs = isReversedInterCampus ? [...((rsRes.data || []) as any[])].reverse() : ((rsRes.data || []) as any[]);
  const stops = orderedRs
    .filter((r) => r.stop && r.stop.latitude != null && r.stop.longitude != null)
    .map((r, idx) => ({
      id: r.stop.id,
      name: r.stop.name || "Stop",
      latitude: Number(r.stop.latitude),
      longitude: Number(r.stop.longitude),
      order: isReversedInterCampus ? idx + 1 : (r.stop_order ?? 0),
      plannedTime: start && !isReversedInterCampus && r.arrival_offset_minutes != null ? addMinutes(start, Number(r.arrival_offset_minutes)) : null,
      _offset: !isReversedInterCampus && r.arrival_offset_minutes != null ? Number(r.arrival_offset_minutes) : null,
    }))
    .sort((a, b) => a.order - b.order) as (RideStop & { _offset: number | null })[];
  // Offsets missing (null, or 0 after the first stop): estimate road time once per route (Redis, 7 days).
  const missing = stops.some((s, i) => s._offset == null || (i > 0 && s._offset === 0));
  if (start && missing && trip.route_id && stops.length > 1) {
    const eta = await estimatedStopOffsets(String(trip.route_id), stops);
    if (eta) {
      stops.forEach((s, i) => {
        if (s._offset == null || (i > 0 && s._offset === 0)) {
          s.plannedTime = addMinutes(start, eta.offsets[i]);
          s.estimatedTime = true;
        }
      });
    }
  }
  stops.forEach((s) => delete (s as any)._offset);
  // Stops the bus may skip (run plan, migration 20261226). The rider's own stop is never marked.
  const plan = (await getRunPlans([trip.id]).catch(() => new Map())).get(trip.id);
  if (plan) for (const st of stops) if (plan.skipped.has(st.id) && st.id !== (pick.boarding_stop_id || defaultStopId)) st.skipped = true;
  const campus = campusRes.data as { name: string | null; latitude: number | null; longitude: number | null } | null;
  const conductor = conductorRes.data as { full_name: string | null; phone: string | null } | null;

  const bus = busRes.data as { bus_number: string | null; model: string | null; registration_no: string | null; capacity: number | null } | null;
  const myStopId = pick.boarding_stop_id || defaultStopId;
  const myStopRow = ((rsRes.data || []) as any[]).find((r) => r.stop?.id === myStopId)?.stop;
  return {
    ...base,
    hasRide: true,
    tripDate: trip.trip_date || pick.reservation_date || null,
    busModel: bus?.model ?? null,
    registrationNo: bus?.registration_no ?? null,
    capacity: bus?.capacity ?? null,
    arrivalTime: hhmm(pick.shift?.end_time || trip.arrival_time),
    myStopLandmark: myStopRow?.landmark ?? null,
    tripId: trip.id,
    busId: busId != null ? Number(busId) : null,
    busNumber: bus?.bus_number ?? null,
    shiftName: pick.shift?.name ?? trip.title ?? (trip.trip_kind === "INTER_CAMPUS" ? "Inter-campus shuttle" : null),
    departureTime: start,
    direction: pick.shift?.direction ?? (trip.trip_kind === "INTER_CAMPUS" ? "CAMPUS_TO_CAMPUS" : null),
    reservationStatus: pick.status ?? null,
    routeName: routeRow?.name ?? null,
    routeColor: routeRow?.color ?? null,
    stops,
    myStopId,
    campus: campus?.latitude != null && campus.longitude != null ? { name: campus.name, latitude: Number(campus.latitude), longitude: Number(campus.longitude) } : null,
    conductor: conductor ? { name: conductor.full_name, phone: conductor.phone } : null,
  };
}

/** Cached 20 s per student: the ride changes only when the chart or rollover runs. */
export function getRideInternal(userId: string): Promise<RideInternal> {
  return getOrFetchWithCache<RideInternal>({ key: `ride:v2:${userId}`, ttl: 20, allowEmpty: true, fetchFn: () => buildRide(userId) });
}

export async function getPublicRide(userId: string): Promise<PublicRide> {
  const { tripId: _t, studentId: _s, ...pub } = await getRideInternal(userId);
  return pub;
}

/** Live status for the radar: one call covers trip status, bus position, boarding and the halt request. */
export async function getRideLive(userId: string): Promise<RideLive> {
  const ride = await getRideInternal(userId);
  if (!ride.hasRide || !ride.tripId || !ride.studentId) {
    return { status: "NO_RIDE", currentStopIndex: null, delayMinutes: 0, boarded: false, seat: null, bus: null, halt: null };
  }
  const [trip, { data: resv }, loc, halt] = await Promise.all([
    getTripLiveSnapshot(ride.tripId),
    db.from("bus_reservations").select("status, chosen_seat").eq("trip_id", ride.tripId).eq("student_id", ride.studentId).maybeSingle(),
    ride.busId != null ? cacheGet<any>(`telematics:bus:${ride.busId}`).catch(() => null) : Promise.resolve(null),
    getHaltRequest(ride.tripId, ride.studentId).catch(() => null),
  ]);
  let bus: RideLive["bus"] = null;
  if (loc && Number.isFinite(Number(loc.latitude)) && Number.isFinite(Number(loc.longitude))) {
    const ts = new Date(loc.timestamp || loc.lastPingAt || 0).getTime();
    const ageSeconds = ts ? Math.max(0, Math.round((Date.now() - ts) / 1000)) : 9999;
    bus = { latitude: Number(loc.latitude), longitude: Number(loc.longitude), speedKmh: Number(loc.speedKmh) || 0, headingDeg: Number(loc.headingDeg) || 0, ageSeconds };
  }
  const status = resolveRideStatus((trip?.status as RideLive["status"]) || "SCHEDULED", ride, resv?.status);
  return {
    status,
    currentStopIndex: trip?.current_stop_index ?? null,
    delayMinutes: Number(trip?.delay_minutes) || 0,
    boarded: resv?.status === "BOARDED",
    seat: resv?.status === "BOARDED" ? resv.chosen_seat ?? null : null,
    bus,
    halt: halt ? { status: halt.status, updatedAt: halt.updatedAt } : null,
  };
}

/** Is today off for the student's class (class timetable, else shift demand)? Cached 2 min per class. */
export async function getDayOff(userId: string): Promise<{ dayOff: boolean; dayName: string }> {
  const days = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
  const dayName = days[new Date(Date.now() + 5.5 * 3600_000).getUTCDay()];
  const { data: s } = await db.from("students").select("class_id").eq("user_id", userId).maybeSingle();
  if (!s?.class_id) return { dayOff: false, dayName };
  const row = await getOrFetchWithCache<{ is_today_off: boolean | null; incoming_shift_id: string | null; outgoing_shift_id: string | null } | null>({
    key: `schedule:class:${s.class_id}:${dayName}`,
    ttl: 120,
    allowEmpty: true,
    fetchFn: async () => {
      const cols = "incoming_shift_id, outgoing_shift_id, is_today_off";
      const a = await db.from("class_shift_schedules").select(cols).eq("class_id", s.class_id!).eq("day_of_week", dayName).maybeSingle();
      if (a.data) return a.data;
      const b = await db.from("shift_demands").select(cols).eq("class_id", s.class_id!).eq("day_of_week", dayName).maybeSingle();
      return b.data ?? null;
    },
  });
  const dayOff = Boolean(row?.is_today_off || (row && !row.incoming_shift_id && !row.outgoing_shift_id));
  return { dayOff, dayName };
}
