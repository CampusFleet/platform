import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { ClipRequestInputSchema, requestVideoClip } from "@/lib/manager/bus-monitor";
import { busOutsideScope } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, context: { params: Promise<{ busId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isManageRole(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const { busId: rawBusId } = await context.params;
  const busId = Number(rawBusId);
  if (!Number.isInteger(busId) || busId <= 0) {
    return NextResponse.json({ error: "Invalid busId" }, { status: 400 });
  }
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ClipRequestInputSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid clip request", issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const result = await requestVideoClip(busId, parsed.data, session.userId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  return NextResponse.json({ success: true, clip: result.clip }, { status: 201 });
}

