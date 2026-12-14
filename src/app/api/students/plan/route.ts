import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { choosePlan, getPlanOptions, hasTransportAccess } from "@/lib/fares/student-plan";

export const dynamic = "force-dynamic";

/**
 * GET  /api/students/plan → the ways to pay the signed-in student's campus offers (fares plan F4).
 * POST /api/students/plan { mode: "SUBSCRIPTION" | "PER_TRIP" } → save the choice (src/lib/fares/student-plan.ts).
 * Students only (ROLE_RULES); always the caller's own record.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const p = await getPlanOptions(session.userId);
  const { studentId: _s, campusId: _c, ...plan } = p;
  return NextResponse.json({ success: true, plan: { ...plan, hasStudent: Boolean(p.studentId), hasAccess: hasTransportAccess(p) } }, { headers: { "cache-control": "no-store" } });
}

const Body = z.object({ mode: z.enum(["SUBSCRIPTION", "PER_TRIP"]) });

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Choose a plan." }, { status: 400 });
  const r = await choosePlan(session.userId, body.data.mode);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true });
}
