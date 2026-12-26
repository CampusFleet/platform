import { NextRequest, NextResponse } from "next/server";
import { authenticateDevice, hasDeviceSignature } from "@/lib/gate/device-auth";
import { handleReaderReport, readerReportSchema } from "@/lib/rfid-reader/ingest";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

/**
 * POST /api/telematics/rfid — report from a bus RFID reader (CampusFleet/campusfleet-rfid-reader).
 * Signed with the reader's device key (X-CF-Device / X-CF-Timestamp / X-CF-Nonce / X-CF-Signature, see
 * src/lib/gate/device-auth.ts). The bus is the reader's bus; nothing in the body can choose a bus or a student.
 * Body: { firmware?, uptimeS?, rssi?, queueDepth?, readerOk?, taps: [{ seq, uid, at }] } (no taps = heartbeat).
 * Answer: { success, serverTime, busNumber, results: [{ seq, outcome }] }. Refusals carry `code` and `serverTime`
 * (the reader sets its clock from it after a CLOCK refusal).
 */
export async function POST(req: NextRequest) {
  const raw = Buffer.from(await req.arrayBuffer());
  const refuse = (status: number, code: string, error: string) => NextResponse.json({ success: false, code, error, serverTime: Date.now() }, { status, headers: { "cache-control": "no-store" } });
  if (raw.length > MAX_BODY_BYTES) return refuse(413, "TOO_LARGE", "Report too large.");
  if (!hasDeviceSignature(req.headers)) return refuse(401, "SIGNATURE_REQUIRED", "Readers must sign their reports. Set the reader up again from the engineer portal.");
  const auth = await authenticateDevice(req.headers, "POST", new URL(req.url).pathname, raw);
  if (!auth.ok) return refuse(auth.status, auth.code, auth.error);
  if (auth.device.kind !== "ESP32_RFID") return refuse(403, "WRONG_DEVICE", "This device is not an RFID reader.");

  let json: unknown;
  try {
    json = JSON.parse(raw.toString("utf8") || "{}");
  } catch {
    return refuse(400, "BAD_REQUEST", "Report is not JSON.");
  }
  const parsed = readerReportSchema.safeParse(json);
  if (!parsed.success) return refuse(400, "BAD_REQUEST", "Report is not valid.");
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
    const result = await handleReaderReport(auth.device, parsed.data, { ip });
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[api/telematics/rfid]", (err as Error)?.message);
    return refuse(500, "FAILED", "Could not process the report. It will be sent again.");
  }
}
