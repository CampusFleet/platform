import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { resolveRecorderChannel } from "@/lib/mdvr/recorder-channel";
import { isCmsv6Configured, isCmsv6Error, isRecorderOnline, LIVE_PLAYER_CLOSE_S, liveHlsUrl, livePlayerUrl, probeHls } from "@/lib/mdvr/cmsv6";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-manager/buses/:busId/live-url?channel=CH1[&close=120] (CH<n>, checked against the recorder's Lagaam channels;
 * close = seconds before the Lagaam player stops, 30–600, default 600)
 * Managers only. Checks the recorder is online, then returns two ways to watch that channel:
 * - playerUrl: Lagaam's H5 player page (same player as the Lagaam portal), shown in an iframe;
 * - hlsUrl: the HTTPS HLS stream (port 16604) for the built-in player.
 * Both carry the Lagaam session, so the reply is never cached and every request is audit-logged.
 * `&probe=1` (after the built-in player failed): only checks the HLS playlist from the server and returns
 * `{ probe }` with no links, so the page can say why (logged as [hls-probe]).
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
    if (!(await isRecorderOnline(rc.deviceId))) {
      return NextResponse.json(
        { success: false, offline: true, error: "The recorder is offline: the bus is switched off or has no 4G signal." },
        { status: 409, headers: { "cache-control": "no-store, private" } }
      );
    }
    if (req.nextUrl.searchParams.get("probe") === "1") {
      const probe = await probeHls(await liveHlsUrl(rc.deviceId, rc.index, 1));
      console.warn("[hls-probe]", JSON.stringify({ busId, channel: ch, ...probe }));
      return NextResponse.json({ success: true, probe }, { headers: { "cache-control": "no-store, private" } });
    }
    const closeS = Number(req.nextUrl.searchParams.get("close")) || LIVE_PLAYER_CLOSE_S;
    const [playerUrl, hlsUrl] = await Promise.all([livePlayerUrl(rc.deviceId, rc.index, 1, closeS), liveHlsUrl(rc.deviceId, rc.index, 1)]);
    await writeAudit(actorFromSession(session), { action: "MDVR_LIVE_VIEW", entity: "Bus", entityId: String(busId), newValue: { channel: ch, name: rc.name } });
    return NextResponse.json({ success: true, playerUrl, hlsUrl, channel: ch }, { headers: { "cache-control": "no-store, private" } });
  } catch (e) {
    if (!isCmsv6Error(e)) console.error("[live-url]", e);
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
}
