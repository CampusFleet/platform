import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { SeatMapSchema } from "@/lib/seat-map";
import { getBusSeatMap, saveBusSeatMap } from "@/lib/admin/seat-map";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";
export const dynamic = "force-dynamic";
const EDITORS = ["admin", "transport_admin"];
const busIdOf = (raw: string) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};
/** GET: the bus's seat map (saved, or a template from its layout when none is saved). Managers can look. */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = busIdOf(params.busId);
  if (!busId) return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const m = await getBusSeatMap(busId);
  if (!m) return NextResponse.json({ success: false, error: "Bus not found." }, { status: 404 });
  return NextResponse.json({ success: true, ...m, canEdit: await canEditEngineering(session) }, { headers: { "cache-control": "no-store" } });
}
const Body = z.object({ seatMap: SeatMapSchema });
/** PUT { seatMap } (admin, transport admin). */
export async function PUT(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
const denied = await engineeringWriteDenied(session);
  if (!session || denied) return NextResponse.json({ success: false, error: denied || "Forbidden." }, { status: 403 });
  const busId = busIdOf(params.busId);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!busId || !parsed.success) return NextResponse.json({ success: false, error: "Send a valid seat map." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const r = await saveBusSeatMap(busId, parsed.data.seatMap);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  await writeAudit(actorFromSession(session), { action: "BUS_SEAT_MAP", entity: "Bus", entityId: String(busId), newValue: { ...parsed.data.seatMap, seats: r.seats, freed: r.freed } });
  return NextResponse.json({ success: true, seats: r.seats, freed: r.freed });
}
