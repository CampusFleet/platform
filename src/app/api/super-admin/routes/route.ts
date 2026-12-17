import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import { AdminError } from "@/lib/admin/fleet";
import {
  deleteSuperAdminInterCampusRoute,
  loadSuperAdminInterCampusRoutesData,
  saveSuperAdminInterCampusRoute,
  superAdminRouteInput,
} from "@/lib/super-admin/routes";

export const dynamic = "force-dynamic";

function superAdminActor(s: { userId: string; role: string; fullName?: string | null; email?: string | null }) {
  return { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null };
}

/** Super Admin inter-campus routes: GET list · PUT create-or-update INTER_CAMPUS route · DELETE ?id=. */
export async function GET(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || s.role !== "super_admin") {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  try {
    const data = await loadSuperAdminInterCampusRoutesData();
    return NextResponse.json(
      { success: true, ...data },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e?.message || "Could not load routes." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || s.role !== "super_admin") {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const p = superAdminRouteInput.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid route." }, { status: 400 });
  }
  try {
    const result = await saveSuperAdminInterCampusRoute(p.data, superAdminActor(s));
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    return e instanceof AdminError
      ? NextResponse.json({ success: false, error: e.message }, { status: e.status })
      : NextResponse.json({ success: false, error: "Could not save inter-campus route." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || s.role !== "super_admin") {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }
  const id = req.nextUrl.searchParams.get("id");
  if (!isSafeId(id)) {
    return NextResponse.json({ success: false, error: "Invalid route." }, { status: 400 });
  }
  try {
    const result = await deleteSuperAdminInterCampusRoute(id, superAdminActor(s));
    return NextResponse.json({ success: true, ...result });
  } catch (e) {
    return e instanceof AdminError
      ? NextResponse.json({ success: false, error: e.message }, { status: e.status })
      : NextResponse.json({ success: false, error: "Could not delete inter-campus route." }, { status: 500 });
  }
}
