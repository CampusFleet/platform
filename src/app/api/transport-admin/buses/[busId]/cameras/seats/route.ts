import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { busSeatList, parseSeatMap } from "@/lib/seat-map";
import { getSeatCalibration, saveSeatCalibration } from "@/lib/mdvr/seat-check";
import { SeatCalibrationSchema } from "@/lib/mdvr/seat-check-rules";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";
export const dynamic = "force-dynamic";
const EDITORS = ["admin", "transport_admin"];
const Channel = z.string().regex(/^CH([1-9]|1[0-6])$/);
const db = supabaseAdmin as any;
const busIdOf = (raw: string) => {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
};
/**
 * GET ?channel=CH1: seats marked on that camera (boxes as fractions of the picture), the picture they were
 * marked on, how many empty-bus pictures exist, and the bus's seat names (from its seat map). Managers can look.
 */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = busIdOf(params.busId);
  const ch = Channel.safeParse(req.nextUrl.searchParams.get("channel"));
  if (!busId || !ch.success) return NextResponse.json({ success: false, error: "Send a bus and channel=CHn." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const { data: bus } = await db.from("buses").select("*").eq("id", busId).maybeSingle();
  if (!bus) return NextResponse.json({ success: false, error: "Bus not found." }, { status: 404 });
  const seatNames = busSeatList({ capacity: bus.capacity, seatLayout: bus.seat_layout, totalRows: bus.total_rows, seatMap: parseSeatMap(bus.seat_map) });
  const cal = await getSeatCalibration(busId, ch.data);
  let picture: string | null = null;
  if (cal) {
    const { data } = await db.from("camera_seat_references").select("jpeg_b64").eq("bus_id", busId).eq("channel", ch.data).eq("source", "calibration").limit(1).maybeSingle();
    picture = data?.jpeg_b64 ?? null;
  }
  return NextResponse.json(
    { success: true, seatNames, calibration: cal, picture, canEdit: await canEditEngineering(session) },
    { headers: { "cache-control": "no-store, private" } }
  );
}
const Body = SeatCalibrationSchema.extend({
  channel: Channel,
  /** JPEG (base64) of the empty bus the seats were marked on. */
  picture: z.string().min(1000).max(400_000).regex(/^[A-Za-z0-9+/]+=*$/),
});
/** PUT { channel, seats, cabin, width, height, picture } (admin, transport admin). */
export async function PUT(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
const denied = await engineeringWriteDenied(session);
  if (!session || denied) return NextResponse.json({ success: false, error: denied || "Forbidden." }, { status: 403 });
  const busId = busIdOf(params.busId);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!busId || !parsed.success) return NextResponse.json({ success: false, error: parsed.success ? "Bad bus." : parsed.error.issues[0]?.message || "Invalid seats." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const pic = Buffer.from(parsed.data.picture, "base64");
  if (pic[0] !== 0xff || pic[1] !== 0xd8 || pic[2] !== 0xff) return NextResponse.json({ success: false, error: "The picture must be a JPEG." }, { status: 400 });
  const { channel, picture, ...cal } = parsed.data;
  const r = await saveSeatCalibration(busId, channel, cal, picture, session.userId);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  await writeAudit(actorFromSession(session), { action: "SEAT_CHECK_MARKED", entity: "Bus", entityId: String(busId), newValue: { channel, seats: Object.keys(cal.seats).length, cabin: Boolean(cal.cabin) } });
  return NextResponse.json({ success: true });
}
