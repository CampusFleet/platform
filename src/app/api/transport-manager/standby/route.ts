import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { listStandby } from "@/lib/fleet/standby-server";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-manager/standby?date=YYYY-MM-DD → { standby: [{ id, busNumber, status, decideAt, run, routeName, note }] }
 * Buses freed by a live merge that wait at their depot until a later run's chart lock (fleet_standby, migration
 * 20270202; src/lib/fleet/standby-server.ts). Manage roles, own campuses. No trip ids.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const d = req.nextUrl.searchParams.get("date");
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
  return NextResponse.json({ success: true, standby: await listStandby(session, date) }, { headers: { "cache-control": "no-store" } });
}
