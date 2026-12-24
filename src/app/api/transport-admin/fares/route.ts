import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import { fareInput, getFares, recalcDistances, saveFares } from "@/lib/fares/settings";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Fares and plans (transport admin, own campuses; lib/fares/settings.ts, campus scope via getCampusScope).
 * GET → FaresData (settings + zones with per-trip fares). PUT fareInput { campusId, subscriptionEnabled, perTripEnabled }
 * → save one campus (pay per trip needs an active zone with a fare: 409). Zone fares are saved via PATCH /api/zones/[id].
 * POST { action: "RECALC", campusId } → stop distances again (history only; not used by the web screen any more).
 */
const onlyTransportAdmin = (role: string) => role === "transport_admin";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !onlyTransportAdmin(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: true, ...(await getFares(session)) }, { headers: { "cache-control": "no-store" } });
}

export async function PUT(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !onlyTransportAdmin(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = fareInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid fares." }, { status: 400 });
  const r = await saveFares(session, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...(await getFares(session)) });
}

const Recalc = z.object({ action: z.literal("RECALC"), campusId: z.string().min(1).max(64).refine(isSafeId) });
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !onlyTransportAdmin(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = Recalc.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await recalcDistances(session, parsed.data.campusId);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, done: r.done, failed: r.failed, ...(await getFares(session)) });
}
