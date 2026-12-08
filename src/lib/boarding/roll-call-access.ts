import type { SessionPayload } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { crewsBusToday } from "@/lib/gate/ingest";
import { isManageRole } from "@/lib/security/actor";
import type { RollCallActor } from "./roll-call";

/**
 * Who may run a trip's roll call (and the old departure alarm): managers any trip;
 * a conductor or driver only a trip whose bus they crew today (crewsBusToday). Everyone else: no.
 */
export type TripAccess = { ok: true; busId: number | null } | { ok: false; status: number; error: string };

export async function tripBusId(tripId: string): Promise<{ found: boolean; busId: number | null }> {
  const { data } = await supabaseAdmin.from("trips").select("id, bus_id").eq("id", tripId).maybeSingle();
  return { found: Boolean(data), busId: data?.bus_id != null ? Number(data.bus_id) : null };
}

export async function crewBusAccess(session: SessionPayload, busId: number | null | undefined): Promise<TripAccess> {
  if (isManageRole(session.role)) return { ok: true, busId: busId ?? null };
  if (session.role !== "conductor" && session.role !== "driver") return { ok: false, status: 403, error: "Forbidden." };
  if (busId == null || !Number.isFinite(Number(busId)) || !(await crewsBusToday(session.userId, Number(busId)))) {
    return { ok: false, status: 403, error: "You can only do this for the bus you work on today." };
  }
  return { ok: true, busId: Number(busId) };
}

export async function rollCallTripAccess(session: SessionPayload, tripId: string): Promise<TripAccess> {
  if (!isManageRole(session.role) && session.role !== "conductor" && session.role !== "driver") {
    return { ok: false, status: 403, error: "Forbidden." };
  }
  const trip = await tripBusId(tripId);
  if (!trip.found) return { ok: false, status: 404, error: "Trip not found." };
  return crewBusAccess(session, trip.busId);
}

export const actorFromSession = (session: SessionPayload): RollCallActor => ({
  userId: session.userId,
  role: session.role,
  name: session.fullName || session.email || "Crew",
});
