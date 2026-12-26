import { NextRequest, NextResponse } from "next/server";
import { listReaders } from "@/lib/rfid-reader/service";
import { NO_STORE, engineerSession, forbidden } from "@/lib/rfid-reader/route-helpers";

export const dynamic = "force-dynamic";

/**
 * GET: buses of the engineer's campus with their RFID reader status, `installed` and `on` per bus (live = both), the
 * campus RFID setting (on, all buses or some), the pinned firmware, the setup video and cards nobody holds that were
 * tapped recently. Never returns keys. Switching is PATCH /api/engineer/devices/switch.
 */
export async function GET(req: NextRequest) {
  const session = await engineerSession(req);
  if (!session) return forbidden();
  try {
    return NextResponse.json(await listReaders(session), { headers: NO_STORE });
  } catch (err) {
    console.error("[rfid-readers] list failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load the readers." }, { status: 500, headers: NO_STORE });
  }
}
