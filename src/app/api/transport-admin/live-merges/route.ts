import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { listLiveMerges, undoLiveMerge } from "@/lib/fleet/live-merge-server";
export const dynamic = "force-dynamic";
/**
 * GET  /api/transport-admin/live-merges?date= → today's automatic incoming merges (fleet plan Task 9).
 * POST { id, action: "UNDO" } → stop a merge during its 2 minutes. Transport admin and manager, own campuses
 * (getCampusScope in src/lib/fleet/live-merge-server.ts).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const d = req.nextUrl.searchParams.get("date");
  const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined;
  return NextResponse.json({ success: true, merges: await listLiveMerges(session, date) }, { headers: { "cache-control": "no-store" } });
}
const Undo = z.object({ id: z.string().uuid(), action: z.literal("UNDO") });
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = Undo.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await undoLiveMerge(session, p.data.id);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true });
}
