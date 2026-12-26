import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { resolveActingStudentId } from "@/lib/security/actor";
import { cancelClaim, linkStatus, openClaim } from "@/lib/rfid-reader/self-link";

export const dynamic = "force-dynamic";

/**
 * Student links a new RFID card to themselves (docs/DEVICE_SETUP_SPLIT.md "Student self-link API"). The student
 * comes from the session only.
 *   GET    → { eligible: false } | { eligible: true, busNumber, claim: null | { state, expiresAt, reason? } }
 *   POST   → { ok: true, busNumber, expiresAt } | 403 NOT_ELIGIBLE | 409 BUS_BUSY | 429 RATE_LIMITED
 *   DELETE → { ok: true, cancelled } (cancels the open claim)
 */
const NO_STORE = { "Cache-Control": "no-store" };

async function ownStudent(req: NextRequest): Promise<{ ok: true; studentId: string } | { ok: false; res: NextResponse }> {
  const session = await getSessionFromRequest(req);
  if (!session) return { ok: false, res: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  if (String(session.role).toLowerCase() !== "student") return { ok: false, res: NextResponse.json({ error: "Students only." }, { status: 403 }) };
  const { studentId } = await resolveActingStudentId(session, null);
  if (!studentId) return { ok: false, res: NextResponse.json({ error: "No student profile for this account." }, { status: 404 }) };
  return { ok: true, studentId };
}

export async function GET(req: NextRequest) {
  const who = await ownStudent(req);
  if (!who.ok) return who.res;
  return NextResponse.json(await linkStatus(who.studentId), { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const who = await ownStudent(req);
  if (!who.ok) return who.res;
  const r = await openClaim(who.studentId);
  if (r.ok) return NextResponse.json(r, { headers: NO_STORE });
  return NextResponse.json({ error: r.error, code: r.code }, { status: r.status, headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  const who = await ownStudent(req);
  if (!who.ok) return who.res;
  return NextResponse.json({ ok: true, cancelled: await cancelClaim(who.studentId) }, { headers: NO_STORE });
}
