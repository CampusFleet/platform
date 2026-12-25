import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelBillContext } from "@/lib/fuel/bills-server";
import { FuelBillContextQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/fuel/bill-context?busId= → { bus, odometerKm, listPricePerL, pumps } for the bill capture form
 * (docs/FUEL_BILLS.md). Driver of that bus today (crewsBusToday) or transport admin of its campus.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelBillContextQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: "Choose a bus." }, { status: 400 });
  const r = await fuelBillContext(session, p.data.busId);
  if (!r.ok) return NextResponse.json({ success: false, code: r.code, message: r.error, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
