import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { resolveRecorderChannel } from "@/lib/mdvr/recorder-channel";
import { captureSnapshot, isCmsv6Configured, isCmsv6Error } from "@/lib/mdvr/cmsv6";
import { writeAudit, actorFromSession } from "@/lib/audit/log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/transport-manager/buses/:busId/snapshot?channel=CH1 (CH<n>, checked against the recorder's Lagaam channels)
 * Managers only. Asks the bus recorder for a 1024×768 picture (Lagaam capturePicture) and returns the JPEG.
 * Nothing is stored; every request is audit-logged (MDVR_SNAPSHOT).
 */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isCmsv6Configured()) return NextResponse.json({ success: false, error: "Lagaam is not configured (CMSV6_* env vars)." }, { status: 503 });
  const busId = Number(params.busId);
  const rc = await resolveRecorderChannel(busId, req.nextUrl.searchParams.get("channel"));
  if (!rc.ok) return NextResponse.json({ success: false, error: rc.error }, { status: rc.status });
  const ch = `CH${rc.index + 1}`;
  try {
    const jpeg = await captureSnapshot(rc.deviceId, rc.index, 4, 40_000);
    await writeAudit(actorFromSession(session), { action: "MDVR_SNAPSHOT", entity: "Bus", entityId: String(busId), newValue: { channel: ch, name: rc.name } });
    return new NextResponse(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "no-store, private" } });
  } catch (e) {
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
}
