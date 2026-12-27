import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReviewTrust, reviewInput, reviewTrustFlag } from "@/lib/trust/staff";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * POST { status: "EXCUSED" | "CONFIRMED", note } → { ok: true, score, band } (docs/STUDENT_TRUST.md).
 * Transport manager / admin of the incident's campus; audit TRUST_FLAG_REVIEWED.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ flagId: string }> }) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReviewTrust(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
  const parsed = reviewInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, code: "BAD_REQUEST", error: "Choose Excused or Confirmed and write a note (up to 500 characters)." }, { status: 400, headers: NO_STORE });
  }
  const { flagId } = await params;
  try {
    const r = await reviewTrustFlag(session, flagId, parsed.data);
    if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
    return NextResponse.json({ ok: true, score: r.score, band: r.band }, { headers: NO_STORE });
  } catch (err) {
    console.error("[trust/review] failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not save the review. Try again." }, { status: 500, headers: NO_STORE });
  }
}
