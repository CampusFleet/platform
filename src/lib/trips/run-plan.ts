import { db as typedDb } from "@/lib/supabaseClient";

/**
 * Daily run plans (dynamic_route_plans, migration 20261226), server-only. A run's plan is frozen when its final
 * boarding chart locks: riders per stop and the stops the bus can skip (nobody gets on or off; the first and last
 * stop are never skipped). Before the lock, or before the migration, there is no plan and every stop is served.
 * Plans are keyed by the run (trip id): crew screens get the run; riders get only per-stop flags, never the id.
 */
const db = typedDb as any;

export interface RunPlan {
  status: "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELLED";
  /** Riders per stop id. */
  riders: Map<string, number>;
  skipped: Set<string>;
  totalRiders: number;
  /** A combined outgoing run (fleet plan Task 10): the stops it serves, in order, replace the route's stops. */
  consolidated: boolean;
  sequence: string[];
}

/** Pure: plan row → RunPlan (tested). */
export function toRunPlan(row: { status?: string | null; stop_sequence?: string[] | null; demand_per_stop?: number[] | null; skipped_stop_ids?: string[] | null; total_demand?: number | null; is_consolidated?: boolean | null }): RunPlan {
  const seq = row.stop_sequence || [];
  const demand = row.demand_per_stop || [];
  const riders = new Map<string, number>();
  seq.forEach((id, i) => riders.set(id, Number(demand[i]) || 0));
  return {
    status: (row.status as RunPlan["status"]) || "PLANNED",
    riders,
    skipped: new Set(row.skipped_stop_ids || []),
    totalRiders: Number(row.total_demand) || 0,
    consolidated: Boolean(row.is_consolidated),
    sequence: seq,
  };
}

/** Plans of these runs (runs without a plan are missing from the map). */
export async function getRunPlans(tripIds: string[]): Promise<Map<string, RunPlan>> {
  const out = new Map<string, RunPlan>();
  const ids = Array.from(new Set(tripIds.filter(Boolean)));
  if (ids.length === 0) return out;
  const { data, error } = await db
    .from("dynamic_route_plans")
    .select("trip_id, status, stop_sequence, demand_per_stop, skipped_stop_ids, total_demand, is_consolidated")
    .in("trip_id", ids);
  if (error) return out; // migration 20261226 not applied: no plans, every stop served
  for (const r of (data || []) as any[]) if (r.trip_id) out.set(String(r.trip_id), toRunPlan(r));
  return out;
}
