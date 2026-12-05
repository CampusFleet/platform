import { NextRequest, NextResponse } from "next/server";
import { voteChatMessagePoll } from "@/lib/chat-mongodb";
import { chatSession, requireMessageAccess } from "@/lib/chat/access";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const { messageId, optionId } = await req.json().catch(() => ({}));
  if (typeof optionId !== "string" || !optionId) return NextResponse.json({ success: false, error: "optionId is required." }, { status: 400 });
  const denied = await requireMessageAccess(auth.session, messageId);
  if (denied) return denied;
  const poll = await voteChatMessagePoll(messageId, optionId, auth.session.userId);
  if (!poll) return NextResponse.json({ success: false, error: "Poll not found." }, { status: 404 });
  return NextResponse.json({ success: true, poll });
}
