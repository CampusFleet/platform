import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { ringAcked, ringsSentTo } from "@/lib/push/ring";

export const dynamic = "force-dynamic";

/**
 * GET /api/push/missed-rings: bus calls sent to the signed-in user in the last 2 days that they never answered
 * or dismissed. The phone compares them with the calls it actually received; a sent-but-never-received call means
 * the phone blocked it while asleep, and only then the app asks for the one fix that phone needs.
 * Only the caller's own data; tags carry no trip ids.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session?.userId) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const sent = await ringsSentTo(session.userId);
  const unanswered = [];
  for (const r of sent) if (!(await ringAcked(r.tag, session.userId))) unanswered.push(r);
  return NextResponse.json({ success: true, rings: unanswered }, { headers: { "cache-control": "no-store" } });
}
