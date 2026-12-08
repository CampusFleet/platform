import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isPushConfigured } from "@/lib/push/send";
import {
  PushSubscriptionSchema,
  UnsubscribeSchema,
  isPushStoreMissing,
  removeSubscription,
  saveSubscription,
} from "@/lib/push/subscriptions";

export const dynamic = "force-dynamic";

const unauthorized = () => NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
const invalid = () => NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
const unavailable = () =>
  NextResponse.json({ success: false, error: "Phone notifications are not set up yet." }, { status: 503 });

async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** Save this browser's push subscription for the signed-in user. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session?.userId) return unauthorized();
  const body = PushSubscriptionSchema.safeParse(await readJson(req));
  if (!body.success) return invalid();
  if (!isPushConfigured()) return unavailable();
  try {
    await saveSubscription(session.userId, body.data, req.headers.get("user-agent"));
    return NextResponse.json({ success: true });
  } catch (e) {
    if (isPushStoreMissing(e)) return unavailable();
    console.error("[push/subscribe] save failed");
    return NextResponse.json({ success: false, error: "Could not turn on notifications. Try again." }, { status: 500 });
  }
}

/** Remove one of the caller's own subscriptions. */
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session?.userId) return unauthorized();
  const body = UnsubscribeSchema.safeParse(await readJson(req));
  if (!body.success) return invalid();
  try {
    await removeSubscription(session.userId, body.data.endpoint);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (isPushStoreMissing(e)) return NextResponse.json({ success: true });
    console.error("[push/subscribe] delete failed");
    return NextResponse.json({ success: false, error: "Could not turn off notifications. Try again." }, { status: 500 });
  }
}
