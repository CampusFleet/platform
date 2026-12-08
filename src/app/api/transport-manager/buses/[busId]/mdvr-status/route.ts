import { NextRequest, NextResponse } from "next/server";
import { actorFromSession } from "@/lib/audit/log";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import {
  getBusMonitorDetail,
  MdvrConfigInputSchema,
  saveMdvrConfig,
} from "@/lib/manager/bus-monitor";

export const dynamic = "force-dynamic";

function parseBusId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export async function GET(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isManageRole(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { busId: rawBusId } = await context.params;
  const busId = parseBusId(rawBusId);
  if (!busId) return NextResponse.json({ error: "Invalid busId" }, { status: 400 });

  const detail = await getBusMonitorDetail(busId);
  if (!detail) return NextResponse.json({ error: "Bus not found" }, { status: 404 });

  return NextResponse.json({ success: true, detail }, { headers: { "cache-control": "no-store" } });
}

export async function PUT(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isManageRole(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { busId: rawBusId } = await context.params;
  const busId = parseBusId(rawBusId);
  if (!busId) return NextResponse.json({ error: "Invalid busId" }, { status: 400 });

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

