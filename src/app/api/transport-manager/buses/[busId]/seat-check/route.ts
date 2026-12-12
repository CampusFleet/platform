import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { latestSeatCheck } from "@/lib/mdvr/seat-check";
import { busOutsideScope } from "@/lib/security/campus-scope";
export const dynamic = "force-dynamic";
/** GET: the bus's latest camera seat check (seats taken, taken without attendance, hidden, too far). Managers. */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  if (!Number.isInteger(busId) || busId <= 0) return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  return NextResponse.json({ success: true, check: await latestSeatCheck(busId) }, { headers: { "cache-control": "no-store" } });
}
