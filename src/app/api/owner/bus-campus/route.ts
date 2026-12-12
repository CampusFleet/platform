import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { busCampusInput, getTeam, moveBusToCampus } from "@/lib/admin/team";
import { cacheDel } from "@/lib/redis";
import { STAFF_RAW_KEY } from "@/lib/transport-admin-data";

export const dynamic = "force-dynamic";

/** POST { busId, campusId } (owner): move a bus to another campus. Refused while it has runs today or later. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "owner") return NextResponse.json({ success: false, error: "Only the owner can move buses between campuses." }, { status: 403 });
  const parsed = busCampusInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await moveBusToCampus(session.userId, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  await cacheDel(STAFF_RAW_KEY).catch(() => {});
  return NextResponse.json({ success: true, team: await getTeam(session) });
}
