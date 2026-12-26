import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReadEngineering } from "@/lib/security/engineering";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { dismissUnknownCard, unknownCardCampuses, unknownCardsFor } from "@/lib/rfid-reader/cards";
import { ONLINE_WINDOW_MS } from "@/lib/rfid-reader/service";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/telematics/rfid/latest-tap — cards nobody holds that were tapped on the caller's campus readers (newest
 * first), the campus buses with their reader, and the last reader report. Engineering roles, own campus only.
 * Shape kept for the CampusFleet Staff app (unmappedList, buses, hardwareStatus; unmappedDevices is always empty:
 * readers are set up over USB, not detected by MAC).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
  try {
    const fleet = await getCampusFleet(session);
    const [{ data: buses }, { data: readers }, campuses] = await Promise.all([
      db.from("buses").select("id, bus_number, registration_no, model, capacity, status, gps_device_id, rfid_device_id").order("bus_number", { ascending: true }),
      db.from("gate_devices").select("device_mac, bus_id, last_seen_at").eq("kind", "ESP32_RFID").is("revoked_at", null),
      unknownCardCampuses(session),
    ]);
    const mine = (buses || []).filter((b) => fleet.busOk(b.id));
    const busNo = new Map(mine.map((b) => [b.id, b.bus_number]));
    const unknown = await unknownCardsFor(campuses);
    const latest = (readers || [])
      .filter((r) => r.bus_id != null && busNo.has(Number(r.bus_id)) && r.last_seen_at)
      .sort((a, b) => Date.parse(b.last_seen_at!) - Date.parse(a.last_seen_at!))[0];
    const unmappedList = unknown.map((c) => ({ rfidCardId: c.rfidCardId, busId: null, busNumber: c.busNumber, scannedAt: c.scannedAt }));
    return NextResponse.json(
      {
        success: true,
        buses: mine.map((b) => ({
          id: b.id,
          busNumber: b.bus_number,
          registrationNo: b.registration_no || String(b.bus_number),
          model: b.model || "",
          capacity: Number(b.capacity || 0),
          status: b.status || "ACTIVE",
          gpsDeviceId: b.gps_device_id || "",
          rfidDeviceId: b.rfid_device_id || "",
        })),
        unmappedList,
        unmappedTap: unmappedList[0] ?? null,
        unmappedDevices: [],
        latestTap: null,
        mappedStudent: null,
        hardwareStatus: latest
          ? {
              deviceId: latest.device_mac,
              busId: Number(latest.bus_id),
              busNumber: busNo.get(Number(latest.bus_id)) ?? null,
              isMapped: true,
              lastSeen: latest.last_seen_at,
              online: Date.now() - Date.parse(latest.last_seen_at!) < ONLINE_WINDOW_MS,
            }
          : null,
        timestamp: new Date().toISOString(),
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("[api/telematics/rfid/latest-tap]", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load the readers." }, { status: 500, headers: NO_STORE });
  }
}

/** DELETE ?rfidCardId= — dismiss one unknown card (no id: clear the list). Own campus only. */
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const sp = req.nextUrl.searchParams;
  const card = sp.get("rfidCardId");
  // deviceId / clearStatus come from app builds that listed detected readers; there are none any more.
  if (!card && (sp.get("deviceId") || sp.get("clearStatus"))) return NextResponse.json({ success: true, unmappedList: [] }, { headers: NO_STORE });
  if (card && !/^[0-9A-F]{4,20}$/.test(card)) return NextResponse.json({ success: false, error: "Invalid card number." }, { status: 400, headers: NO_STORE });
  const campuses = await unknownCardCampuses(session);
  await Promise.all(campuses.map((c) => dismissUnknownCard(c, card)));
  const unmappedList = (await unknownCardsFor(campuses)).map((c) => ({ rfidCardId: c.rfidCardId, busId: null, busNumber: c.busNumber, scannedAt: c.scannedAt }));
  return NextResponse.json({ success: true, message: card ? "Card removed from the list." : "List cleared.", unmappedList }, { headers: NO_STORE });
}
