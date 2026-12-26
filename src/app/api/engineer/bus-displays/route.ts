import { NextRequest, NextResponse } from "next/server";
import { listBusDisplays } from "@/lib/bus-display/service";
import { BUS_DISPLAY_WIRING_VIDEO, firmwareRelease } from "@/lib/bus-display/firmware";
import { CHECK_AFTER_DAYS } from "@/lib/bus-display/clock";
import { NO_STORE, engineerSession, forbidden } from "@/lib/bus-display/route-helpers";
import { displaysConfigured } from "@/lib/bus-display/verify";
import type { BusDisplaysResponse } from "@/lib/bus-display/shared/api-types";

export const dynamic = "force-dynamic";

/** GET: buses of the engineer's campuses with their door display, the pinned firmware and the wiring video. */
export async function GET(req: NextRequest) {
  const session = await engineerSession(req);
  if (!session) return forbidden();
  try {
    const { rows, tableReady } = await listBusDisplays(session);
    const body: BusDisplaysResponse = {
      success: true,
      configured: tableReady && displaysConfigured(),
      buses: rows,
      firmware: firmwareRelease(),
      video: BUS_DISPLAY_WIRING_VIDEO,
      checkAfterDays: CHECK_AFTER_DAYS,
    };
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err: any) {
    console.error("[bus-displays] list failed:", err?.message);
    return NextResponse.json({ success: false, error: "Could not load the buses." }, { status: 500, headers: NO_STORE });
  }
}
