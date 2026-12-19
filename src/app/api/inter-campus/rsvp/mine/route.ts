import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import {
  InterCampusRsvpError,
  listMyInterCampusInvites,
  respondRsvpForUser,
} from "@/lib/super-admin/inter-campus-rsvp";

export const dynamic = "force-dynamic";

const RespondSchema = z.object({
  groupRef: z.string().trim().min(1).max(128).refine(isSafeId, "Invalid invitation reference."),
  decision: z.enum(["ACCEPT", "DECLINE"]),
});

/** GET /api/inter-campus/rsvp/mine → session-bound list of open inter-campus invitations. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const invites = await listMyInterCampusInvites(session.userId, session.role).catch(() => []);
  return NextResponse.json({ success: true, invites }, { headers: { "Cache-Control": "no-store" } });
}

/** POST /api/inter-campus/rsvp/mine → session-bound Accept / Decline from My Commute. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = RespondSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });

  try {
    const res = await respondRsvpForUser(session.userId, session.role, parsed.data.groupRef, parsed.data.decision);
    return NextResponse.json({ success: true, ...res }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const msg = e instanceof InterCampusRsvpError ? e.message : "Could not record your response.";
    const status = e instanceof InterCampusRsvpError ? e.status : 500;
    const code = e instanceof InterCampusRsvpError ? e.code : undefined;
    return NextResponse.json({ success: false, code, error: msg }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
