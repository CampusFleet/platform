import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { pollMdvr } from "@/lib/mdvr/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET /api/cron/mdvr-poll: called every minute by Supabase pg_cron (migration 20261201), CRON_SECRET bearer. */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  const result = await pollMdvr();
  if (result.errors.length) console.warn("[mdvr-poll]", result.errors.slice(0, 5).join(" | "));
  return NextResponse.json({ success: result.errors.length === 0, ...result });
}
