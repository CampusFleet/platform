import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { beginReaderSetup } from "@/lib/rfid-reader/service";
import { NO_STORE, badRequest, failure, forbidden, notConfigured } from "@/lib/rfid-reader/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

const Body = z.object({
  busId: z.number().int().positive(),
  device: z.object({
    protocol: z.literal(1),
    chip: z.string().min(1).max(20),
    mac: z.string().regex(/^([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/),
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
    firmwareVersion: z.string().regex(/^[0-9A-Za-z .-]{1,31}$/),
  }),
});

/**
 * POST { busId, device } (developer, any campus; the bus must exist): start an RFID reader setup. Answers the reader's device
 * key and settings sealed to the connected board (only that board can open it) and the new key version.
 */
export async function POST(req: NextRequest) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest("The board's details are not valid.");
  try {
    const r = await beginReaderSetup(session, parsed.data, { requestOrigin: req.nextUrl.origin });
    if (!r.ok) return failure(r);
    const { ok: _ok, ...body } = r;
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    const nc = notConfigured(err);
    if (nc) return nc;
    console.error("[rfid-readers] provision failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not start the setup." }, { status: 500, headers: NO_STORE });
  }
}
