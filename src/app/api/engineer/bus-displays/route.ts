import { NextRequest, NextResponse } from "next/server";
import { listBusDisplays } from "@/lib/bus-display/service";
import { BUS_DISPLAY_WIRING_VIDEO, firmwareRelease } from "@/lib/bus-display/firmware";
import { CHECK_AFTER_DAYS } from "@/lib/bus-display/clock";
import { NO_STORE, engineerSession, forbidden } from "@/lib/bus-display/route-helpers";
import { displaysConfigured } from "@/lib/bus-display/verify";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { doorDisplayOnForBus } from "@/lib/attendance/locks";
import type { BusDisplaysResponse } from "@/lib/bus-display/shared/api-types";

export const dynamic = "force-dynamic";

/**
 * GET: buses of the engineer's campuses with their door display, `installed` (an ACTIVE display) and `on` (the
 * campus door display setting covers the bus), the campus setting, the pinned firmware and the wiring video.
 */
export async function GET(req: NextRequest) {
  const session = await engineerSession(req);
  if (!session) return forbidden();
  try {
    const [{ rows, tableReady }, policy] = await Promise.all([listBusDisplays(session), getAttendancePolicy({ userId: session.userId })]);
    const locks = policy?.locks ?? null;
    const body: BusDisplaysResponse = {
      success: true,
      configured: tableReady && displaysConfigured(),
      buses: rows.map((r) => ({ ...r, installed: r.display?.status === "ACTIVE", on: locks ? doorDisplayOnForBus(locks, r.busId) : false })),
      firmware: firmwareRelease(),
      video: BUS_DISPLAY_WIRING_VIDEO,
      checkAfterDays: CHECK_AFTER_DAYS,
      door: { on: locks ? locks.dynamicQr : false, allBuses: locks ? locks.dynamicQrBusIds.length === 0 : true },
    };
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err: any) {
    console.error("[bus-displays] list failed:", err?.message);
    return NextResponse.json({ success: false, error: "Could not load the buses." }, { status: 500, headers: NO_STORE });
  }
}
