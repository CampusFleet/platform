import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { incidentOutsideScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { notifyUsers } from "@/lib/notifications/notify";
import { writeAudit, actorFromSession } from "@/lib/audit/log";

export const dynamic = "force-dynamic";

/**
 * POST /api/transport-manager/incidents/:id/alert-driver → tells the driver of the incident's bus today (in-app
 * notification + push) to check tickets at the next stop. Managers, incidents on their campuses only.
 * Returns { sent: 0 } when no driver is on that bus today, so the screen never claims a message went out.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (!isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const id = params.id;
  if (!isSafeId(id)) return NextResponse.json({ success: false, error: "Incident not found." }, { status: 404 });
  const outOfScope = await incidentOutsideScope(session, id);
  if (outOfScope) return outOfScope;

  const db = supabaseAdmin as any;
  const { data: inc } = await db.from("bus_security_incidents").select("id, bus_id, stop_name").eq("id", id).maybeSingle();
  if (!inc?.bus_id) return NextResponse.json({ success: false, error: "Incident not found." }, { status: 404 });

  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const [{ data: bus }, { data: trips }] = await Promise.all([
    db.from("buses").select("bus_number").eq("id", inc.bus_id).maybeSingle(),
    db.from("trips").select("driver_id, status").eq("bus_id", inc.bus_id).eq("trip_date", today).not("driver_id", "is", null),
  ]);
  // Prefer the run in progress; else any run of this bus today.
  const list = ((trips || []) as { driver_id: string; status: string }[]).sort((a, b) => Number(b.status === "IN_PROGRESS") - Number(a.status === "IN_PROGRESS"));
  const driverStaffId = list[0]?.driver_id;
  const { data: staff } = driverStaffId ? await db.from("staff").select("user_id").eq("id", driverStaffId).maybeSingle() : { data: null };
  if (!staff?.user_id) {
    return NextResponse.json({ success: true, sent: 0, message: `No driver is assigned to Bus ${bus?.bus_number || inc.bus_id} today.` });
  }
  const busLabel = `Bus ${bus?.bus_number || inc.bus_id}`;
  const { inserted } = await notifyUsers([staff.user_id], {
    title: "Check tickets at the next stop",
    message: `The transport manager asks you to stop and check every rider's ticket${inc.stop_name ? ` at ${inc.stop_name}` : " at the next stop"} (${busLabel}).`,
    type: "SECURITY_ALERT",
    url: "/driver",
    push: { requireInteraction: true, tag: `security-${id}` },
  });
  await writeAudit(actorFromSession(session), { action: "SECURITY_DRIVER_ALERTED", entity: "SecurityIncident", entityId: id, newValue: { busId: inc.bus_id, delivered: inserted } }).catch(() => {});
  return NextResponse.json({ success: true, sent: inserted, message: inserted ? `Alert sent to the driver of ${busLabel}.` : "Could not save the alert. Try again." });
}
