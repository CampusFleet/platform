import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { engineeringWriteDenied } from "@/lib/security/engineering";
import { isSafeEntityId } from "@/lib/security/safe-id";
import { assignCard } from "@/lib/rfid-reader/cards";

export const dynamic = "force-dynamic";

const Body = z.object({
  studentId: z.string().min(1).max(80),
  rfidCardId: z.string().max(40).nullable(),
  studentIdCode: z.string().max(40).optional(),
  forceReassign: z.boolean().optional(),
});

/**
 * POST /api/telematics/rfid/map — give a student an RFID card, move a card to another student, or take it back.
 * Body: { studentId, rfidCardId (null = take back), studentIdCode?, forceReassign? }
 * Students of the caller's campus only. Transport engineers; transport admins / managers only while their campus has
 * no engineer (src/lib/security/engineering.ts). A card held by someone else → 409 { conflict: true, message, existingHolder }.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Not authenticated" }, { status: 401 });
  const denied = await engineeringWriteDenied(session, ["transport_admin", "transport_manager"]);
  if (denied) return NextResponse.json({ success: false, error: denied }, { status: 403 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success || !isSafeEntityId(parsed.data.studentId)) return NextResponse.json({ success: false, error: "Pick a student and a card." }, { status: 400 });
  try {
    const r = await assignCard(session, parsed.data);
    if (r.ok) return NextResponse.json({ success: true, message: r.message, student: r.student });
    if ("conflict" in r) return NextResponse.json({ success: false, conflict: true, message: r.message, error: r.message, existingHolder: r.existingHolder }, { status: 409 });
    return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status });
  } catch (err) {
    console.error("[api/telematics/rfid/map]", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not save the card." }, { status: 500 });
  }
}
