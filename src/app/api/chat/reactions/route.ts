import { NextRequest, NextResponse } from "next/server";
import { toggleMessageReaction } from "@/lib/chat-mongodb";
import { chatSession, requireMessageAccess } from "@/lib/chat/access";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const { messageId, emoji } = await req.json().catch(() => ({}));
  if (typeof emoji !== "string" || !emoji || emoji.length > 16) return NextResponse.json({ success: false, error: "emoji is required." }, { status: 400 });
  const denied = await requireMessageAccess(auth.session, messageId);
  if (denied) return denied;
  return NextResponse.json({ success: await toggleMessageReaction(messageId, emoji, auth.session.userId) });
}
