import { supabaseAdmin } from "@/lib/supabaseClient";
import { crewsBusToday } from "@/lib/gate/ingest";
import { busOutsideScope, getActorCampus } from "@/lib/security/campus-scope";
import { busName } from "@/lib/boarding/check-in-copy";
/**
 * Who may show a live check-in QR (server-only; docs/BOARDING_LAYERS.md layers 3 and 4). Not gated by any
 * boarding-method setting: these are the always-on backups.
 *   - Conductor's QR of a bus: the conductor or driver crewing it today, or a transport manager of its campus.
 *   - Campus QR: a transport manager, for their own campus.
 */
const db = supabaseAdmin as any;
type Session = { userId: string; role: string };
export type Access<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export async function crewCodeAccess(session: Session, busId: number): Promise<Access<{ busId: number; busNumber: string }>> {
  const role = String(session.role).toLowerCase();
  if (!["conductor", "driver", "transport_manager"].includes(role)) {
    return { ok: false, status: 403, message: "Only the conductor or driver of a bus, or a transport manager, can show its check-in QR." };
  }
  const { data: bus } = await db.from("buses").select("id, bus_number").eq("id", busId).maybeSingle();
  if (!bus) return { ok: false, status: 404, message: "Bus not found." };
  const busNumber = String(bus.bus_number ?? bus.id);
  if (role === "transport_manager") {
    if (await busOutsideScope(session, Number(bus.id))) return { ok: false, status: 403, message: "This bus is not on your campus, so you can't show its check-in QR." };
  } else if (!(await crewsBusToday(session.userId, Number(bus.id)))) {
    return { ok: false, status: 403, message: `You are not the conductor or driver of ${busName(busNumber)} today, so you can't show its check-in QR.` };
  }
  return { ok: true, value: { busId: Number(bus.id), busNumber } };
}

export async function campusCodeAccess(session: Session): Promise<Access<{ id: string; name: string }>> {
  if (String(session.role).toLowerCase() !== "transport_manager") {
    return { ok: false, status: 403, message: "Only a transport manager can show the campus check-in QR." };
  }
  const campus = await getActorCampus(session.userId);
  if (!campus) return { ok: false, status: 403, message: "Your account has no campus yet. Ask an admin to set your campus." };
  return { ok: true, value: campus };
}
