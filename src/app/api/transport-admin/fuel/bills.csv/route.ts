import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelBillsCsvExport } from "@/lib/fuel/bills-server";
import { FuelBillsCsvQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/** GET /api/transport-admin/fuel/bills.csv?from=&to=&campusId= → CSV of the bills (default: this month). Transport admin, super admin. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelBillsCsvQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid dates." }, { status: 400 });
  const r = await fuelBillsCsvExport(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return new NextResponse(r.data.csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="fuel-bills-${r.data.from}-to-${r.data.to}.csv"`,
      "cache-control": "no-store",
    },
  });
}
