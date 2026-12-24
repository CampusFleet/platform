import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { listFuelPrices, setFuelPrice } from "@/lib/fuel/server";
import { FuelPriceInput } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/**
 * GET  /api/transport-admin/fuel/prices → price history per campus and fuel type (+ the caller's campuses).
 * POST { campusId, fuelType, pricePerLitreRupees, effectiveFrom } → set the price from a date (same date replaces).
 * Transport admin writes for their campus; super admin reads every campus (campus-scope via src/lib/fuel/server.ts).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const r = await listFuelPrices(session);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data }, { headers: { "cache-control": "no-store" } });
}
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelPriceInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Invalid request." }, { status: 400 });
  const r = await setFuelPrice(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, price: r.data });
}
