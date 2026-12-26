import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { confirmDisplaySetup } from "@/lib/bus-display/service";
import { NO_STORE, badRequest, failure, forbidden, notConfigured } from "@/lib/bus-display/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

const Body = z.object({ proof: z.string().regex(/^[0-9a-fA-F]{32}$/), deviceTimeMs: z.number().int().nonnegative() });
const Id = z.string().uuid();

/** POST { proof, deviceTimeMs }: the board's proof that it stored the key → the display is active. */
export async function POST(req: NextRequest, { params }: { params: { displayId: string } }) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const id = Id.safeParse(params.displayId);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!id.success || !parsed.success) return badRequest();
  try {
    const r = await confirmDisplaySetup(session, id.data, parsed.data);
    if (!r.ok) return failure(r);
    const { ok: _ok, ...body } = r;
    return NextResponse.json(body, { headers: NO_STORE });
  } catch (err) {
    const nc = notConfigured(err);
    if (nc) return nc;
    console.error("[bus-displays] confirm failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not finish the setup." }, { status: 500, headers: NO_STORE });
  }
}
