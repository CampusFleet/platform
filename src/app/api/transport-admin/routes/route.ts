import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { routeInput, saveRoute, deleteRoute, AdminError } from "@/lib/admin/fleet";
import { db } from "@/lib/supabaseClient";
import { getCampusFleet, getCampusScope } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

/** Transport admin routes (COMMUTER only; INTER_CAMPUS is managed exclusively by super_admin). */
export async function PUT(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || !isManageRole(s.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = routeInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid route." }, { status: 400 });
  if (p.data.routeKind === "INTER_CAMPUS") {
    return NextResponse.json({ success: false, error: "Only a super admin can manage inter-campus routes." }, { status: 403 });
  }
  // Existing route: must be on the caller's campuses and not an INTER_CAMPUS route. New route (id omitted): server generates rt_<uuidv7>.
  const scope = await getCampusScope(s);
  const existing = p.data.id
    ? (await db.from("routes").select("id, campus_id, route_kind").eq("id", p.data.id).maybeSingle()).data
    : null;
  if (existing && (existing as { route_kind?: string | null }).route_kind === "INTER_CAMPUS") {
    return NextResponse.json({ success: false, error: "Only a super admin can edit inter-campus routes." }, { status: 403 });
  }
  // An edit without a campus keeps the route's campus (saveRoute writes campus_id).
  if (existing && p.data.campusId === undefined) p.data.campusId = existing.campus_id;
  if (!scope.all) {
    if (existing && p.data.id && !(await getCampusFleet(s)).routeOk(p.data.id)) return NextResponse.json({ success: false, error: "Route not found." }, { status: 404 });
    if (p.data.campusId && !scope.campusIds.includes(p.data.campusId)) return NextResponse.json({ success: false, error: "That campus is not yours." }, { status: 403 });
    if (!existing && !p.data.campusId) p.data.campusId = scope.campusIds[0] ?? null;
    if (p.data.newStops?.some((ns) => ns.campusId && !scope.campusIds.includes(ns.campusId))) {
      return NextResponse.json({ success: false, error: "New stops must belong to your campus." }, { status: 403 });
    }
    if (p.data.stopUpdates?.some((su) => su.campusId && !scope.campusIds.includes(su.campusId))) {
      return NextResponse.json({ success: false, error: "Stop updates must belong to your campus." }, { status: 403 });
    }
  }
  const normalizedData = {
    ...p.data,
    routeKind: "COMMUTER" as const,
    originCampusId: null,
    destinationCampusId: null,
  };
  try {
    return NextResponse.json({ success: true, ...(await saveRoute(normalizedData, { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null })) });
  } catch (e) {
    return e instanceof AdminError ? NextResponse.json({ success: false, error: e.message }, { status: e.status }) : NextResponse.json({ success: false, error: "Could not save." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || !isManageRole(s.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const id = req.nextUrl.searchParams.get("id");
  if (!isSafeId(id)) return NextResponse.json({ success: false, error: "Invalid route." }, { status: 400 });
  if (!(await getCampusFleet(s)).routeOk(id)) return NextResponse.json({ success: false, error: "Route not found." }, { status: 404 });
  const { data: existing } = await db.from("routes").select("id, route_kind").eq("id", id).maybeSingle();
  if ((existing as { route_kind?: string | null } | null)?.route_kind === "INTER_CAMPUS") {
    return NextResponse.json({ success: false, error: "Only a super admin can delete inter-campus routes." }, { status: 403 });
  }
  try {
    return NextResponse.json({ success: true, ...(await deleteRoute(id, { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null })) });
  } catch (e) {
    return e instanceof AdminError ? NextResponse.json({ success: false, error: e.message }, { status: e.status }) : NextResponse.json({ success: false, error: "Could not delete." }, { status: 500 });
  }
}
