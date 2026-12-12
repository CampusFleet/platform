import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { isCmsv6Configured, isCmsv6Error } from "@/lib/mdvr/cmsv6";
import { dayRecordings } from "@/lib/mdvr/recordings";
import { resolveRecorderChannel } from "@/lib/mdvr/recorder-channel";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { busOutsideScope } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const Query = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  channel: z.string().regex(/^CH\d{1,2}$/i).optional(),
});

/**
 * GET /api/transport-manager/buses/:busId/recordings?date=YYYY-MM-DD&channel=CHn
 * Managers only. Lists the video the recorder holds for that day (times only; no video is sent).
 * The recorder must be online. File paths stay on the server. Audit `MDVR_RECORDINGS_LIST`.
 */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isCmsv6Configured()) return NextResponse.json({ success: false, error: "Lagaam is not configured (CMSV6_* env vars)." }, { status: 503 });
  const q = Query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!q.success) return NextResponse.json({ success: false, error: "Send date=YYYY-MM-DD." }, { status: 400 });
  const busId = Number(params.busId);
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const rc = await resolveRecorderChannel(busId, q.data.channel ?? "CH1");
  if (!rc.ok) return NextResponse.json({ success: false, error: rc.error }, { status: rc.status });
  try {
    // Search always asks the bus again; play reuses this list for 10 min.
    const all = await dayRecordings(rc.deviceId, q.data.date, { fresh: true });
    const files = q.data.channel ? all.filter((f) => f.channelIndex === rc.index) : all;
    await writeAudit(actorFromSession(session), { action: "MDVR_RECORDINGS_LIST", entity: "Bus", entityId: String(busId), newValue: { date: q.data.date, channel: q.data.channel ?? "ALL" } });
    return NextResponse.json(
      {
        success: true,
        date: q.data.date,
        recordings: files.map((f) => ({ channel: `CH${f.channelIndex + 1}`, startS: f.startS, endS: f.endS, sizeMb: Math.round(f.sizeBytes / 104857.6) / 10, alarm: f.alarm, playable: Boolean(f.playbackUrl) })),
      },
      { headers: { "cache-control": "no-store, private" } }
    );
  } catch (e) {
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
}
