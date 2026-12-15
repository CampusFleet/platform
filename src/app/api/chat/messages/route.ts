import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getConversationMessages, sendChatMessage, updateChatMessage, deleteChatMessage } from "@/lib/chat/store";
import { chatSession, displayName, requireConversation, requireMessageAccess } from "@/lib/chat/access";
import { cleanLocation, mapsUrl } from "@/lib/chat/location";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const conversationId = req.nextUrl.searchParams.get("conversationId");
  const denied = await requireConversation(auth.session, conversationId);
  if (denied) return denied;
  try {
    const messages = await getConversationMessages(conversationId!);
    // "Mine" from the session, so two people with the same name are never mixed up.
    return NextResponse.json({ success: true, messages: messages.map((m) => ({ ...m, mine: m.senderId === auth.session.userId })) });
  } catch (e) {
    console.error("[chat] list:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load messages." }, { status: 500 });
  }
}

const PollInput = z.object({
  question: z.string().trim().min(1).max(200),
  options: z.array(z.object({ id: z.string().max(40), text: z.string().trim().min(1).max(100), votes: z.number().optional(), voterIds: z.array(z.string()).optional() })).min(2).max(10),
  allowMultiple: z.boolean().optional(),
});
const SendInput = z.object({
  conversationId: z.string().min(1).max(128),
  text: z.string().max(4000).optional(),
  poll: PollInput.optional(),
  /** Share a place (the sender's current position), shown as a map that opens in Maps. */
  location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100000).optional() }).optional(),
  replyTo: z.object({ id: z.string().max(128), senderName: z.string().max(100), text: z.string().max(300) }).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const parsed = SendInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success || (!parsed.data.text?.trim() && !parsed.data.poll && !parsed.data.location)) {
    return NextResponse.json({ success: false, error: "Write a message or create a poll." }, { status: 400 });
  }
  const location = parsed.data.location ? cleanLocation(parsed.data.location) : null;
  if (parsed.data.location && !location) return NextResponse.json({ success: false, error: "That location is not valid." }, { status: 400 });
  const denied = await requireConversation(auth.session, parsed.data.conversationId);
  if (denied) return denied;
  const { conversationId, text, poll, replyTo } = parsed.data;
  const message = await sendChatMessage({
    conversationId,
    senderId: auth.session.userId,
    senderName: displayName(auth.session),
    senderRole: auth.session.role,
    text: location ? "📍 Location" : text?.trim() || (poll ? `📊 ${poll.question}` : ""),
    attachments: location ? [{ type: "location", url: mapsUrl(location), name: "Location", ...location }] : undefined,
    poll: poll ? { ...poll, options: poll.options.map((o) => ({ id: o.id, text: o.text, votes: 0, voterIds: [] })), totalVotes: 0, closed: false } as any : undefined,
    replyTo,
  });
  if (!message) return NextResponse.json({ success: false, error: "Could not send the message." }, { status: 500 });
  return NextResponse.json({ success: true, message: { ...message, mine: true } });
}

export async function PATCH(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => ({}));
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 4000) : "";
  if (!text) return NextResponse.json({ success: false, error: "text is required." }, { status: 400 });
  const denied = await requireMessageAccess(auth.session, body.messageId);
  if (denied) return denied;
  // Only the sender's own message is updated (filter inside updateChatMessage).
  return NextResponse.json({ success: await updateChatMessage(body.messageId, text, auth.session.userId) });
}

export async function DELETE(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const messageId = req.nextUrl.searchParams.get("messageId");
  const denied = await requireMessageAccess(auth.session, messageId);
  if (denied) return denied;
  return NextResponse.json({ success: await deleteChatMessage(messageId!, auth.session.userId) });
}
