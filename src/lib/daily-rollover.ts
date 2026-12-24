import { supabaseAdmin } from "./supabaseClient";
import { zoneTripFarePaise } from "./fares/zone-fare";
import { getTodayIST } from "./time-manager";
import { createTripId } from "./id";
import { planTrips, toMinutes, type PlanShift, type PlannedTrip } from "./trip-planner";
import { planBusDays, type DayPlan, type DayRun } from "./fleet/bus-day";
import { loadDriveTimes } from "./fleet/places";
import { SYSTEM_ACTOR, writeAudit, type AuditActor } from "./audit/log";

export interface DailyRolloverResult {
  success: boolean;
  targetDate: string;
  alreadyInitialized?: boolean;
  archivedTripsCount: number;
  archivedBookingsCount: number;
  newTripsCount: number;
  resetBusesCount: number;
  /** Trips created without a bus because every bus on the route was busy. */
  needsBusCount?: number;
  message: string;
}

/**
 * Executes the daily operational rollover:
 * 1. Archives yesterday's incomplete trips to COMPLETED.
 * 2. Marks unboarded CONFIRMED bookings on past trips as NO_SHOW (preserving historical records).
 * 3. Creates one trip per (route, shift) the students' class timetables need today (lib/trip-planner.ts).
 *    With force, only missing (route, shift) trips are added; existing trips are never duplicated.
 * 4. Resets bus occupancy to 0.
 * 5. Records an immutable audit log entry.
 */
export async function executeDailyRollover(
  targetDateParam?: string,
  /** actor: who started it (audit). Cron and other system callers leave it out: SYSTEM_ACTOR. */
  options: { force?: boolean; triggeredBy?: string; actor?: AuditActor } = {}
): Promise<DailyRolloverResult> {
  const targetDate = targetDateParam || getTodayIST();

  try {
    // 0. Shift time changes saved "from tomorrow" take effect now, before today's runs are planned.
    //    Never for a future date (a manual rollover ahead of time must not apply them early).
    if (targetDate <= getTodayIST()) {
      const { applyPendingShiftChanges } = await import("./shifts/changes");
      const r = await applyPendingShiftChanges(targetDate, options.actor || SYSTEM_ACTOR).catch(() => ({ applied: 0 }));
      if (r.applied > 0) {
        const { cacheDel } = await import("./redis");
        await cacheDel("api:shifts:all").catch(() => false);
      }
    }

    // 1. Check if regular daily commuter trips already exist for targetDate
    // (Pre-scheduled inter-campus trips may already exist ahead of midnight rollover and must not skip regular planning.)
    const { data: existingTripsRaw, error: checkErr } = await supabaseAdmin
      .from("trips")
      .select("id, status, route_id, shift_id, bus_id, trip_kind, origin_campus_id, destination_campus_id, departure_time, arrival_time")
      .eq("trip_date", targetDate);

    if (checkErr) {
      console.error("[DailyRollover] Error checking existing trips:", checkErr);
    }

    const existingTrips = existingTripsRaw || [];
    const regularExisting = existingTrips.filter((t: any) => t.trip_kind !== "INTER_CAMPUS" && t.shift_id != null);

    if (regularExisting.length > 0 && !options.force) {
      return {
        success: true,
        targetDate,
        alreadyInitialized: true,
        archivedTripsCount: 0,
        archivedBookingsCount: 0,
        newTripsCount: existingTrips.length,
        resetBusesCount: 0,
        message: `Operational trips for ${targetDate} are already active (${existingTrips.length} trips).`,
      };
    }

    // 2. Archive past incomplete trips (trip_date < targetDate)
    let archivedTripsCount = 0;
    let archivedBookingsCount = 0;

    const { data: pastIncompleteTrips } = await supabaseAdmin
      .from("trips")
      .select("id, trip_code, trip_date, status")
      .lt("trip_date", targetDate)
      .in("status", ["SCHEDULED", "IN_PROGRESS", "DELAYED"]);

    if (pastIncompleteTrips && pastIncompleteTrips.length > 0) {
      const pastTripIds = pastIncompleteTrips.map((t) => t.id);

      // Transition past trips to COMPLETED
      const { error: archiveTripErr } = await supabaseAdmin
        .from("trips")
        .update({
          status: "COMPLETED",
          completed_at: new Date().toISOString(),
        })
        .in("id", pastTripIds);

      if (!archiveTripErr) {
        archivedTripsCount = pastTripIds.length;
      }

      // Transition unboarded reservations on those past trips from CONFIRMED to NO_SHOW
      const { data: pastConfirmedBookings } = await supabaseAdmin
        .from("bus_reservations")
        .select("id")
        .in("trip_id", pastTripIds)
        .eq("status", "CONFIRMED");

      if (pastConfirmedBookings && pastConfirmedBookings.length > 0) {
        const bkIds = pastConfirmedBookings.map((b) => b.id);
        const { error: bkErr } = await supabaseAdmin
          .from("bus_reservations")
          .update({ status: "NO_SHOW" })
          .in("id", bkIds);

        if (!bkErr) {
          archivedBookingsCount = bkIds.length;
        }
      }
    }

    // 3. Master data (regular commuter routes and daily shifts only)
    const [{ data: routes }, { data: shifts }, { data: buses }, { data: staffList }] = await Promise.all([
      supabaseAdmin.from("routes").select("id, code, is_active, route_kind").eq("is_active", true),
      supabaseAdmin.from("shifts").select("id, type, direction, start_time, end_time, is_special, is_active").eq("is_active", true),
      supabaseAdmin.from("buses").select("id, bus_number, current_route_id, status").eq("status", "ACTIVE"),
      supabaseAdmin.from("staff").select("id, employee_code, role, is_active"),
    ]);

    const commuterRoutes = (routes || []).filter((r: any) => r.route_kind !== "INTER_CAMPUS");

    // Direction from the shift row; old rows without a direction fall back to the shift type.
    const planShifts: PlanShift[] = (shifts || [])
      .filter((s: any) => !s.is_special && s.direction !== "CAMPUS_TO_CAMPUS")
      .map((s: any) => ({
        id: s.id,
        direction: s.direction || (s.type === "MORNING" ? "HOME_TO_CAMPUS" : s.type === "AFTERNOON" || s.type === "EVENING" ? "CAMPUS_TO_HOME" : null),
        start: s.start_time,
        end: s.end_time,
      }));

    // 1b. Multi-day inter-campus fleet holds (trips that departed earlier and haven't returned yet).
    const { data: multiDayHoldsRaw } = await (supabaseAdmin as any)
      .from("trips")
      .select("id, bus_id, driver_id, conductor_id, trip_date, hold_fleet_until_date, return_trip_id, status")
      .eq("trip_kind", "INTER_CAMPUS")
      .lt("trip_date", targetDate)
      .gte("hold_fleet_until_date", targetDate)
      .neq("status", "CANCELLED");

    const holdReturnIds = (multiDayHoldsRaw || []).map((t: any) => t.return_trip_id).filter(Boolean) as string[];
    const { data: holdReturns } = holdReturnIds.length
      ? await (supabaseAdmin as any).from("trips").select("id, status").in("id", holdReturnIds)
      : { data: [] as any[] };
    const returnStatusById = new Map<string, string>((holdReturns || []).map((r: any) => [r.id, String(r.status || "")]));
    const activeMultiDayHolds = (multiDayHoldsRaw || []).filter((t: any) => {
      if (!t.return_trip_id) return true;
      const rs = returnStatusById.get(t.return_trip_id);
      return rs !== "CANCELLED" && rs !== "COMPLETED";
    });
    const heldAllDayBusIds = new Set<number>(
      activeMultiDayHolds.filter((t: any) => t.hold_fleet_until_date > targetDate && t.bus_id != null).map((t: any) => Number(t.bus_id))
    );
    const heldPartialBusIds = new Set<number>(
      activeMultiDayHolds.filter((t: any) => t.hold_fleet_until_date === targetDate && t.bus_id != null).map((t: any) => Number(t.bus_id))
    );
    // Outbound trips that depart today and keep their bus overnight block the rest of today after departure.
    const availableBuses = (buses || []).filter((b: any) => !heldAllDayBusIds.has(Number(b.id)) && !heldPartialBusIds.has(Number(b.id)));

    // 4. Which shifts each route needs today, from the students' class timetables.
    const demand = await loadRouteShiftDemand(targetDate);
    const existingPairs = new Set(existingTrips.filter((t: any) => t.shift_id).map((t: any) => `${t.route_id}|${t.shift_id}`));
    const plan0 = planTrips({
      routes: commuterRoutes.map((r: any) => ({ id: r.id })),
      buses: availableBuses.map((b: any) => ({ id: b.id, routeId: b.current_route_id })),
      shifts: planShifts,
      demand,
      existing: existingPairs,
    });
    // A day per bus (fleet plan Task 4): where it sleeps, empty drives, sharing buses of the same campus.
    // Falls back to "first free bus on the route" (plan0) before migration 20270102.
    const heldBusIds = new Set<number>([...Array.from(heldAllDayBusIds), ...Array.from(heldPartialBusIds)]);
    const dayPlan = await planDays(plan0, planShifts, existingTrips || [], heldBusIds).catch((e) => {
      console.warn("[DailyRollover] bus day plan skipped:", e?.message);
      return null;
    });
    const planned = new Map((dayPlan?.assignments || []).map((a) => [`${a.routeId}|${a.shiftId}`, a.busId]));
    const plan = dayPlan ? plan0.map((p) => ({ ...p, busId: planned.has(`${p.routeId}|${p.shiftId}`) ? planned.get(`${p.routeId}|${p.shiftId}`)! : p.busId })) : plan0;

    // 5. Crew: the bus's crew from its most recent trip (set by the transport manager), else the
    //    DRV-/CND-<bus number> employee-code convention.
    const busIds = (buses || []).map((b: any) => b.id);
    const { data: recentTrips } = busIds.length
      ? await supabaseAdmin
          .from("trips")
          .select("bus_id, driver_id, conductor_id, trip_date")
          .in("bus_id", busIds)
          .lt("trip_date", targetDate)
          .order("trip_date", { ascending: false })
          .limit(500)
      : { data: [] as any[] };
    const lastCrew = new Map<number, { driver: string | null; conductor: string | null }>();
    for (const t of recentTrips || []) {
      const cur = lastCrew.get(t.bus_id) || { driver: null, conductor: null };
      lastCrew.set(t.bus_id, { driver: cur.driver || t.driver_id, conductor: cur.conductor || t.conductor_id });
    }
    // Standing crew per bus (crew page, migration 20261122) wins over the last trip's crew.
    const { data: standing, error: standingErr } = await (supabaseAdmin as any)
      .from("bus_crew_assignments")
      .select("bus_id, driver_id, conductor_id");
    const hasStanding = !standingErr;
    if (hasStanding) {
      for (const b of busIds) lastCrew.set(b, { driver: null, conductor: null });
      for (const c of standing || []) lastCrew.set(c.bus_id, { driver: c.driver_id, conductor: c.conductor_id });
    }
    const staff = (staffList || []).filter((s: any) => s.is_active !== false);
    const byCode = (prefix: string, busNumber: string) => {
      const n = String(Number(busNumber));
      return staff.find((s: any) => s.employee_code === `${prefix}-${n.padStart(2, "0")}` || s.employee_code === `${prefix}-${n}`)?.id ?? null;
    };
    const busById = new Map((buses || []).map((b: any) => [b.id, b]));
    const routeById = new Map((routes || []).map((r: any) => [r.id, r]));
    const shiftById = new Map((shifts || []).map((s: any) => [s.id, s]));
    const dateClean = targetDate.replace(/[^0-9]/g, "");

    const newTripsToInsert: any[] = plan.map((p) => {
      const bus = p.busId != null ? busById.get(p.busId) : null;
      const crew = p.busId != null ? lastCrew.get(p.busId) : undefined;
      const route = routeById.get(p.routeId);
      const time = String(shiftById.get(p.shiftId)?.start_time || "").slice(0, 5).replace(":", "");
      return {
        id: createTripId(),
        // Internal only (never shown to students).
        trip_code: `TRIP-${String(route?.code || p.routeId).toUpperCase().replace(/[^A-Z0-9]/g, "")}-${time}-${dateClean}`,
        route_id: p.routeId,
        bus_id: p.busId,
        shift_id: p.shiftId,
        // With standing crew, an empty slot stays empty (shown as "needs crew"), never guessed.
        driver_id: bus ? crew?.driver || (hasStanding ? null : byCode("DRV", bus.bus_number)) : null,
        conductor_id: bus ? crew?.conductor || (hasStanding ? null : byCode("CND", bus.bus_number)) : null,
        trip_date: targetDate,
        status: "SCHEDULED",
        delay_minutes: 0,
        manifest_locked: false,
        current_stop_index: 0,
      };
    });
    const needsBus = plan.filter((p) => p.busId == null).length;
    const operationalBuses = buses || [];

    // Deduplicate by trip id
    const uniqueTripsToInsert = Array.from(new Map(newTripsToInsert.map((t) => [t.id, t])).values());

    let newTripsCount = 0;
    if (uniqueTripsToInsert.length > 0) {
      const { data: inserted, error: insertErr } = await supabaseAdmin
        .from("trips")
        .upsert(uniqueTripsToInsert, { onConflict: "id" })
        .select("id");

      if (insertErr) {
        console.error("[DailyRollover] Trip upsert error:", insertErr);
        throw insertErr;
      }
      newTripsCount = inserted ? inserted.length : newTripsToInsert.length;
    }

    // Save each bus's day and the over-capacity fixes (fleet plan Task 5).
    if (dayPlan) {
      const tripIds = new Map<string, string>();
      for (const t of existingTrips || []) tripIds.set(`${t.route_id}|${t.shift_id}`, t.id);
      for (const t of uniqueTripsToInsert) tripIds.set(`${t.route_id}|${t.shift_id}`, t.id);
      const { saveDayPlans } = await import("./fleet/day-store");
      await saveDayPlans(targetDate, dayPlan, (r, s) => tripIds.get(`${r}|${s}`) || null);
    }

    // 5. Reset Bus Occupancy to 0
    let resetBusesCount = 0;
    // Only on a fresh commuter day: a forced re-run mid-day keeps current occupancy.
    if (regularExisting.length === 0) {
      const { error: resetBusErr } = await supabaseAdmin
        .from("buses")
        .update({ occupancy: 0 })
        .neq("status", "MAINTENANCE");
      if (!resetBusErr) resetBusesCount = operationalBuses.length;
    }

    // 6. Expire past dynamic bus merge suggestions
    try {
      await supabaseAdmin
        .from("bus_merge_suggestions")
        .update({ status: "EXPIRED" })
        .eq("status", "PENDING")
        .lt("created_at", targetDate);
    } catch {
      // Non-critical if table doesn't have created_at column
    }

    // 7. Record Immutable Audit Log Entry
    await writeAudit(options.actor ?? SYSTEM_ACTOR, {
      action: "DAILY_ROLLOVER_SUCCESS",
      entity: "DailyTransitLifecycle",
      entityId: targetDate,
      reason: `Rollover to operational date ${targetDate} triggered by ${options.triggeredBy || "SYSTEM_CRON"}. Archived ${archivedTripsCount} past trips and ${archivedBookingsCount} bookings. Generated ${newTripsCount} fresh scheduled trips.`,
      newValue: {
        targetDate,
        archivedTripsCount,
        archivedBookingsCount,
        newTripsCount,
        resetBusesCount,
        needsBusCount: needsBus,
      },
    });

    return {
      success: true,
      targetDate,
      alreadyInitialized: false,
      archivedTripsCount,
      archivedBookingsCount,
      newTripsCount,
      resetBusesCount,
      needsBusCount: needsBus,
      message: `Created ${newTripsCount} trips for ${targetDate}${needsBus ? `; ${needsBus} need a bus (no free bus on the route at that time)` : ""}.`,
    };
  } catch (error: any) {
    console.error("[DailyRollover] Fatal error during daily rollover:", error);
    return {
      success: false,
      targetDate,
      archivedTripsCount: 0,
      archivedBookingsCount: 0,
      newTripsCount: 0,
      resetBusesCount: 0,
      message: `Failed to complete daily rollover: ${error.message || error}`,
    };
  }
}

/**
 * Shift ids each route needs on `date`: for every class with transport that day (timetable, else
 * shift demand), the incoming and outgoing shift, on the routes its paying students ride.
 * Returns null when no class has a timetable row for that weekday (rollover then uses defaults).
 */
async function loadRouteShiftDemand(date: string): Promise<Map<string, Set<string>> | null> {
  const days = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
  const dow = days[new Date(`${date}T12:00:00+05:30`).getUTCDay()];
  const cols = "class_id, incoming_shift_id, outgoing_shift_id, is_today_off";
  const [{ data: css }, { data: demandRows }] = await Promise.all([
    supabaseAdmin.from("class_shift_schedules").select(cols).eq("day_of_week", dow),
    supabaseAdmin.from("shift_demands").select(cols).eq("day_of_week", dow),
  ]);
  const byClass = new Map<string, { incoming_shift_id: string | null; outgoing_shift_id: string | null; is_today_off: boolean | null }>();
  for (const r of demandRows || []) if (r.class_id) byClass.set(r.class_id, r);
  for (const r of css || []) if (r.class_id) byClass.set(r.class_id, r); // the timetable wins over demand
  // Teachers who ride that day also need a trip on their route + shifts (migration 20261114).
  const { data: teacherRides, error: trErr } = await (supabaseAdmin as any)
    .from("teacher_rides")
    .select("route_id, incoming_shift_id, outgoing_shift_id, days, is_active")
    .eq("is_active", true);
  const riding = (trErr ? [] : teacherRides || []).filter((t: any) => t.route_id && (t.days || []).includes(dow));
  if (byClass.size === 0 && riding.length === 0) return null;

  const { data: students } = await supabaseAdmin
    .from("students_full")
    .select("id, class_id, primary_route_id, primary_stop_id, auto_assigned_stop_id, has_active_subscription, payment_status, transport_access_suspended")
    .not("class_id", "is", null);
  const { data: prefRows } = await supabaseAdmin
    .from("students")
    .select("id, preferred_incoming_shift_id, preferred_outgoing_shift_id")
    .or("preferred_incoming_shift_id.not.is.null,preferred_outgoing_shift_id.not.is.null");
  const prefById = new Map<string, { incoming: string | null; outgoing: string | null }>();
  for (const p of prefRows || []) {
    prefById.set(p.id, { incoming: p.preferred_incoming_shift_id, outgoing: p.preferred_outgoing_shift_id });
  }
  const { data: rs } = await supabaseAdmin.from("route_stops").select("route_id, stop_id");
  const routeOfStop = new Map<string, string>();
  for (const r of rs || []) if (r.stop_id && r.route_id && !routeOfStop.has(r.stop_id)) routeOfStop.set(r.stop_id, r.route_id);

  // Pay-per-trip students (fares F5) ride too: PER_TRIP chosen on a campus with pay per trip on and a per-trip
  // fare on their zone (same rule as student_pays_per_trip, 20270129). Before migration 20261220 these queries
  // fail and nobody is added.
  const perTrip = new Set<string>();
  const [{ data: ptRows }, { data: ptCampuses }, { data: ptZones }] = await Promise.all([
    supabaseAdmin.from("students").select("id, campus_id, zone_id").eq("billing_mode", "PER_TRIP"),
    supabaseAdmin.from("fare_settings").select("campus_id").eq("per_trip_enabled", true),
    supabaseAdmin.from("transit_zones").select("*"),
  ]);
  const ptOn = new Set(((ptCampuses || []) as { campus_id: string }[]).map((c) => c.campus_id));
  const fareZones = new Set(((ptZones || []) as any[]).filter((z) => zoneTripFarePaise({ perTripFarePaise: z.per_trip_fare_paise ?? null, isActive: z.is_active }) != null).map((z) => z.id as string));
  for (const r of (ptRows || []) as { id: string; campus_id: string | null; zone_id: string | null }[]) {
    if (r.campus_id && ptOn.has(r.campus_id) && r.zone_id && fareZones.has(r.zone_id)) perTrip.add(r.id);
  }

  const demand = new Map<string, Set<string>>();
  for (const s of students || []) {
    if (s.transport_access_suspended) continue;
    if (!(s.has_active_subscription || s.payment_status === "APPROVED" || s.payment_status === "COMPLETED" || perTrip.has(s.id as string))) continue;
    const sched = byClass.get(s.class_id as string);
    if (!sched || sched.is_today_off) continue;
    const stop = s.auto_assigned_stop_id || s.primary_stop_id;
    const route = s.primary_route_id || (stop ? routeOfStop.get(stop) : undefined);
    if (!route) continue;
    const set = demand.get(route) || new Set<string>();
    if (sched.incoming_shift_id) set.add(sched.incoming_shift_id);
    if (sched.outgoing_shift_id) set.add(sched.outgoing_shift_id);
    // Also demand trips for student's preferred shifts (they ride a different bus time)
    const pref = prefById.get(s.id as string);
    if (pref?.incoming) set.add(pref.incoming);
    if (pref?.outgoing) set.add(pref.outgoing);
    demand.set(route, set);
  }
  for (const t of riding) {
    const set = demand.get(t.route_id) || new Set<string>();
    if (t.incoming_shift_id) set.add(t.incoming_shift_id);
    if (t.outgoing_shift_id) set.add(t.outgoing_shift_id);
    demand.set(t.route_id, set);
  }
  return demand;
}

/**
 * Bus days for the runs the timetable needs (fleet plan Task 4). Runs already in the database keep their bus.
 * null = the depot / campus columns are not there yet (migration 20270102): the old plan is used.
 */
async function planDays(needed: PlannedTrip[], shifts: PlanShift[], existing: any[], excludedBusIds = new Set<number>()): Promise<DayPlan | null> {
  const [{ data: routes, error: rErr }, { data: buses, error: bErr }, drive] = await Promise.all([
    (supabaseAdmin as any).from("routes").select("id, campus_id, destination_campus_id, origin_campus_id, rest_zone_id").eq("is_active", true),
    (supabaseAdmin as any).from("buses").select("id, current_route_id, campus_id, home_rest_zone_id").eq("status", "ACTIVE"),
    loadDriveTimes(),
  ]);
  if (rErr || bErr) return null;
  const routeById = new Map<string, any>((routes || []).map((r: any) => [r.id, r]));
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  const routeCampus = (id: string) => {
    const r = routeById.get(id);
    return r ? r.campus_id || r.destination_campus_id || r.origin_campus_id || null : null;
  };
  const toRun = (routeId: string, shiftId: string, fixedBusId?: number | null): DayRun | null => {
    const sh = shiftById.get(shiftId);
    const r = routeById.get(routeId);
    if (!sh || !r) return null;
    const start = toMinutes(sh.start) ?? 0;
    let end = toMinutes(sh.end);
    if (end == null || end <= start) end = start + 90;
    return { routeId, shiftId, direction: sh.direction || "HOME_TO_CAMPUS", start, end, campusId: routeCampus(routeId), depotId: r.rest_zone_id || null, fixedBusId };
  };
  const existingRun = (t: any): DayRun | null => {
    if (t.status === "CANCELLED") return null;
    if (t.shift_id) return toRun(t.route_id, t.shift_id, t.bus_id ?? null);
    if (t.route_id && t.departure_time) {
      const start = toMinutes(String(t.departure_time).slice(0, 5));
      if (start == null) return null;
      let end = t.arrival_time ? toMinutes(String(t.arrival_time).slice(0, 5)) : null;
      if (end == null || end <= start) end = start + 90;
      const r = routeById.get(t.route_id);
      return {
        routeId: t.route_id,
        shiftId: `adhoc:${t.id}`,
        tripId: t.id,
        direction: t.trip_kind === "INTER_CAMPUS" ? "CAMPUS_TO_CAMPUS" : "HOME_TO_CAMPUS",
        start,
        end,
        campusId: t.origin_campus_id || routeCampus(t.route_id),
        destinationCampusId: t.destination_campus_id || r?.destination_campus_id || null,
        depotId: r?.rest_zone_id || null,
        fixedBusId: t.bus_id ?? null,
      };
    }
    return null;
  };
  const runs: DayRun[] = [
    ...existing.map(existingRun),
    ...needed.map((n) => toRun(n.routeId, n.shiftId)),
  ].filter((x): x is DayRun => Boolean(x));
  return planBusDays({
    runs,
    buses: (buses || [])
      .filter((b: any) => !excludedBusIds.has(Number(b.id)))
      .map((b: any) => ({ id: Number(b.id), routeId: b.current_route_id, campusId: b.campus_id || null, homeDepotId: b.home_rest_zone_id || null })),
    driveMin: (c, d) => drive.get(`${c}|${d}`),
    routeCampus,
  });
}
