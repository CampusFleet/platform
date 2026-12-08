import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { resolveRecorderChannel } from "@/lib/mdvr/sync";
import { isCmsv6Configured, isCmsv6Error, liveHlsUrl } from "@/lib/mdvr/cmsv6";
import { writeAudit, actorFromSession } from "@/lib/audit/log";

export const dynamic = "force-dynamic";

/**
 * GET /api/transport-manager/buses/:busId/live-url?channel=CH1 (CH<n>, checked against the recorder's Lagaam channels)
 * Managers only. Returns the HTTPS HLS link of that recorder channel (Lagaam port 16604). The link
 * carries the Lagaam session, so it is never cached and every request is audit-logged.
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
    const url = await liveHlsUrl(rc.deviceId, rc.index, 1);
    await writeAudit(actorFromSession(session), { action: "MDVR_LIVE_VIEW", entity: "Bus", entityId: String(busId), newValue: { channel: ch, name: rc.name } });
    return NextResponse.json({ success: true, url, channel: ch }, { headers: { "cache-control": "no-store, private" } });
  } catch (e) {
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
}
