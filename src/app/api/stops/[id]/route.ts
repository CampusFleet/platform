import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusScope } from "@/lib/security/campus-scope";
import {
  deleteScopedStop,
  isStopServiceError,
  stopUpdateSchema,
  updateScopedStop,
} from "@/lib/admin/stops";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> | { id: string } }
) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const parsed = stopUpdateSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Invalid stop update." },
      { status: 400 }
    );
  }

  try {
    const resolved = await Promise.resolve(params);
    const scope = await getCampusScope(session);
    const stop = await updateScopedStop(resolved.id, parsed.data, scope, {
      userId: session.userId,
      role: session.role,
      name: session.fullName ?? null,
      email: session.email ?? null,
    });
    return NextResponse.json({ success: true, stop });
  } catch (err) {
    if (isStopServiceError(err)) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: "Failed to update stop." }, { status: 500 });
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> | { id: string } }
) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  try {
    const resolved = await Promise.resolve(params);
    const scope = await getCampusScope(session);
    await deleteScopedStop(resolved.id, scope, {
      userId: session.userId,
      role: session.role,
      name: session.fullName ?? null,
      email: session.email ?? null,
    });
    return NextResponse.json({ success: true, message: "Stop deleted." });
  } catch (err) {
    if (isStopServiceError(err)) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, error: "Failed to delete stop." }, { status: 500 });
  }
}
