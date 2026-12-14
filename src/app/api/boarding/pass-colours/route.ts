import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { roleSatisfies } from "@/lib/security/roles";
import { STAFF } from "@/lib/security/api-access";
import { passColourFeed } from "@/lib/boarding/pass-colour";

export const dynamic = "force-dynamic";

/**
 * GET /api/boarding/pass-colours → { serverNow, from, colours } (next 180 seconds).
 * The same colours every student's bus pass shows, for the conductor's Scan button. Crew and transport staff.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (!roleSatisfies(session.role, STAFF)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  return NextResponse.json({ success: true, ...passColourFeed() }, { headers: { "Cache-Control": "no-store, max-age=0" } });
}
