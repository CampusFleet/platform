/**
 * Deterministic auto-allocation helpers for Super Admin occasional Campus-to-Campus trips.
 *
 * Pure scheduling logic (route matching, turnaround time math, overlap exclusion,
 * least-disruption bus + crew scoring) lives here so it can be unit-tested cleanly.
 */

export const TURNAROUND_BUFFER_MINS = 20;
export const PEAK_PROTECTION_BUFFER_MINS = 45;
export const DEFAULT_LEG_DURATION_MINS = 45;
export const ROUTE_BOARDING_BUFFER_MINS = 10;
export const MAX_INTER_CAMPUS_SPAN_DAYS = 30;
export const RETURN_COMMUTE_BUFFER_MINS = 30;

export type OverrideMode = "SMART" | "FULL_DAY";
export type OverrideScope = "FULL_DAY" | "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME";

export interface TimeWindow {
  startMin: number;
  endMin: number;
}

export interface DatedTimeWindow extends TimeWindow {
  date: string;
}

export interface RegularShiftWindow {
  direction: "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME";
  startMin: number;
  endMin: number;
}

export interface PlannedOverrideEntry {
  date: string;
  scope: OverrideScope;
}

export interface AllocatorRoute {
  id: string;
  name: string;
  code: string | null;
  route_kind: string | null;
  origin_campus_id: string | null;
  destination_campus_id: string | null;
  is_active: boolean | null;
  total_distance_km: number | null;
  estimated_duration_mins: number | null;
}

export interface AllocatorRouteStop {
  route_id: string;
  stop_id: string;
  stop_order: number;
  campus_id?: string | null;
}

export interface RouteMatch {
  mode: "DIRECT" | "REVERSED";
  route: AllocatorRoute;
  boardingStopId: string;
  destinationStopId: string;
  stopCount: number;
  estimatedDurationMins: number;
  totalDistanceKm: number | null;
}

export interface AllocatorBus {
  id: number;
  busNumber: number;
  registrationNo: string;
  capacity: number;
  status: string;
  campusId: string | null;
  currentRouteId: string | null;
}

export interface AllocatorTripSlice {
  id: string;
  busId: number | null;
  driverId: string | null;
  conductorId: string | null;
  routeId: string | null;
  status: string | null;
  startMin: number;
  endMin: number;
  /** YYYY-MM-DD when checking across multiple days. */
  tripDate?: string;
  /** Set on outbound multi-day trips that keep the bus/crew reserved until return arrival. */
  holdFleetUntilDate?: string | null;
  /** Return arrival minute (for morning hold window on holdFleetUntilDate). */
  returnArrivalMin?: number | null;
  /** Return leg status when linked (so completed outbound still honors an active return hold). */
  returnStatus?: string | null;
  tripKind?: string | null;
}

export interface AllocatorCrewAssignment {
  busId: number;
  driverId: string | null;
  conductorId: string | null;
}

export interface AllocatorStaffMember {
  id: string;
  fullName: string;
  role: string;
  isActive: boolean;
  userId: string | null;
}

export interface BusCrewCandidate {
  bus: AllocatorBus;
  driver: AllocatorStaffMember | null;
  conductor: AllocatorStaffMember | null;
  crewSource: "STANDING" | "MIXED" | "POOL" | "UNASSIGNED";
  score: number;
  unusedSeats: number;
  peakProtected: boolean;
  warnings: string[];
}

export interface BusAllocationResult {
  candidates: BusCrewCandidate[];
  selected: BusCrewCandidate | null;
  reasonIfEmpty: string | null;
}

export function parseHHMM(timeStr: string | null | undefined): number | null {
  if (!timeStr) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(timeStr.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

export function formatHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function computeArrivalHHMM(
  departureHHMM: string,
  durationMins: number | null | undefined
): { ok: true; startMin: number; endMin: number; departureTime: string; arrivalTime: string } | { ok: false; error: string } {
  const startMin = parseHHMM(departureHHMM);
  if (startMin == null) return { ok: false, error: "Choose a valid departure time (HH:MM)." };
  const travelMins = Math.max(15, Math.round(Number(durationMins) || DEFAULT_LEG_DURATION_MINS)) + ROUTE_BOARDING_BUFFER_MINS;
  const endMin = startMin + travelMins;
  if (endMin > 23 * 60 + 55) {
    return {
      ok: false,
      error: "This trip would arrive past 11:55 PM on the same day. Choose an earlier departure time.",
    };
  }
  return {
    ok: true,
    startMin,
    endMin,
    departureTime: formatHHMM(startMin),
    arrivalTime: formatHHMM(endMin),
  };
}

export function windowsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  bufferMins = TURNAROUND_BUFFER_MINS
): boolean {
  return aStart < bEnd + bufferMins && bStart < aEnd + bufferMins;
}

export function addDaysToDate(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function diffDays(fromDate: string, toDate: string): number {
  const [y1, m1, d1] = fromDate.split("-").map(Number);
  const [y2, m2, d2] = toDate.split("-").map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

export function enumerateDatesInclusive(fromDate: string, toDate: string): string[] {
  const span = diffDays(fromDate, toDate);
  if (span < 0 || span > MAX_INTER_CAMPUS_SPAN_DAYS) return [];
  const out: string[] = [];
  for (let i = 0; i <= span; i++) out.push(addDaysToDate(fromDate, i));
  return out;
}

/** Auto-default: keep the same bus & crew for same-day or 1-day overnight trips; separate for 2+ day gaps. */
export function defaultKeepBusBetweenDays(tripDate: string, returnDate: string | null | undefined): boolean {
  if (!returnDate) return true;
  return diffDays(tripDate, returnDate) <= 1;
}

/**
 * Builds the exact day-by-day fleet reservation windows when keeping a bus/crew across a multi-day round trip.
 * Same-day round trips keep only the two leg windows; multi-day holds block departure->midnight, full
 * intermediate days, and midnight->returnArrival.
 */
export function buildFleetHoldWindows(input: {
  tripDate: string;
  outboundWindow: TimeWindow;
  returnDate?: string | null;
  returnWindow?: TimeWindow | null;
  keepBusBetweenDays?: boolean;
}): DatedTimeWindow[] {
  const { tripDate, outboundWindow, returnDate, returnWindow, keepBusBetweenDays = true } = input;
  if (!returnDate || !returnWindow) {
    return [{ date: tripDate, ...outboundWindow }];
  }
  if (returnDate === tripDate) {
    return [
      { date: tripDate, ...outboundWindow },
      { date: tripDate, ...returnWindow },
    ];
  }
  if (!keepBusBetweenDays) {
    return [{ date: tripDate, ...outboundWindow }];
  }
  const dates = enumerateDatesInclusive(tripDate, returnDate);
  const windows: DatedTimeWindow[] = [];
  for (const date of dates) {
    if (date === tripDate) {
      windows.push({ date, startMin: outboundWindow.startMin, endMin: 23 * 60 + 59 });
    } else if (date === returnDate) {
      windows.push({ date, startMin: 0, endMin: returnWindow.endMin });
    } else {
      windows.push({ date, startMin: 0, endMin: 23 * 60 + 59 });
    }
  }
  return windows;
}

/**
 * Pure daily-commute override planner.
 * - FULL_DAY: suppresses all regular AM + PM daily rides across every covered date.
 * - SMART: protects non-conflicting morning pickup on departure day and afternoon drop on return day
 *   so riders aren't stranded, while pausing away/conflicting shifts and full intermediate days.
 */
export function planDailyRideOverrides(input: {
  tripDate: string;
  outboundWindow: TimeWindow;
  returnDate?: string | null;
  returnWindow?: TimeWindow | null;
  overrideMode: OverrideMode;
  regularShifts: RegularShiftWindow[];
}): PlannedOverrideEntry[] {
  const { tripDate, outboundWindow, returnDate, returnWindow, overrideMode, regularShifts } = input;
  const endDate = returnDate && returnDate >= tripDate ? returnDate : tripDate;
  const dates = enumerateDatesInclusive(tripDate, endDate);
  if (dates.length === 0) return [];

  if (overrideMode === "FULL_DAY") {
    return dates.map((date) => ({ date, scope: "FULL_DAY" as const }));
  }

  const morningShifts = regularShifts.filter((s) => s.direction === "HOME_TO_CAMPUS");
  const eveningShifts = regularShifts.filter((s) => s.direction === "CAMPUS_TO_HOME");
  const overlapsAny = (win: TimeWindow, list: RegularShiftWindow[]) =>
    list.some((s) => windowsOverlap(win.startMin, win.endMin, s.startMin, s.endMin, TURNAROUND_BUFFER_MINS));
  const blocksEveningReturn = (win: TimeWindow) => {
    if (eveningShifts.length === 0) return true;
    const earliestEvening = Math.min(...eveningShifts.map((s) => s.startMin));
    return win.endMin > earliestEvening - RETURN_COMMUTE_BUFFER_MINS || overlapsAny(win, eveningShifts);
  };

  const toEntry = (date: string, overrideMorning: boolean, overrideEvening: boolean): PlannedOverrideEntry | null => {
    if (overrideMorning && overrideEvening) return { date, scope: "FULL_DAY" };
    if (overrideMorning) return { date, scope: "HOME_TO_CAMPUS" };
    if (overrideEvening) return { date, scope: "CAMPUS_TO_HOME" };
    return null;
  };

  const out: PlannedOverrideEntry[] = [];
  for (const date of dates) {
    if (!returnDate || !returnWindow) {
      // One-way outbound: keep morning pickup if non-conflicting; always pause evening home ride.
      const entry = toEntry(date, overlapsAny(outboundWindow, morningShifts), true);
      if (entry) out.push(entry);
    } else if (returnDate === tripDate) {
      const ovMorning = overlapsAny(outboundWindow, morningShifts) || overlapsAny(returnWindow, morningShifts);
      const ovEvening = overlapsAny(outboundWindow, eveningShifts) || blocksEveningReturn(returnWindow);
      const entry = toEntry(date, ovMorning, ovEvening);
      if (entry) out.push(entry);
    } else if (date === tripDate) {
      // Multi-day departure day: keep morning pickup if non-conflicting; always pause evening (away overnight).
      const entry = toEntry(date, overlapsAny(outboundWindow, morningShifts), true);
      if (entry) out.push(entry);
    } else if (date === returnDate) {
      // Multi-day return day: always pause morning pickup (wakes up at destination campus).
      const entry = toEntry(date, true, blocksEveningReturn(returnWindow));
      if (entry) out.push(entry);
    } else {
      // Intermediate away day.
      out.push({ date, scope: "FULL_DAY" });
    }
  }
  return out;
}

function isNonTerminalStatus(status: string | null | undefined): boolean {
  return status !== "CANCELLED" && status !== "COMPLETED";
}

function tripBlocksWindowOnDate(t: AllocatorTripSlice, targetDate: string | undefined, w: TimeWindow): boolean {
  if (t.status === "CANCELLED") return false;
  if (!targetDate || !t.tripDate) {
    return isNonTerminalStatus(t.status) && windowsOverlap(w.startMin, w.endMin, t.startMin, t.endMin);
  }
  const hasActiveReturnHold =
    t.tripKind === "INTER_CAMPUS" &&
    Boolean(t.holdFleetUntilDate) &&
    t.holdFleetUntilDate! > t.tripDate &&
    isNonTerminalStatus(t.returnStatus ?? "SCHEDULED");

  if (t.tripDate === targetDate) {
    if (!isNonTerminalStatus(t.status)) return false;
    const effectiveEnd = hasActiveReturnHold ? 23 * 60 + 59 : t.endMin;
    return windowsOverlap(w.startMin, w.endMin, t.startMin, effectiveEnd);
  }
  if (hasActiveReturnHold && t.tripDate < targetDate && t.holdFleetUntilDate! > targetDate) {
    return true;
  }
  if (hasActiveReturnHold && t.tripDate < targetDate && t.holdFleetUntilDate === targetDate) {
    const endCap = t.returnArrivalMin ?? 23 * 60 + 59;
    return windowsOverlap(w.startMin, w.endMin, 0, endCap);
  }
  return false;
}

/**
 * Picks the best active INTER_CAMPUS corridor connecting originCampusId -> destinationCampusId.
 * Prefers an exact directional corridor, then falls back to reversing an opposite corridor.
 */
export function selectInterCampusRoute(
  routes: AllocatorRoute[],
  routeStopsByRouteId: Map<string, AllocatorRouteStop[]>,
  originCampusId: string,
  destinationCampusId: string
): RouteMatch | null {
  const activeInterCampus = routes.filter(
    (r) => r.route_kind === "INTER_CAMPUS" && r.is_active !== false
  );

  const rankByDuration = (list: AllocatorRoute[]) =>
    [...list].sort((a, b) => {
      const da = a.estimated_duration_mins ?? 9999;
      const db = b.estimated_duration_mins ?? 9999;
      if (da !== db) return da - db;
      return (a.total_distance_km ?? 9999) - (b.total_distance_km ?? 9999);
    });

  const direct = rankByDuration(
    activeInterCampus.filter(
      (r) => r.origin_campus_id === originCampusId && r.destination_campus_id === destinationCampusId
    )
  );

  for (const r of direct) {
    const stops = [...(routeStopsByRouteId.get(r.id) || [])].sort((a, b) => a.stop_order - b.stop_order);
    if (stops.length >= 2) {
      return {
        mode: "DIRECT",
        route: r,
        boardingStopId: stops[0].stop_id,
        destinationStopId: stops[stops.length - 1].stop_id,
        stopCount: stops.length,
        estimatedDurationMins: Math.max(15, Number(r.estimated_duration_mins) || DEFAULT_LEG_DURATION_MINS),
        totalDistanceKm: r.total_distance_km != null ? Number(r.total_distance_km) : null,
      };
    }
  }

  const opposite = rankByDuration(
    activeInterCampus.filter(
      (r) => r.origin_campus_id === destinationCampusId && r.destination_campus_id === originCampusId
    )
  );

  for (const r of opposite) {
    const stops = [...(routeStopsByRouteId.get(r.id) || [])].sort((a, b) => a.stop_order - b.stop_order);
    if (stops.length >= 2) {
      return {
        mode: "REVERSED",
        route: r,
        boardingStopId: stops[stops.length - 1].stop_id,
        destinationStopId: stops[0].stop_id,
        stopCount: stops.length,
        estimatedDurationMins: Math.max(15, Number(r.estimated_duration_mins) || DEFAULT_LEG_DURATION_MINS),
        totalDistanceKm: r.total_distance_km != null ? Number(r.total_distance_km) : null,
      };
    }
  }

  return null;
}

/**
 * Ranks every ACTIVE bus at originCampusId that fits all riders and has zero schedule conflicts
 * across every requested leg window (e.g., outbound + optional return leg).
 */
export function selectInterCampusBusAndCrew(input: {
  originCampusId: string;
  totalRiders: number;
  windows?: TimeWindow[];
  datedWindows?: DatedTimeWindow[];
  buses: AllocatorBus[];
  existingTripsOnDate: AllocatorTripSlice[];
  crewAssignments: AllocatorCrewAssignment[];
  staffById: Map<string, AllocatorStaffMember>;
  userCampusByUserId: Map<string, string | null>;
  peakWindowsByRouteId?: Map<string, TimeWindow[]>;
}): BusAllocationResult {
  const {
    originCampusId,
    totalRiders,
    windows = [],
    datedWindows,
    buses,
    existingTripsOnDate,
    crewAssignments,
    staffById,
    userCampusByUserId,
    peakWindowsByRouteId = new Map(),
  } = input;
  const checkWindows: DatedTimeWindow[] =
    datedWindows && datedWindows.length > 0
      ? datedWindows
      : windows.map((w) => ({ date: "", ...w }));

  if (totalRiders < 1) {
    return { candidates: [], selected: null, reasonIfEmpty: "Assign at least one student or teacher." };
  }

  const originBuses = buses.filter((b) => b.campusId === originCampusId && b.status === "ACTIVE");
  if (originBuses.length === 0) {
    return { candidates: [], selected: null, reasonIfEmpty: "This origin campus has no active buses." };
  }

  const sizedBuses = originBuses.filter((b) => b.capacity >= totalRiders);
  if (sizedBuses.length === 0) {
    const largest = Math.max(...originBuses.map((b) => b.capacity));
    return {
      candidates: [],
      selected: null,
      reasonIfEmpty: `The largest active bus at this campus seats ${largest}, which cannot fit ${totalRiders} riders.`,
    };
  }

  const candidateTrips = existingTripsOnDate.filter((t) => t.status !== "CANCELLED");
  const busFree = (busId: number) =>
    checkWindows.every(
      (w) => !candidateTrips.some((t) => t.busId === busId && tripBlocksWindowOnDate(t, w.date || undefined, w))
    );

  const freeBuses = sizedBuses.filter((b) => busFree(b.id));
  if (freeBuses.length === 0) {
    return {
      candidates: [],
      selected: null,
      reasonIfEmpty: "Every suitable active bus at this campus is already scheduled during that date/time window.",
    };
  }

  const crewByBusId = new Map(crewAssignments.map((c) => [c.busId, c]));

  const staffFree = (staffId: string | null | undefined, col: "driverId" | "conductorId"): AllocatorStaffMember | null => {
    if (!staffId) return null;
    const member = staffById.get(staffId);
    if (!member || !member.isActive) return null;
    if (col === "driverId" && member.role !== "driver") return null;
    if (col === "conductorId" && member.role !== "conductor" && member.role !== "driver") return null;
    const busy = checkWindows.some((w) =>
      candidateTrips.some(
        (t) =>
          (t.driverId === member.id || t.conductorId === member.id) &&
          tripBlocksWindowOnDate(t, w.date || undefined, w)
      )
    );
    return busy ? null : member;
  };

  const campusPoolStaff = Array.from(staffById.values()).filter((m) => {
    if (!m.isActive) return false;
    const cId = m.userId ? userCampusByUserId.get(m.userId) : undefined;
    return !cId || cId === originCampusId;
  });

  const findPoolMember = (roleType: "driver" | "conductor", excludeId?: string | null): AllocatorStaffMember | null => {
    for (const m of campusPoolStaff) {
      if (excludeId && m.id === excludeId) continue;
      if (roleType === "driver" && m.role !== "driver") continue;
      if (roleType === "conductor" && m.role !== "conductor" && m.role !== "driver") continue;
      const busy = checkWindows.some((w) =>
        candidateTrips.some(
          (t) =>
            (t.driverId === m.id || t.conductorId === m.id) &&
            tripBlocksWindowOnDate(t, w.date || undefined, w)
        )
      );
      if (!busy) return m;
    }
    return null;
  };

  const candidates: BusCrewCandidate[] = freeBuses.map((bus) => {
    const unusedSeats = Math.max(0, bus.capacity - totalRiders);
    const standing = crewByBusId.get(bus.id);
    const standingDriver = staffFree(standing?.driverId, "driverId");
    const standingConductor = staffFree(
      standing?.conductorId && standing.conductorId !== standingDriver?.id ? standing.conductorId : null,
      "conductorId"
    );

    const warnings: string[] = [];
    let driver = standingDriver;
    let conductor = standingConductor;

    if (!driver) {
      driver = findPoolMember("driver", conductor?.id);
      if (driver) warnings.push(`Using free campus driver (${driver.fullName}) instead of regular crew.`);
    }
    if (!conductor) {
      conductor = findPoolMember("conductor", driver?.id);
    }

    let crewSource: BusCrewCandidate["crewSource"] = "UNASSIGNED";
    if (standingDriver && standingConductor) crewSource = "STANDING";
    else if (standingDriver || standingConductor) crewSource = "MIXED";
    else if (driver || conductor) crewSource = "POOL";

    if (!driver) {
      warnings.push("No conflict-free driver is available; assign a driver in Bus crew before departure.");
    }

    let peakProtected = true;
    let peakScore = 50;
    if (bus.currentRouteId) {
      const routeWindows = peakWindowsByRouteId.get(bus.currentRouteId) || [];
      const nearShift = checkWindows.some((w) =>
        routeWindows.some((rw: TimeWindow) => windowsOverlap(w.startMin, w.endMin, rw.startMin, rw.endMin, PEAK_PROTECTION_BUFFER_MINS))
      );
      peakProtected = !nearShift;
      peakScore = nearShift ? 0 : 25;
      if (nearShift) {
        warnings.push("Allocated bus is also assigned to a commuter route near this window.");
      }
    }

    const crewScore =
      standingDriver && standingConductor
        ? 40
        : standingDriver
          ? 24
          : driver && conductor
            ? 15
            : driver
              ? 10
              : 0;

    const score = 1000 - unusedSeats * 2 + peakScore + crewScore;

    return {
      bus,
      driver,
      conductor,
      crewSource,
      score,
      unusedSeats,
      peakProtected,
      warnings,
    };
  });

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.bus.busNumber - b.bus.busNumber;
  });

  return {
    candidates,
    selected: candidates[0] ?? null,
    reasonIfEmpty: candidates.length ? null : "No available bus found.",
  };
}
