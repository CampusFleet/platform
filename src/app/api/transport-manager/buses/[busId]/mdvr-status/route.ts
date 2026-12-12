import { NextRequest, NextResponse } from "next/server";
import { actorFromSession } from "@/lib/audit/log";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import {
  getBusMonitorDetail,
  MdvrConfigInputSchema,
  saveMdvrConfig,
} from "@/lib/manager/bus-monitor";
import { isCmsv6Configured, isCmsv6Error } from "@/lib/mdvr/cmsv6";
import { checkRecorderNow } from "@/lib/mdvr/sync";
import { scopedBusDetail } from "@/lib/security/campus-views";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";

export const dynamic = "force-dynamic";

function parseBusId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canReadEngineering(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { busId: rawBusId } = await context.params;
  const busId = parseBusId(rawBusId);
  if (!busId) return NextResponse.json({ error: "Invalid busId" }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;

  const detail = await scopedBusDetail(session, busId);
  if (!detail) return NextResponse.json({ error: "Bus not found" }, { status: 404 });

  return NextResponse.json({ success: true, detail }, { headers: { "cache-control": "no-store" } });
}

export async function PUT(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const denied = await engineeringWriteDenied(session, ["admin", "transport_admin", "transport_manager"]);
  if (denied) return NextResponse.json({ error: denied }, { status: 403 });

  const { busId: rawBusId } = await context.params;
  const busId = parseBusId(rawBusId);
  if (!busId) return NextResponse.json({ error: "Invalid busId" }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = MdvrConfigInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid MDVR config", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const result = await saveMdvrConfig(busId, parsed.data, actorFromSession(session));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  return NextResponse.json({ success: true, mdvr: result.mdvr });
}

/**
 * POST: "Check now". Asks Lagaam for the recorder's online status and camera health right away
 * (normally every 5 min by the poller), then returns the refreshed detail.
 */
export async function POST(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!canReadEngineering(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { busId: rawBusId } = await context.params;
  const busId = parseBusId(rawBusId);
  if (!busId) return NextResponse.json({ error: "Invalid busId" }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  if (!isCmsv6Configured()) return NextResponse.json({ error: "Lagaam is not configured (CMSV6_* env vars)." }, { status: 503 });
  try {
    const check = await checkRecorderNow(busId);
    const detail = await scopedBusDetail(session, busId);
    return NextResponse.json({ success: true, ...check, detail }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (!isCmsv6Error(e)) console.error("[mdvr-status check]", e);
    return NextResponse.json({ error: (e as Error).message || "Could not reach Lagaam." }, { status: 502 });
  }
}
