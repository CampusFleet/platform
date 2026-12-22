import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { revokeRefreshToken } from "@/lib/mobile/auth";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;
const BodySchema = z.object({
  refreshToken: z.string().trim().min(16).max(256).optional(),
  expoPushToken: z.string().trim().min(8).max(256).optional(),
});

/**
 * POST /api/mobile/auth/logout
 * Revokes the device's refresh token and optionally disables its Expo push token.
 */
export async function POST(req: NextRequest) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ success: true });
  }
  if (parsed.data.refreshToken) {
    await revokeRefreshToken(parsed.data.refreshToken).catch(() => {});
  }
  if (parsed.data.expoPushToken) {
    await db
      .from("device_push_tokens")
      .update({ disabled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("expo_push_token", parsed.data.expoPushToken);
  }
  return NextResponse.json({ success: true }, { headers: { "cache-control": "no-store" } });
}
