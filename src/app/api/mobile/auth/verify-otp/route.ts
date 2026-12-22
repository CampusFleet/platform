import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { findOrCreateUser } from "@/lib/account-service";
import { redis } from "@/lib/redis";
import { issueMobileSession } from "@/lib/mobile/auth";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  email: z.string().trim().email(),
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits."),
  deviceLabel: z.string().trim().max(120).optional(),
});

function hashEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/**
 * POST /api/mobile/auth/verify-otp
 * Verifies the 6-digit email OTP (sent via /api/auth/send-otp) and issues a mobile
 * access JWT + rotating 30-day refresh token.
 */
export async function POST(req: NextRequest) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid input." }, { status: 400 });
  }
  const email = parsed.data.email.toLowerCase();
  const inputHash = crypto.createHash("sha256").update(parsed.data.otp).digest("hex");

  // Distributed brute-force guard (5 attempts per 10 min per email)
  if (redis) {
    try {
      const rlKey = `mobile_otp_rl:${email}`;
      const count = await redis.incr(rlKey);
      if (count === 1) await redis.expire(rlKey, 600);
      if (count > 5) {
        return NextResponse.json({ success: false, error: "Too many attempts. Wait 10 minutes or request a new code." }, { status: 429 });
      }
    } catch {
      /* fail open on Redis blip; DB attempts check still applies */
    }
  }

  let valid = false;
  if (redis) {
    try {
      const cachedRaw = await redis.get(`auth_otp:${email}`);
      if (cachedRaw) {
        const cached = typeof cachedRaw === "string" ? JSON.parse(cachedRaw) : cachedRaw;
        if (cached?.codeHash && hashEqual(inputHash, String(cached.codeHash))) {
          valid = true;
          await redis.del(`auth_otp:${email}`);
        }
      }
    } catch {
      /* fall through to DB */
    }
  }

  if (!valid) {
    const { data: otpRow } = await supabaseAdmin
      .from("auth_otps")
      .select("id, code_hash, expires_at, attempts, max_attempts")
      .eq("email", email)
      .eq("used", false)
      .order("created_at", { ascending: false })
      .maybeSingle();
    if (otpRow) {
      const attempts = otpRow.attempts || 0;
      const maxAttempts = otpRow.max_attempts || 5;
      if (attempts < maxAttempts && new Date(otpRow.expires_at) >= new Date()) {
        if (hashEqual(inputHash, String(otpRow.code_hash || ""))) {
          valid = true;
          await supabaseAdmin.from("auth_otps").update({ used: true }).eq("id", otpRow.id);
        } else {
          await supabaseAdmin.from("auth_otps").update({ attempts: attempts + 1 }).eq("id", otpRow.id);
        }
      }
    }
  }

  if (!valid) {
    return NextResponse.json({ success: false, error: "Invalid or expired verification code." }, { status: 401 });
  }
  if (redis) {
    await redis.del(`mobile_otp_rl:${email}`).catch(() => {});
  }

  try {
    const { user } = await findOrCreateUser({ email, provider: "email_otp" });
    const session = await issueMobileSession(user, parsed.data.deviceLabel);
    return NextResponse.json({ success: true, ...session }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[mobile/verify-otp]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Sign-in is temporarily unavailable. Try again shortly." }, { status: 503 });
  }
}
