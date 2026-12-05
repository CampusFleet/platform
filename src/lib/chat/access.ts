import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, type SessionPayload } from "@/lib/jwt";
import { canAccessConversation, getMessageConversationId } from "@/lib/chat-mongodb";

/**
 * Chat route guards. Identity always comes from the session (never from the request body), and every
 * read or write is checked against the user's own conversation list (same rules as the sidebar).
 */
export async function chatSession(req: NextRequest): Promise<{ session: SessionPayload } | { error: NextResponse }> {
  const session = await getSessionFromRequest(req);
  if (!session) return { error: NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 }) };
  return { session };
}

export async function requireConversation(session: SessionPayload, conversationId: string | null | undefined) {
  if (!conversationId || typeof conversationId !== "string" || conversationId.length > 128) {
    return NextResponse.json({ success: false, error: "conversationId is required." }, { status: 400 });
  }
  if (!(await canAccessConversation(session.userId, session.role, conversationId))) {
    return NextResponse.json({ success: false, error: "You are not a member of this chat." }, { status: 403 });
  }
  return null;
}

export async function requireMessageAccess(session: SessionPayload, messageId: string | null | undefined) {
  if (!messageId || typeof messageId !== "string" || messageId.length > 128) {
    return NextResponse.json({ success: false, error: "messageId is required." }, { status: 400 });
  }
  const conv = await getMessageConversationId(messageId);
  if (!conv) return NextResponse.json({ success: false, error: "Message not found." }, { status: 404 });
  return requireConversation(session, conv);
}

export const displayName = (s: SessionPayload) => s.fullName || s.email?.split("@")[0] || "User";
