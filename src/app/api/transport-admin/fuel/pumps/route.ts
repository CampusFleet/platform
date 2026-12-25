import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { deleteFuelPump, listFuelPumps, saveFuelPump } from "@/lib/fuel/bills-server";
import { FuelPumpDelete, FuelPumpInput, FuelPumpsQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * Approved fuel pumps of the caller's campus (docs/FUEL_BILLS.md).
 * GET ?campusId= → { canEdit, campuses, pumps }. POST { id?, campusId?, name, latitude, longitude, radiusM } adds
 * (or edits, with id). DELETE ?id= removes. Writes: transport admin, own campus, audited FUEL_PUMP_SET.
 */
const unauth = () => NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauth();
  const p = FuelPumpsQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: "Invalid campus." }, { status: 400 });
  const r = await listFuelPumps(session, p.data.campusId);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauth();
  const p = FuelPumpInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid pump." }, { status: 400 });
  const r = await saveFuelPump(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, pump: r.data });
}
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return unauth();
  const p = FuelPumpDelete.safeParse({ id: req.nextUrl.searchParams.get("id") ?? undefined });
  if (!p.success) return NextResponse.json({ success: false, error: "Pump not found." }, { status: 404 });
  const r = await deleteFuelPump(session, p.data.id);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data });
}
