import { NextRequest, NextResponse } from "next/server";
import { fetchPinnedFirmwareFile } from "@/lib/rfid-reader/firmware";
import { NO_STORE, forbidden } from "@/lib/rfid-reader/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

/**
 * GET: one file of the pinned RFID reader firmware, downloaded from GitHub Releases and checked (size + SHA-256)
 * against src/lib/rfid-reader/firmware.ts before it is sent. Same origin, so the setup screens need no CORS.
 */
export async function GET(req: NextRequest, { params }: { params: { file: string } }) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  try {
    const data = await fetchPinnedFirmwareFile(params.file);
    if (!data) return NextResponse.json({ success: false, error: "Not found." }, { status: 404, headers: NO_STORE });
    return new NextResponse(new Uint8Array(data), {
      headers: { "content-type": "application/octet-stream", "content-length": String(data.length), "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
    });
  } catch (err) {
    console.error("[rfid-readers] firmware download failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not download the firmware. Try again." }, { status: 502, headers: NO_STORE });
  }
}
