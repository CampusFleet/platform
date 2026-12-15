import { db } from "@/lib/supabaseClient";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { scopedFleetLive } from "@/lib/security/campus-views";
import { loadManifest, loadTripById, type DutyPassenger, type DutyTrip } from "@/lib/crew/duty";
import { photoRef } from "@/lib/students/photo-ref";
import type { FleetRun } from "@/lib/manager/fleet-live";
/**
 * Transport admin → Trips, as a drill-down (server-only): dates (newest first, 10 per page) → shifts →
 * routes → buses → riders (list or seat layout). Cancelled runs are left out, as on the dispatch board.
 * Every step is limited to the caller's campuses (a run counts when its route or its bus is theirs).
 */
type Who = { userId: string; role: string };
export const DAYS_PER_PAGE = 10;

export interface TripDay {
  date: string;
  runs: number;
  buses: number;
  shifts: number;
  completed: number;
  inProgress: number;
}

/** Dates that have runs, newest first. `before`: only dates before this one (the next page). */
export async function listTripDays(who: Who, before: string | null): Promise<{ days: TripDay[]; nextBefore: string | null }> {
  const f = await getCampusFleet(who);
  let q = db
    .from("trips")
    .select("trip_date, status, bus_id, route_id, shift_id")
    .neq("status", "CANCELLED")
    .not("trip_date", "is", null)
    .order("trip_date", { ascending: false })
    .limit(3000);
  if (before) q = q.lt("trip_date", before);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const byDate = new Map<string, { runs: number; buses: Set<number>; shifts: Set<string>; completed: number; inProgress: number }>();
  for (const t of (data || []) as any[]) {
    if (!f.all && !f.routeOk(t.route_id) && !f.busOk(t.bus_id)) continue;
    let d = byDate.get(t.trip_date);
    if (!d) {
      if (byDate.size >= DAYS_PER_PAGE + 1) break; // one extra date tells us there is another page
      d = { runs: 0, buses: new Set(), shifts: new Set(), completed: 0, inProgress: 0 };
      byDate.set(t.trip_date, d);
    }
    d.runs++;
    if (t.bus_id != null) d.buses.add(Number(t.bus_id));
    if (t.shift_id) d.shifts.add(t.shift_id);
    if (t.status === "COMPLETED") d.completed++;
    if (t.status === "IN_PROGRESS") d.inProgress++;
  }
  const all = Array.from(byDate.entries()).map(([date, d]) => ({
    date,
    runs: d.runs,
    buses: d.buses.size,
    shifts: d.shifts.size,
    completed: d.completed,
    inProgress: d.inProgress,
  }));
  const days = all.slice(0, DAYS_PER_PAGE);
  return { days, nextBefore: all.length > DAYS_PER_PAGE ? days[days.length - 1].date : null };
}

/** Every run of one date (shift, route, bus, crew, rider counts), for the shift / route / bus cards. */
export async function dayRuns(who: Who, date: string): Promise<FleetRun[]> {
  const runs = await scopedFleetLive(who, date);
  return runs.map((r) => ({ ...r, gps: null }));
}

export interface RunRiders {
  trip: DutyTrip & { tripDate: string | null };
  riders: DutyPassenger[];
}

/** One run's riders (read-only: no seats are assigned here). null = not found or another campus. */
export async function runRiders(who: Who, tripId: string): Promise<RunRiders | null> {
  const [trip, f] = await Promise.all([loadTripById(tripId), getCampusFleet(who)]);
  if (!trip) return null;
  if (!f.all && !f.routeOk(trip.routeId) && !f.busOk(trip.bus.id)) return null;
  const { manifest } = await loadManifest(trip, { assignSeats: false });
  // Student photos through the access-checked portrait route (they live in private storage or as data URLs).
  const riders = manifest.map((p) => ({
    ...p,
    photoUrl: p.kind === "STUDENT" ? (p.photoUrl ? `/api/biometrics/portrait/${encodeURIComponent(p.studentId)}` : "") : photoRef(p.photoUrl, null) || "",
  }));
  const { routeId: _r, ...rest } = trip;
  return { trip: rest, riders };
}
