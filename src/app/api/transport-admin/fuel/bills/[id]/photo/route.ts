import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { fuelAccess } from "@/lib/fuel/access";
import { readFuelBillPhoto } from "@/lib/fuel/bills-server";
export const dynamic = "force-dynamic";
const Id = z.string().uuid();
/**
 * GET /api/transport-admin/fuel/bills/[id]/photo → the bill photo (JPEG, private, no-store; no Blob link leaves the
 * server). Transport admin or super admin of the bus's campus.
 */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  // The fuel desk only; transport managers read bills through /api/transport-manager/fuel (one role, one portal).
  if (!fuelAccess(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const id = Id.safeParse(params.id);
  if (!id.success) return NextResponse.json({ success: false, error: "No photo for this bill." }, { status: 404 });
  const r = await readFuelBillPhoto(session, id.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return new NextResponse(new Uint8Array(r.data), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
