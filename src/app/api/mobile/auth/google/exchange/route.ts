import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { redis } from "@/lib/redis";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { issueMobileSession } from "@/lib/mobile/auth";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  code: z.string().trim().min(32).max(128),
  deviceLabel: z.string().trim().max(120).optional(),
});

/**
 * POST /api/mobile/auth/google/exchange
 * Atomically consumes a single-use 60-second code created by GET /api/auth/google/callback
 * (when started with ?mode=mobile) and issues a mobile access JWT + rotating 30-day refresh token.
 */
export async function POST(req: NextRequest) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid Google sign-in code." }, { status: 400 });
  }
  if (!redis) {
    return NextResponse.json({ success: false, error: "Sign-in is temporarily unavailable. Use email OTP." }, { status: 503 });
  }

  const key = `mobile:oauth:${parsed.data.code}`;
  let userId: string | null = null;
  try {
    const consumed = await redis.getdel<string>(key);
    userId = consumed ? String(consumed) : null;
  } catch {
    return NextResponse.json({ success: false, error: "Could not verify Google sign-in. Try again." }, { status: 503 });
  }

  if (!userId) {
    return NextResponse.json(
      { success: false, error: "Google sign-in link expired or was already used. Please try again." },
      { status: 401 }
    );
  }

  const { data: user, error } = await supabaseAdmin
    .from("users")
    .select("id, email, full_name, role, campus_id, photo_url")
    .eq("id", userId)
    .maybeSingle();

  if (error || !user) {
    return NextResponse.json({ success: false, error: "Account not found. Try signing in again." }, { status: 401 });
  }

  try {
    const session = await issueMobileSession(user, parsed.data.deviceLabel);
    return NextResponse.json({ success: true, ...session }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[mobile/google/exchange]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Sign-in is temporarily unavailable. Try again shortly." }, { status: 503 });
  }
}
