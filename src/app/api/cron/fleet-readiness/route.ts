import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { watchReadiness } from "@/lib/fleet/readiness-watch";
import { executeDueMerges } from "@/lib/fleet/live-merge-server";
import { combineDueShifts } from "@/lib/fleet/combine-server";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
/**
 * GET /api/cron/fleet-readiness: are the buses for the next hour's runs where those runs start? (fleet plan Task 6,
 * src/lib/fleet/readiness-watch.ts). Called every 5 minutes by pg_cron through pg_net (migration 20270109).
 */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  try {
    const merged = await executeDueMerges().catch(() => 0);
    const combined = await combineDueShifts().catch(() => ({ groups: 0, absorbed: 0 }));
    return NextResponse.json({ success: true, merged, combined, ...(await watchReadiness()) });
  } catch (e) {
    console.error("[fleet-readiness]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Check failed." }, { status: 500 });
  }
}
