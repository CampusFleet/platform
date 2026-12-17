import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { decideApproval, decisionInput, listPendingApprovals } from "@/lib/admin/approvals";

export const dynamic = "force-dynamic";

/** GET → pending approvals. POST { id, approve, reason? } (super_admin only; a rejection needs a reason). */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "super_admin") return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });
  return NextResponse.json({ success: true, ...(await listPendingApprovals()) }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "super_admin") return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });
  const parsed = decisionInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const r = await decideApproval(session.userId, parsed.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, status: r.status, ...(await listPendingApprovals()) });
}
