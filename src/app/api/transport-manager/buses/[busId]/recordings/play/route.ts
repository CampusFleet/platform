import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { isCmsv6Configured, isCmsv6Error, recordingPlaybackUrl } from "@/lib/mdvr/cmsv6";
import { resolveRecorderChannel } from "@/lib/mdvr/recorder-channel";
import { dayRecordings } from "@/lib/mdvr/recordings";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { busOutsideScope } from "@/lib/security/campus-scope";
export const dynamic = "force-dynamic";
export const maxDuration = 45;
const Query = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  channel: z.string().regex(/^CH\d{1,2}$/i),
  /** The recording's start (seconds of the day), as listed by GET recordings. */
  startS: z.coerce.number().int().min(0).max(86_399),
  /** Where to start inside the recording, in seconds. */
  offsetS: z.coerce.number().int().min(0).max(86_399).default(0),
});
/**
 * GET /api/transport-manager/buses/:busId/recordings/play?date=YYYY-MM-DD&channel=CHn&startS=…&offsetS=…
 * Managers only. Link to play one recording from the bus recorder's disk (Lagaam HTTPS FLV: H.265 + sound),
 * starting `offsetS` into it. The link carries the Lagaam session: never cached, audit `MDVR_PLAYBACK`.
 */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isCmsv6Configured()) return NextResponse.json({ success: false, error: "Lagaam is not configured (CMSV6_* env vars)." }, { status: 503 });
  const q = Query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!q.success) return NextResponse.json({ success: false, error: "Send date, channel and startS." }, { status: 400 });
  const busId = Number(params.busId);
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const rc = await resolveRecorderChannel(busId, q.data.channel);
  if (!rc.ok) return NextResponse.json({ success: false, error: rc.error }, { status: rc.status });
  try {
    const rec = (await dayRecordings(rc.deviceId, q.data.date)).find((f) => f.channelIndex === rc.index && f.startS === q.data.startS);
    if (!rec?.playbackUrl) return NextResponse.json({ success: false, error: "That recording is no longer on the recorder. Search again." }, { status: 404 });
    const offsetS = Math.min(q.data.offsetS, Math.max(0, rec.endS - rec.startS - 5));
    const url = await recordingPlaybackUrl(rec.playbackUrl, offsetS);
    await writeAudit(actorFromSession(session), {
      action: "MDVR_PLAYBACK",
      entity: "Bus",
      entityId: String(busId),
      newValue: { date: q.data.date, channel: `CH${rc.index + 1}`, startS: rec.startS, offsetS },
    });
    return NextResponse.json(
      { success: true, url, startS: rec.startS, endS: rec.endS, offsetS },
      { headers: { "cache-control": "no-store, private" } }
    );
  } catch (e) {
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
}
