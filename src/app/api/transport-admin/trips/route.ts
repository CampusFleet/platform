import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { dayRuns, listTripDays } from "@/lib/transport-admin/trip-history";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/trips                 → dates with runs, newest first, 10 per page
 *     ?before=YYYY-MM-DD                         → the next (older) page
 * GET /api/transport-admin/trips?date=YYYY-MM-DD → that date's runs (shift, route, bus, crew, rider counts)
 * Transport admin and manager, limited to their campuses (src/lib/transport-admin/trip-history.ts).
 */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const date = req.nextUrl.searchParams.get("date");
  const before = req.nextUrl.searchParams.get("before");
  if ((date && !Day.safeParse(date).success) || (before && !Day.safeParse(before).success)) {
    return NextResponse.json({ success: false, error: "Use a date like 2026-12-15." }, { status: 400 });
  }
  try {
    const body = date ? { runs: await dayRuns(session, date) } : await listTripDays(session, before);
    return NextResponse.json({ success: true, ...body }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[trips history]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the trips." }, { status: 500 });
  }
}
