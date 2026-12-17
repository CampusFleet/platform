import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";

export const dynamic = "force-dynamic";

const RETIRED_ERROR = "Special shift allocations have been retired. Occasional inter-campus trips are scheduled in Super Admin → Inter-campus trips.";

/** Special shift allocations are retired; Super Admin manages occasional inter-campus trips directly. */
export async function POST(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || !isManageRole(s.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: false, error: RETIRED_ERROR }, { status: 410 });
}

export async function DELETE(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  if (!s || !isManageRole(s.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: false, error: RETIRED_ERROR }, { status: 410 });
}
