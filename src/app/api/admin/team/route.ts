import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isAdminRole } from "@/lib/security/roles";
import { getTeam, saveTeamCampuses, teamCampusInput } from "@/lib/admin/team";

export const dynamic = "force-dynamic";

/** GET → TeamData (lib/admin/team.ts). POST { userId, campusIds } → sets that person's campuses (owner, admin). */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isAdminRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: true, ...(await getTeam(session)) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isAdminRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = teamCampusInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await saveTeamCampuses(session, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, campusIds: r.campusIds, team: await getTeam(session) });
}
