import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { ackRing } from "@/lib/push/ring";
import { isRingTag } from "@/lib/push/ring-rules";
export const dynamic = "force-dynamic";
const Body = z.object({ tag: z.string().refine(isRingTag, "Unknown alert") });
/**
 * POST { tag }: the signed-in user answered or dismissed a call-style alert (SOS, roll call), so it stops
 * ringing for them. Sent by public/sw.js (tap or swipe away) and the in-app ringing screen.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session?.userId) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  await ackRing(parsed.data.tag, session.userId);
  return NextResponse.json({ success: true });
}
