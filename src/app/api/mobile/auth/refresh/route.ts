import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { rotateRefreshToken } from "@/lib/mobile/auth";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  refreshToken: z.string().trim().min(16).max(256),
  deviceLabel: z.string().trim().max(120).optional(),
});

/**
 * POST /api/mobile/auth/refresh
 * Atomically rotates a valid refresh token and returns a fresh access JWT + refresh token.
 */
export async function POST(req: NextRequest) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "refreshToken required." }, { status: 400 });
  }
  const rotated = await rotateRefreshToken(parsed.data.refreshToken, parsed.data.deviceLabel);
  if (!rotated) {
    return NextResponse.json({ success: false, error: "Session expired. Sign in again." }, { status: 401 });
  }
  return NextResponse.json({ success: true, ...rotated }, { headers: { "cache-control": "no-store" } });
}
