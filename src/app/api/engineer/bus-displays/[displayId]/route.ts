import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { removeDisplay } from "@/lib/bus-display/service";
import { NO_STORE, badRequest, engineerSession, failure, forbidden } from "@/lib/bus-display/route-helpers";

export const dynamic = "force-dynamic";

/** DELETE: remove a door display (lost, broken or moved). Its key stops working at once. */
export async function DELETE(req: NextRequest, { params }: { params: { displayId: string } }) {
  const session = await engineerSession(req);
  if (!session) return forbidden();
  const id = z.string().uuid().safeParse(params.displayId);
  if (!id.success) return badRequest();
  const r = await removeDisplay(session, id.data);
  if (!r.ok) return failure(r);
  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
