import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { updateFuelBus } from "@/lib/fuel/server";
import { FuelBusInput } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
const BusId = z.coerce.number().int().positive();
/**
 * PATCH /api/transport-admin/fuel/buses/[busId] { fuelType?, tankCapacityL?, expectedKmpl? } → the bus's fuel
 * settings (null clears). Transport admin, own campus (campus-scope via src/lib/fuel/server.ts). Audited.
 */
export async function PATCH(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const busId = BusId.safeParse(params.busId);
  if (!busId.success) return NextResponse.json({ success: false, error: "Bus not found." }, { status: 404 });
  const p = FuelBusInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  const r = await updateFuelBus(session, busId.data, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, bus: r.data });
}
