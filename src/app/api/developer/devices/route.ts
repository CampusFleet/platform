import { NextRequest, NextResponse } from "next/server";
import { DevicesQuery, developerSession, listDeviceBuses } from "@/lib/devices/route-helpers";
import { NO_STORE, badRequest, forbidden } from "@/lib/rfid-reader/route-helpers";
export const dynamic = "force-dynamic";
/**
 * GET ?campusId= | ?busId= (developer): every campus, and the buses of one campus with their RFID reader and door
 * display, the pinned firmware of both, the setup videos and whether setups can finish (`DevicesResponse`). No keys.
 */
export async function GET(req: NextRequest) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const sp = req.nextUrl.searchParams;
  const parsed = DevicesQuery.safeParse({ campusId: sp.get("campusId") || undefined, busId: sp.get("busId") || undefined });
  if (!parsed.success) return badRequest();
  try {
    const r = await listDeviceBuses(parsed.data);
    if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
    return NextResponse.json(r.body, { headers: NO_STORE });
  } catch (err) {
    console.error("[developer/devices] list failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load the buses." }, { status: 500, headers: NO_STORE });
  }
}
