import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest, type SessionPayload } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import { canAccessConversation, getMessageConversationId } from "@/lib/chat/store";

/**
 * Chat route guards. Identity comes from the session (never from the request body), role comes live
 * from the database (so role/campus changes apply immediately even before the 24 h cookie refreshes),
 * and every read or write is checked against the user's own conversation list.
 */
export async function chatSession(req: NextRequest): Promise<{ session: SessionPayload; liveRole: string } | { error: NextResponse }> {
  const session = await getSessionFromRequest(req);
  if (!session) return { error: NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 }) };
  const liveRole = await currentRoleOf(session.userId, session.role);
  return { session: { ...session, role: liveRole }, liveRole };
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
