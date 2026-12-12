import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { listBusDataSources, saveLocationSource } from "@/lib/telematics/data-sources";
import { forgetLocationSourceSetting, LOCATION_SOURCE_SETTINGS } from "@/lib/telematics/sources";
import { busOutsideScope, getCampusFleet } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";
export const dynamic = "force-dynamic";
const EDITORS = ["admin", "transport_admin"];
/** GET: Bus Data Sources (managers can look). */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  try {
    const [{ rows: all, settingSaved }, fleet] = await Promise.all([listBusDataSources(), getCampusFleet(session)]);
    const rows = all.filter((r) => fleet.busOk(r.busId));
    return NextResponse.json({ success: true, rows, settingSaved, canEdit: await canEditEngineering(session) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ success: false, error: "Could not load the buses." }, { status: 500 });
  }
}
const Body = z.object({ busId: z.number().int().positive(), locationSource: z.enum(LOCATION_SOURCE_SETTINGS as [string, ...string[]]) });
/** PUT { busId, locationSource } (admin, transport admin): where the bus's live position comes from. */
export async function PUT(req: NextRequest) {
  const session = await getSessionFromRequest(req);
const denied = await engineeringWriteDenied(session);
  if (!session || denied) return NextResponse.json({ success: false, error: denied || "Forbidden." }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Send busId and locationSource." }, { status: 400 });
  const { busId, locationSource } = parsed.data;
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const r = await saveLocationSource(busId, locationSource as (typeof LOCATION_SOURCE_SETTINGS)[number]);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  await forgetLocationSourceSetting(busId);
  await writeAudit(actorFromSession(session), { action: "BUS_LOCATION_SOURCE", entity: "Bus", entityId: String(busId), newValue: { locationSource } });
  return NextResponse.json({ success: true });
}
