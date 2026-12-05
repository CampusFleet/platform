import { NextRequest, NextResponse } from "next/server";
import { getChatUserSettings, updateChatUserSettings } from "@/lib/chat-mongodb";
import { chatSession, displayName } from "@/lib/chat/access";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  return NextResponse.json({ success: true, settings: await getChatUserSettings(auth.session.userId, displayName(auth.session)) });
}

export async function PUT(req: NextRequest) {
  const auth = await chatSession(req);
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ success: false, error: "Invalid settings." }, { status: 400 });
  // updateChatUserSettings keeps only the allowed fields (never userId).
  return NextResponse.json({ success: await updateChatUserSettings(auth.session.userId, body) });
}
