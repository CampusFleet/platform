import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { canReadEngineering } from "@/lib/security/engineering";
import { listCardStudents } from "@/lib/rfid-reader/cards";

export const dynamic = "force-dynamic";

const Query = z.object({
  q: z.string().max(80).optional(),
  withCard: z.enum(["1", "true"]).optional(),
  limit: z.coerce.number().int().min(1).max(3000).optional(),
});

/**
 * GET /api/telematics/rfid/students?q=&withCard=1&limit= — students of the caller's campus (and students without a
 * campus yet) with their card number, for giving out RFID cards. Engineering roles only (engineer portal, Staff app).
 * → { students: [{ id, fullName, studentIdCode, className, department, email, rfidCardId, transportAccessSuspended, selfLinkedAt }], truncated }
 * `selfLinkedAt` (ISO or null): the student linked their current card themselves (audit RFID_CARD_SELF_LINKED).
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  if (!canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = Query.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  try {
    const r = await listCardStudents(session, { q: parsed.data.q, withCard: Boolean(parsed.data.withCard), limit: parsed.data.limit });
    return NextResponse.json({ success: true, ...r }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("[api/telematics/rfid/students]", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not load the students." }, { status: 500 });
  }
}
