import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { getSessionFromRequest } from "@/lib/jwt";
import { redis } from "@/lib/redis";
import { sendExpoPush } from "@/lib/push/expo";
import { recordRingsSent } from "@/lib/push/ring";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const DELAY_S = 10;

/**
 * POST /api/push/test-call: rings the signed-in user's own phones with a real bus-call push, 10 s later, so they
 * can lock the phone and check it rings while asleep (the same path as a conductor's roll call: high-priority push,
 * Android call notification, iOS Time Sensitive). Only ever the caller's own devices; once a minute.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session?.userId) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (!redis) return NextResponse.json({ success: false, error: "Test calls are unavailable right now." }, { status: 503 });
  const fresh = await redis.set(`push:test-call:${session.userId}`, 1, { nx: true, ex: 60 }).catch(() => null);
  if (fresh !== "OK") {
    return NextResponse.json({ success: false, error: "You can send one test call a minute. Try again shortly." }, { status: 429 });
  }
  const tag = `rollcall-test-${crypto.randomBytes(6).toString("hex")}`;
  waitUntil(
    (async () => {
      await new Promise((r) => setTimeout(r, DELAY_S * 1000));
      await recordRingsSent([session.userId], tag, "ROLL_CALL");
      await sendExpoPush([session.userId], {
        title: "Test bus call",
        body: "This is how a conductor's call rings. Tap to answer.",
        url: "/",
        tag,
        ring: true,
        requireInteraction: true,
        data: { kind: "ROLL_CALL", busNumber: "Test", callerName: "CampusFleet" },
      });
    })().catch((e) => console.warn("[push/test-call]", (e as Error)?.message))
  );
  return NextResponse.json({ success: true, inSeconds: DELAY_S });
}
