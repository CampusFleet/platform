import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { confirmReaderSetup } from "@/lib/rfid-reader/service";
import { NO_STORE, badRequest, failure, forbidden, notConfigured } from "@/lib/rfid-reader/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

const Body = z.object({ setupId: z.string().uuid(), proof: z.string().regex(/^[0-9a-fA-F]{32}$/) });

/** POST { setupId, proof }: the board's proof that it stored the key → it becomes the bus's reader. */
export async function POST(req: NextRequest) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return badRequest();
  try {
    const r = await confirmReaderSetup(session, parsed.data);
    if (!r.ok) return failure(r);
    const { ok: _ok, ...body } = r;
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    const nc = notConfigured(err);
    if (nc) return nc;
    console.error("[rfid-readers] confirm failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not finish the setup." }, { status: 500, headers: NO_STORE });
  }
}
