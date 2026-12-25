import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelExpenses } from "@/lib/fuel/bills-server";
import { FuelExpensesQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/fuel/expenses?month=YYYY-MM&campusId= → month spend from bills (rupees), litres, km
 * (odometer deltas), ₹/km, budget, forecast, byBus, flagged spend, top flags; buses without bills show the nightly
 * estimate apart (estimatedSpend, costSource ESTIMATE). Transport admin and super admin.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelExpensesQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid month." }, { status: 400 });
  const r = await fuelExpenses(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
