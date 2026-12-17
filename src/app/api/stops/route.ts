import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusScope } from "@/lib/security/campus-scope";
import {
  createScopedStop,
  isStopServiceError,
  listScopedStops,
  stopCreateSchema,
} from "@/lib/admin/stops";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  }
  try {
    const scope = await getCampusScope(session);
    const stops = await listScopedStops(scope);
    return NextResponse.json(
      { success: true, stops },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    if (isStopServiceError(err)) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: "Failed to load stops." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const parsed = stopCreateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Invalid stop details." },
      { status: 400 }
    );
  }

  try {
    const scope = await getCampusScope(session);
    const stop = await createScopedStop(parsed.data, scope, {
      userId: session.userId,
      role: session.role,
      name: session.fullName ?? null,
      email: session.email ?? null,
    });
    return NextResponse.json({ success: true, stop }, { status: 201 });
  } catch (err) {
    if (isStopServiceError(err)) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: "Failed to create stop." }, { status: 500 });
  }
}
