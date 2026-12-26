import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, badRequest, engineerSession, failure, forbidden } from "@/lib/rfid-reader/route-helpers";
import { engineeringWriteDenied } from "@/lib/security/engineering";
import { switchDevice, switchInput, type SwitchResponse } from "@/lib/devices/switch";

export const dynamic = "force-dynamic";

/**
 * PATCH { kind: "rfid" | "door", busId?: number, all?: boolean, on: boolean } → { rfid: { on, busIds }, door: { on, busIds } }
 * Transport engineers switch the RFID reader / door display on or off for one bus or every bus of their campus
 * (docs/DEVICE_SETUP_SPLIT.md). 404 for a bus of another campus, 409 NOT_INSTALLED for switching on a bus without a device.
 */
export async function PATCH(req: NextRequest) {
  const session = await engineerSession(req);
  if (!session) return forbidden();
  const denied = await engineeringWriteDenied(session, []);
  if (denied) return NextResponse.json({ success: false, error: denied }, { status: 403, headers: NO_STORE });
  const parsed = switchInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("Send kind, on, and either a bus or all: true.");
  try {
    const r = await switchDevice(session, parsed.data);
    if (!r.ok) return failure(r);
    const body: SwitchResponse = { rfid: r.rfid, door: r.door };
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    console.error("[devices/switch] failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not save the setting. Try again." }, { status: 500, headers: NO_STORE });
  }
}
