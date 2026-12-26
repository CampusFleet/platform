import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelAccess } from "@/lib/fuel/access";
import { listFuelBills } from "@/lib/fuel/bills-server";
import { FuelBillsQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-admin/fuel/bills?busId=&from=&to=&flagged=1&campusId= → { items } newest first.
 * Transport admin (own campus) and super admin (read; campus-scope via src/lib/fuel/bills-server.ts).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  // The fuel desk only; transport managers read bills through /api/transport-manager/fuel (one role, one portal).
  if (!fuelAccess(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = FuelBillsQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid filters." }, { status: 400 });
  const r = await listFuelBills(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
