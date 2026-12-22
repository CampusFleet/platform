import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;
const RegisterSchema = z.object({
  expoPushToken: z.string().trim().regex(/^Expo(nent)?PushToken\[[^\]]+\]$/, "Invalid Expo push token."),
  platform: z.enum(["ios", "android"]),
  deviceLabel: z.string().trim().max(120).optional(),
});
const DeleteSchema = z.object({
  expoPushToken: z.string().trim().min(8).max(256),
});

/**
 * POST /api/mobile/push/register — registers or refreshes the caller's Expo push token (session user only).
 * DELETE /api/mobile/push/register — disables the caller's Expo push token.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });

  const parsed = RegisterSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid token." }, { status: 400 });
  }

  const now = new Date().toISOString();
  const { error } = await db.from("device_push_tokens").upsert(
    {
      user_id: session.userId,
      expo_push_token: parsed.data.expoPushToken,
      platform: parsed.data.platform,
      device_label: parsed.data.deviceLabel || null,
      disabled_at: null,
      updated_at: now,
    },
    { onConflict: "expo_push_token" }
  );
  if (error) {
    return NextResponse.json({ success: false, error: "Could not save push token." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}

export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });

  const parsed = DeleteSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "expoPushToken required." }, { status: 400 });

  await db
    .from("device_push_tokens")
    .update({ disabled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("user_id", session.userId)
    .eq("expo_push_token", parsed.data.expoPushToken);
  return NextResponse.json({ success: true });
}
