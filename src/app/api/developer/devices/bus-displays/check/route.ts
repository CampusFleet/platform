import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { checkDisplayCode } from "@/lib/bus-display/service";
import { NO_STORE, badRequest, forbidden, notConfigured } from "@/lib/bus-display/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

const Body = z.object({
  code: z.string().min(1).max(200),
  source: z.enum(["usb", "camera"]),
  deviceTimeMs: z.number().int().nonnegative().optional(),
  ageMs: z.number().int().nonnegative().max(600_000).optional(),
});

/**
 * POST { code, source, deviceTimeMs?, ageMs? }: check a door display's code (scanned, or read over USB).
 * Measures the display clock's offset and stores it. Never marks attendance.
 */
export async function POST(req: NextRequest) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  try {
    return NextResponse.json(await checkDisplayCode(session, parsed.data), { headers: NO_STORE });
  } catch (err) {
    const nc = notConfigured(err);
    if (nc) return nc;
    console.error("[bus-displays] check failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not check the display." }, { status: 500, headers: NO_STORE });
  }
}
