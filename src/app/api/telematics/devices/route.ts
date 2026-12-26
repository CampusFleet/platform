import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReadEngineering } from "@/lib/security/engineering";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { ONLINE_WINDOW_MS } from "@/lib/rfid-reader/service";

export const dynamic = "force-dynamic";

/**
 * GET /api/telematics/devices — buses of the caller's campus with their GPS unit and RFID reader (engineering roles).
 * Reader status comes from the reader's own signed reports (gate_devices.last_seen_at).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const fleet = await getCampusFleet(session);
  const [{ data: buses, error }, { data: readers }] = await Promise.all([
    db.from("buses").select("id, bus_number, registration_no, model, status, gps_device_id, rfid_device_id").order("bus_number", { ascending: true }),
    db.from("gate_devices").select("device_mac, bus_id, last_seen_at").eq("kind", "ESP32_RFID").is("revoked_at", null),
  ]);
  if (error) return NextResponse.json({ success: false, error: "Could not load the buses." }, { status: 500 });
  const now = Date.now();
  const seen = new Map((readers || []).filter((r) => r.bus_id != null).map((r) => [Number(r.bus_id), r.last_seen_at]));
  return NextResponse.json({
    success: true,
    buses: (buses || [])
      .filter((b) => fleet.busOk(b.id))
      .map((b) => {
        const last = seen.get(b.id) ?? null;
        return {
          id: b.id,
          busNumber: b.bus_number,
          registrationNo: b.registration_no,
          model: b.model,
          status: b.status,
          gpsDeviceId: b.gps_device_id,
          rfidDeviceId: b.rfid_device_id,
          isOnline: Boolean(last && now - Date.parse(last) < ONLINE_WINDOW_MS),
        };
      }),
    latestHardwareStatus: null,
    unmappedDevices: [],
  });
}

/**
 * POST — retired. Readers are no longer paired by typing a MAC address: the setup over USB gives each reader its own
 * key without showing it to anyone (engineer portal → RFID readers and cards → Set up reader).
 */
export async function POST() {
  const error = "Readers are now set up over USB: open the engineer portal, RFID readers and cards, then Set up reader.";
  return NextResponse.json({ success: false, code: "SET_UP_OVER_USB", error, message: error }, { status: 410 });
}
