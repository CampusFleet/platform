import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { decideOverflow, getDayFleet } from "@/lib/fleet/day-store";
export const dynamic = "force-dynamic";
/**
 * GET  /api/transport-admin/fleet-day?date=YYYY-MM-DD → readiness per shift + over-capacity fixes (fleet plan Task 5).
 * POST { id, decision: "APPROVE" | "DISMISS" } → decide a fix. Transport admin and manager, own campuses
 * (getCampusScope in src/lib/fleet/day-store.ts).
 */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const date = Day.safeParse(req.nextUrl.searchParams.get("date"));
  if (!date.success) return NextResponse.json({ success: false, error: "Use a date like 2026-12-15." }, { status: 400 });
  const d = await getDayFleet(session, date.data);
  if (!d) return NextResponse.json({ success: false, error: "Could not load the fleet day." }, { status: 500 });
  return NextResponse.json({ success: true, ...d }, { headers: { "cache-control": "no-store" } });
}
const Decide = z.object({ id: z.string().uuid(), decision: z.enum(["APPROVE", "DISMISS"]) });
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = Decide.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await decideOverflow(session, p.data.id, p.data.decision);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true });
}
