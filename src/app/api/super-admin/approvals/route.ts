import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";

export const dynamic = "force-dynamic";

/** Special shift approvals are retired; Super Admin schedules occasional inter-campus trips directly. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "super_admin") return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });
  return NextResponse.json({ success: true, ready: true, items: [] }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "super_admin") return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });
  return NextResponse.json(
    { success: false, error: "Special shift approvals have been retired. Use Super Admin → Inter-campus trips instead." },
    { status: 410 }
  );
}
