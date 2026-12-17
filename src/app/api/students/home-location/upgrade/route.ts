import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { redis } from "@/lib/redis";
import { isSafeId } from "@/lib/security/safe-id";
import { quoteZoneUpgrade, upgradeZoneFromWallet } from "@/lib/fares/zone-upgrade";

export const dynamic = "force-dynamic";

async function allow(userId: string, bucket: string, limit: number): Promise<boolean> {
  if (!redis) return true;
  try {
    const key = `zone:upg:rl:${bucket}:${userId}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 60);
    return n <= limit;
  } catch {
    return true;
  }
}

/**
 * GET /api/students/home-location/upgrade?stopId=...
 * Server-computed prorated upgrade quote for the signed-in student's active semester pass.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (session.role !== "student") return NextResponse.json({ success: false, error: "Students only." }, { status: 403 });
  if (!(await allow(session.userId, "q", 30))) {
    return NextResponse.json({ success: false, error: "Too many requests. Wait a moment." }, { status: 429 });
  }
  const stopId = req.nextUrl.searchParams.get("stopId");
  if (!isSafeId(stopId)) return NextResponse.json({ success: false, error: "Valid stopId required." }, { status: 400 });

  const q = await quoteZoneUpgrade(session.userId, stopId);
  if (!q.ok) {
    const status = q.code === "NOT_READY" ? 503 : q.code === "FAILED" ? 500 : q.code === "DOWNGRADE_LOCKED" || q.code === "WRONG_CAMPUS" ? 403 : 400;
    return NextResponse.json({ success: false, code: q.code, message: q.error, endDate: q.endDate }, { status });
  }
  return NextResponse.json({ success: true, quote: q }, { headers: { "cache-control": "no-store" } });
}

const bodySchema = z.object({
  stopId: z.string().trim().min(1).max(80).refine(isSafeId, "Invalid stopId."),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  address: z.string().trim().min(3, "Enter your home address").max(300),
});

/**
 * POST /api/students/home-location/upgrade
 * Requires Idempotency-Key header. Debits prorated difference from wallet atomically in Postgres.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (session.role !== "student") return NextResponse.json({ success: false, error: "Students only." }, { status: 403 });
  if (!(await allow(session.userId, "x", 10))) {
    return NextResponse.json({ success: false, error: "Too many upgrade attempts. Wait a moment." }, { status: 429 });
  }

  const idemKey = (req.headers.get("idempotency-key") || "").trim();
  if (!idemKey || idemKey.length < 8 || idemKey.length > 128) {
    return NextResponse.json({ success: false, error: "Idempotency-Key header required." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }

  const result = await upgradeZoneFromWallet(session.userId, { ...parsed.data, idempotencyKey: idemKey });
  if (!result.ok) {
    const status =
      result.code === "NOT_READY" ? 503 :
      result.code === "FAILED" ? 500 :
      result.code === "INSUFFICIENT_BALANCE" ? 402 :
      result.code === "DOWNGRADE_LOCKED" || result.code === "WRONG_CAMPUS" ? 403 : 409;
    return NextResponse.json(
      { success: false, code: result.code, message: result.error, shortPaise: result.shortPaise ?? null, upgradePaise: result.upgradePaise ?? null },
      { status }
    );
  }
  return NextResponse.json({
    success: true,
    ...result,
    message: result.duplicate ? "Zone upgrade already completed." : `Upgraded to ${result.zoneName || "new zone"} and set pickup stop to ${result.stopName || "your stop"}.`,
  });
}

