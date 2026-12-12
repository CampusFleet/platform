import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getFleetLive } from "@/lib/manager/fleet-live";
import { scopedFleetLive } from "@/lib/security/campus-views";

export const dynamic = "force-dynamic";

/** GET /api/transport-manager/fleet-live → { runs: FleetRun[] } for today (lib/manager/fleet-live.ts). */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: true, runs: await scopedFleetLive(session) }, { headers: { "cache-control": "no-store" } });
}
