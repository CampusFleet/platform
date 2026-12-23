import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { acceptTerms, getTermsStatus, TermsError } from "@/lib/terms-server";

export const dynamic = "force-dynamic";

/** GET /api/terms/status: must the signed-in user accept the terms in force? Is an update scheduled? */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  try {
    const status = await getTermsStatus(session.userId);
    return NextResponse.json({ success: true, ...status }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[terms] status:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the Terms status." }, { status: 500 });
  }
}

const acceptInput = z.object({ version: z.string().trim().min(1).max(60) });

/** POST /api/terms/status { version }: the signed-in user accepts the version in force or the scheduled one. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = acceptInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Choose a version to accept." }, { status: 400 });
  try {
    await acceptTerms(session.userId, parsed.data.version, "PROMPT", req.headers.get("user-agent"));
    return NextResponse.json({ success: true, ...(await getTermsStatus(session.userId)) });
  } catch (e) {
    if (e instanceof TermsError) return NextResponse.json({ success: false, error: e.message, code: e.code }, { status: e.status });
    console.error("[terms] accept:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not save your acceptance. Please try again." }, { status: 500 });
  }
}
