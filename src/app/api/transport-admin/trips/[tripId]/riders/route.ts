import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { runRiders } from "@/lib/transport-admin/trip-history";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/trips/:tripId/riders → the run's bus (seat layout) and riders with name, ID, class,
 * stop, seat and status. Read-only, any date. Transport admin and manager, own campuses only (404 otherwise).
 */
export async function GET(req: NextRequest, { params }: { params: { tripId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isSafeId(params.tripId)) return NextResponse.json({ success: false, error: "Invalid trip." }, { status: 400 });
  try {
    const r = await runRiders(session, params.tripId);
    if (!r) return NextResponse.json({ success: false, error: "Trip not found." }, { status: 404 });
    return NextResponse.json({ success: true, ...r }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[trip riders]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the riders." }, { status: 500 });
  }
}
