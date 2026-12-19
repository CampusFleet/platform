import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { cacheGet, cacheSet } from "@/lib/redis";
import { InterCampusRsvpError, respondRsvpByToken } from "@/lib/super-admin/inter-campus-rsvp";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  token: z.string().trim().min(20).max(128),
  decision: z.enum(["ACCEPT", "DECLINE"]),
});

/**
 * POST /api/inter-campus/rsvp
 * Public token-authenticated endpoint invoked ONLY by explicit button click on /inter-campus/rsvp.
 * GET is intentionally not implemented here so mail link scanners can never mutate RSVP state.
 */
export async function POST(req: NextRequest) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0]?.trim() || "unknown";
  const rlKey = `rl:ic-rsvp:${ip}:${Math.floor(Date.now() / 60_000)}`;
  const count = Number((await cacheGet<number>(rlKey).catch(() => 0)) || 0);
  if (count >= 10) {
    return NextResponse.json({ success: false, error: "Too many attempts. Please wait a minute and try again." }, { status: 429 });
  }
  await cacheSet(rlKey, count + 1, 90, false).catch(() => false);

  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid RSVP request." }, { status: 400 });
  }

  try {
    const result = await respondRsvpByToken(parsed.data.token, parsed.data.decision);
    return NextResponse.json(
      { success: true, ...result },
      { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } }
    );
  } catch (e) {
    const msg = e instanceof InterCampusRsvpError ? e.message : "Could not record your response.";
    const status = e instanceof InterCampusRsvpError ? e.status : 500;
    const code = e instanceof InterCampusRsvpError ? e.code : undefined;
    return NextResponse.json({ success: false, code, error: msg }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
