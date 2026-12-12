import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { busInput, createBus, updateBus, deleteBus, AdminError } from "@/lib/admin/fleet";
import { busOutsideScope, getCampusFleet, getCampusScope } from "@/lib/security/campus-scope";

export const dynamic = "force-dynamic";

/** Transport admin buses. POST create · PATCH ?id= update · DELETE ?id= (retires a bus that has past trips). */
async function guard(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  return s && isManageRole(s.role) ? s : null;
}
const fail = (e: unknown) =>
  e instanceof AdminError ? NextResponse.json({ success: false, error: e.message }, { status: e.status }) : NextResponse.json({ success: false, error: "Something went wrong." }, { status: 500 });
const idOf = (req: NextRequest) => Number(req.nextUrl.searchParams.get("id"));

export async function POST(req: NextRequest) {
  const s = await guard(req);
  if (!s) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = busInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid bus." }, { status: 400 });
  // A new bus belongs to one of the caller's campuses (the first one unless they pick another of theirs).
  const scope = await getCampusScope(s);
  if (!scope.all) {
    if (p.data.campusId && !scope.campusIds.includes(p.data.campusId)) return NextResponse.json({ success: false, error: "That campus is not yours." }, { status: 403 });
    if (!scope.campusIds.length) return NextResponse.json({ success: false, error: "You have no campus yet. Ask your administrator." }, { status: 403 });
    p.data.campusId = p.data.campusId || scope.campusIds[0];
  }
  try {
    return NextResponse.json({ success: true, ...(await createBus(p.data, { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null })) });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: NextRequest) {
  const raw = await getSessionFromRequest(req);
  // Transport engineers may set the bus's GPS device only (ESP32 terminals screen).
  const engineerOnly = Boolean(raw && !isManageRole(raw.role) && raw.role === "transport_engineer");
  const s = engineerOnly ? raw : await guard(req);
  if (!s) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const id = idOf(req);
  if (!Number.isInteger(id)) return NextResponse.json({ success: false, error: "Invalid bus." }, { status: 400 });
  const p = busInput.partial().safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid bus." }, { status: 400 });
  delete p.data.campusId; // a bus stays on the campus it was added to (each campus's transport admin adds its own buses)
  if (engineerOnly) {
    const keys = Object.keys(p.data).filter((k) => (p.data as Record<string, unknown>)[k] !== undefined);
    if (keys.some((k) => k !== "gpsDeviceId")) return NextResponse.json({ success: false, error: "Transport engineers can only change the bus's device." }, { status: 403 });
  }
  const outOfScope = await busOutsideScope(s, id);
  if (outOfScope) return outOfScope;
  if (p.data.currentRouteId && !(await getCampusFleet(s)).routeOk(p.data.currentRouteId)) {
    return NextResponse.json({ success: false, error: "That route is on a campus you do not work on." }, { status: 403 });
  }
  try {
    await updateBus(id, p.data, { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null });
    return NextResponse.json({ success: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: NextRequest) {
  const s = await guard(req);
  if (!s) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const id = idOf(req);
  if (!Number.isInteger(id)) return NextResponse.json({ success: false, error: "Invalid bus." }, { status: 400 });
  const outOfScope = await busOutsideScope(s, id);
  if (outOfScope) return outOfScope;
  try {
    return NextResponse.json({ success: true, ...(await deleteBus(id, { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null })) });
  } catch (e) {
    return fail(e);
  }
}
