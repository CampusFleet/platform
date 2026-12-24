import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelSummary } from "@/lib/fuel/server";
import { FuelSummaryQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/fuel/summary?month=YYYY-MM&campusId= → month cost, forecast, avg km/L, anomalies,
 * per-bus rows (sensor, level, trend) and the cost split per route and zone. Transport admin and super admin
 * (campus-scope via src/lib/fuel/server.ts).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelSummaryQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid month." }, { status: 400 });
  const r = await fuelSummary(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
