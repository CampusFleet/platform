import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { updateFuelEvent } from "@/lib/fuel/server";
import { FuelEventPatch } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
const Id = z.string().uuid();
/**
 * PATCH /api/transport-admin/fuel/events/[id] { billRupees?, note?, reviewed? } → bill amount (overrides
 * litres × price), note, reviewed. Transport admin, own campus (campus-scope via src/lib/fuel/server.ts). Audited.
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const id = Id.safeParse(params.id);
  if (!id.success) return NextResponse.json({ success: false, error: "Fuel event not found." }, { status: 404 });
  const p = FuelEventPatch.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  const r = await updateFuelEvent(session, id.data, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, event: r.data });
}
