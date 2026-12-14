import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { walletReport, walletReportCsv } from "@/lib/fares/wallet-report";

export const dynamic = "force-dynamic";

/**
 * GET /api/transport-admin/wallet-report?from=YYYY-MM-DD&to=YYYY-MM-DD[&format=csv] (fares plan F8).
 * Transport admin, students on own campuses (lib/fares/wallet-report.ts via studentIdsInScope). JSON totals
 * without the rows, or the rows as CSV.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "transport_admin") return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const q = req.nextUrl.searchParams;
  const rep = await walletReport(session, q.get("from"), q.get("to"));
  if (q.get("format") === "csv") {
    return new NextResponse(walletReportCsv(rep), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="wallet-${rep.from}-to-${rep.to}.csv"`,
        "cache-control": "no-store",
      },
    });
  }
  const { rows: _r, ...totals } = rep;
  return NextResponse.json({ success: true, report: totals }, { headers: { "cache-control": "no-store" } });
}
