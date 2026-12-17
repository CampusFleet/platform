import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { readEvidence } from "@/lib/gate/evidence";
import { isSafeId } from "@/lib/security/safe-id";
import { portraitKeyFromUrl } from "@/lib/students/portrait";
import { chatSession } from "@/lib/chat/access";
import { canAccessConversation } from "@/lib/chat/store";
export const dynamic = "force-dynamic";
const HEADERS = { "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" };
/**
 * GET /api/chat/avatar/:userId?c=<conversationId> → the profile photo of someone who wrote in a chat.
 * Shown only to people in that chat, and only for someone who has a message in it (as in WhatsApp groups:
 * you see the photos of people you chat with). Photo: the account photo, else the student's pass photo
 * (private storage or an old inline data URL). 404 → the app shows initials.
 */
export async function GET(req: NextRequest, { params }: { params: { userId: string } }) {
  const auth = await chatSession(req);
  if ("error" in auth) return new NextResponse(null, { status: 401 });
  const { session } = auth;
  const userId = params.userId;
  const conv = req.nextUrl.searchParams.get("c") || "";
  if (!isSafeId(userId) || !isSafeId(conv)) return new NextResponse(null, { status: 400 });
  if (userId !== session.userId) {
    if (!(await canAccessConversation(session.userId, session.role, conv))) return new NextResponse(null, { status: 403 });
    const { data: wrote } = await supabaseAdmin.from("chat_messages").select("id").eq("conversation_id", conv).eq("sender_id", userId).limit(1).maybeSingle();
    if (!wrote) return new NextResponse(null, { status: 404 });
  }
  const [{ data: user }, { data: student }] = await Promise.all([
    supabaseAdmin.from("users").select("photo_url").eq("id", userId).maybeSingle(),
    supabaseAdmin.from("students_full").select("id, photo_url").eq("user_id", userId).limit(1).maybeSingle(),
  ]);
  for (const url of [user?.photo_url, student?.photo_url]) {
    if (!url) continue;
    const inline = url.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (inline) return new NextResponse(new Uint8Array(Buffer.from(inline[2], "base64")), { headers: { "content-type": inline[1], ...HEADERS } });
    const key = portraitKeyFromUrl(url);
    if (key && student?.id && key.startsWith(`portraits/${student.id}`)) {
      const img = await readEvidence(key).catch(() => null);
      if (img) return new NextResponse(new Uint8Array(img), { headers: { "content-type": "image/jpeg", ...HEADERS } });
      continue;
    }
    if (/^https:\/\//.test(url)) return NextResponse.redirect(url, { status: 302, headers: HEADERS });
  }
  return new NextResponse(null, { status: 404 });
}
