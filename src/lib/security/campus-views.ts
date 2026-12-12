import { db } from "@/lib/supabaseClient";
import { getFleetPlan, type FleetPlan, type FleetPlanAction } from "@/lib/manager/fleet-plan";
import { getFleetLive, type FleetRun } from "@/lib/manager/fleet-live";
import { getBusDirectory, getBusMonitorDetail } from "@/lib/manager/bus-monitor";
import { getDispatchBoard, type DispatchAction } from "@/lib/manager/dispatch";
import { getCampusFleet, type CampusFleet } from "./campus-scope";

/**
 * Fleet screens limited to the caller's campuses (server-only). Each wraps the unscoped loader and drops
 * buses, routes and runs of other campuses; the `check*` functions refuse writes outside the caller's campuses.
 * A run is in scope when its route or its bus is.
 */
type Who = { userId: string; role: string };

const runOk = (f: CampusFleet, r: { routeId: string | null; bus: { id: number } | null }) => f.routeOk(r.routeId) || f.busOk(r.bus?.id);

export async function scopedFleetPlan(who: Who): Promise<FleetPlan> {
  const [plan, f] = await Promise.all([getFleetPlan(), getCampusFleet(who)]);
  if (f.all) return plan;
  return { ...plan, buses: plan.buses.filter((b) => f.busOk(b.id)), routes: plan.routes.filter((r) => f.routeOk(r.id)) };
}

export async function scopedFleetLive(who: Who, date?: string): Promise<FleetRun[]> {
  const [runs, f] = await Promise.all([getFleetLive(date), getCampusFleet(who)]);
  return f.all ? runs : runs.filter((r) => runOk(f, r));
}

export async function scopedBusDirectory(who: Who) {
  const [data, f] = await Promise.all([getBusDirectory(), getCampusFleet(who)]);
  return f.all ? data : { ...data, buses: data.buses.filter((b) => f.busOk(b.id)) };
}

/** null when the bus does not exist or is on another campus (shown as "not found"). */
export async function scopedBusDetail(who: Who, busId: number) {
  const f = await getCampusFleet(who);
  if (!f.busOk(busId)) return null;
  return getBusMonitorDetail(busId);
}

export async function scopedDispatchBoard(who: Who, date: string) {
  const [board, f] = await Promise.all([getDispatchBoard(date), getCampusFleet(who)]);
  if (f.all) return board;
  return {
    ...board,
    runs: board.runs.filter((r) => runOk(f, r)),
    buses: board.buses.filter((b) => f.busOk(b.id)),
    routes: board.routes.filter((r) => f.routeOk(r.id)),
  };
}

const OUTSIDE = "This belongs to a campus you do not work on.";

/** Error text when the fleet-plan change touches a bus or route outside the caller's campuses, else null. */
export async function checkFleetPlanAction(who: Who, a: FleetPlanAction): Promise<string | null> {
  const f = await getCampusFleet(who);
  if (f.all) return null;
  if (a.action === "ROUTES") {
    for (const c of a.changes) {
      if (!f.busOk(c.busId)) return OUTSIDE;
      if (c.to && !f.routeOk(c.to)) return OUTSIDE;
    }
    return null;
  }
  if (!f.busOk(a.busId)) return OUTSIDE;
  if (a.action === "ROUTE" && a.routeId && !f.routeOk(a.routeId)) return OUTSIDE;
  return null;
}

/** Error text when the dispatch change is outside the caller's campuses, else null. */
export async function checkDispatchAction(who: Who, a: DispatchAction): Promise<string | null> {
  const f = await getCampusFleet(who);
  if (f.all) return null;
  if (a.action === "ADD") {
    if (!f.routeOk(a.routeId)) return OUTSIDE;
    if (a.busId != null && !f.busOk(a.busId)) return OUTSIDE;
    return null;
  }
  const { data: trip } = await db.from("trips").select("route_id, bus_id").eq("id", a.tripId).maybeSingle();
  if (!trip) return null; // the RPC reports "Run not found."
  if (!f.routeOk(trip.route_id) && !f.busOk(trip.bus_id)) return OUTSIDE;
  if (a.action === "UPDATE" && a.busId != null && !f.busOk(a.busId)) return OUTSIDE;
  return null;
}
