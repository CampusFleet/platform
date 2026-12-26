import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { listFuelBills } from "@/lib/fuel/bills-server";
import { FuelBillsQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-manager/fuel/bills?busId=&from=&to=&flagged=1 → { canEdit: false, items } newest first.
 * Transport manager, own campus, read only (same listFuelBills as the transport admin route; docs/FUEL_BILLS.md).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  if (session.role !== "transport_manager") return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = FuelBillsQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid filters." }, { status: 400 });
  const r = await listFuelBills(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, canEdit: false, items: r.data.items }, { headers: { "cache-control": "no-store" } });
}
