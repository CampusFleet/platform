import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { isSafeId } from "@/lib/security/safe-id";
import { computeDriveTimes, getCampusPlaces, placesUpdate, updatePlaces } from "@/lib/fleet/places";
export const dynamic = "force-dynamic";
/**
 * Campus gate and parking areas, rest depot areas and empty-drive times (fleet plan Task 2; src/lib/fleet/places.ts).
 * GET → the caller's campuses. PATCH placesUpdate → save one area. POST { action: "DRIVE_TIMES", campusId } → Google
 * road times campus ↔ depots. Transport admin and manager, own campuses only (getCampusScope in places.ts).
 */
async function who(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  return session && isManageRole(session.role) ? session : null;
}
export async function GET(req: NextRequest) {
  const session = await who(req);
  if (!session) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const places = await getCampusPlaces(session);
  if (!places) return NextResponse.json({ success: false, code: "NOT_READY", error: "Areas need the 20270102 database update." }, { status: 503 });
  return NextResponse.json({ success: true, places }, { headers: { "cache-control": "no-store" } });
}
export async function PATCH(req: NextRequest) {
  const session = await who(req);
  if (!session) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = placesUpdate.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid area." }, { status: 400 });
  const id = parsed.data.target === "CAMPUS" ? parsed.data.campusId : parsed.data.restZoneId;
  if (!isSafeId(id)) return NextResponse.json({ success: false, error: "Invalid id." }, { status: 400 });
  const r = await updatePlaces(session, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true });
}
const DriveTimes = z.object({ action: z.literal("DRIVE_TIMES"), campusId: z.string().min(1).max(64).refine(isSafeId) });
export async function POST(req: NextRequest) {
  const session = await who(req);
  if (!session) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = DriveTimes.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await computeDriveTimes(session, parsed.data.campusId);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, done: r.done, failed: r.failed });
}
