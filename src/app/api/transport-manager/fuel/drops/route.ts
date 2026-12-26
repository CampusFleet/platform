import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { listFuelDrops } from "@/lib/fuel/server";
import { FuelEventsQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET /api/transport-manager/fuel/drops?busId=&from=&to=&limit= → { canEdit: false, events } sensor DROP events of
 * the manager's campus, newest first, read only (listed with the bills; only the transport admin reviews them).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  if (session.role !== "transport_manager") return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const p = FuelEventsQuery.omit({ kind: true, unreviewed: true }).safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid filters." }, { status: 400 });
  const r = await listFuelDrops(session, { ...p.data, unreviewed: false });
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
