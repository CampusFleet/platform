import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { AuditQuerySchema, listAuditLogs } from "@/lib/audit/query";

export const dynamic = "force-dynamic";
const AUDIT_READERS = ["super_admin", "admin", "transport_admin"];

/**
 * GET /api/audit-logs?q=&role=&action=&entity=&from=YYYY-MM-DD&to=YYYY-MM-DD&cursor=&limit=
 * Who changed what, newest first. The portals with an audit page: super_admin, admin, transport_admin. All rows.
 * Dates are IST calendar days. `cursor` is the `nextCursor` of the previous page.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (!AUDIT_READERS.includes(session.role)) return NextResponse.json({ success: false, error: "Not allowed." }, { status: 403 });

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  const parsed = AuditQuerySchema.safeParse(params);
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid filters." }, { status: 400 });

  const result = await listAuditLogs(parsed.data);
  if (!result.ok) return NextResponse.json({ success: false, error: result.error }, { status: result.status });
  return NextResponse.json(
    { success: true, rows: result.rows, nextCursor: result.nextCursor },
    { headers: { "Cache-Control": "no-store" } }
  );
}
