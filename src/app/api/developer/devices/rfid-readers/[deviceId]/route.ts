import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { removeReader } from "@/lib/rfid-reader/service";
import { NO_STORE, badRequest, failure, forbidden } from "@/lib/rfid-reader/route-helpers";
import { developerSession } from "@/lib/devices/route-helpers";

export const dynamic = "force-dynamic";

/** DELETE: remove a bus's RFID reader (lost, broken, taken off the bus). Its key stops working at once. */
export async function DELETE(req: NextRequest, { params }: { params: { deviceId: string } }) {
  const session = await developerSession(req);
  if (!session) return forbidden();
  const id = z.string().uuid().safeParse(params.deviceId);
  if (!id.success) return badRequest();
  const r = await removeReader(session, id.data);
  if (!r.ok) return failure(r);
  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
