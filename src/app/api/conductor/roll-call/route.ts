import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isSafeId } from "@/lib/security/safe-id";
import { actorFromSession, rollCallTripAccess } from "@/lib/boarding/roll-call-access";
import { closeRollCall, getRollCallTally, isRollCallError, remindRollCall, startRollCall } from "@/lib/boarding/roll-call";

export const dynamic = "force-dynamic";
// Roll call rings again for up to a minute after the response (src/lib/push/ring.ts).
export const maxDuration = 90;

const TripId = z.string().refine(isSafeId);
const Body = z.object({ tripId: TripId, action: z.enum(["start", "remind", "close"]) });

/** GET /api/conductor/roll-call?tripId= : tally of the trip's current (or last) roll call. Crew of that bus today, or managers. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const tripId = TripId.safeParse(req.nextUrl.searchParams.get("tripId"));
  if (!tripId.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const access = await rollCallTripAccess(session, tripId.data);
  if (!access.ok) return NextResponse.json({ success: false, error: access.error }, { status: access.status });
  try {
    return NextResponse.json({ success: true, tally: await getRollCallTally(tripId.data) });
  } catch (e) {
    console.error("[roll-call] tally:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the roll call." }, { status: 500 });
  }
}

/** POST /api/conductor/roll-call { tripId, action: start | remind | close } */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { tripId, action } = body.data;
  const access = await rollCallTripAccess(session, tripId);
  if (!access.ok) return NextResponse.json({ success: false, error: access.error }, { status: access.status });
  const actor = actorFromSession(session);
  try {
    let message: string;
    if (action === "start") {
      const r = await startRollCall(tripId, actor);
      message = r.created ? `Roll call sent to ${r.recipients - r.preAnswered} students.` : "A roll call is already open.";
    } else if (action === "remind") {
      const r = await remindRollCall(tripId, actor);
      message = `Reminder sent to ${r.reminded} students.`;
    } else {
      const r = await closeRollCall(tripId, actor);
      message = r ? "Roll call closed." : "No roll call was open.";
    }
    return NextResponse.json({ success: true, message, tally: await getRollCallTally(tripId) });
  } catch (e) {
    if (isRollCallError(e)) return NextResponse.json({ success: false, error: e.message, code: e.code }, { status: e.status });
    console.error("[roll-call] action:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not update the roll call." }, { status: 500 });
  }
}
