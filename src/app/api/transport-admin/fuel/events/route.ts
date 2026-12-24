import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { listFuelEvents } from "@/lib/fuel/server";
import { FuelEventsQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/fuel/events?busId=&from=&to=&kind=REFUEL|DROP&unreviewed=1&limit= → refuels and drops
 * of the caller's campuses, newest first, with cost (bill, else litres × price, else null = "Price not set").
 * Transport admin and super admin (campus-scope via src/lib/fuel/server.ts).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelEventsQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid filters." }, { status: 400 });
  const r = await listFuelEvents(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
