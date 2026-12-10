import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { pollMdvr } from "@/lib/mdvr/sync";
import { runRollCallTick } from "@/lib/boarding/roll-call";
export const dynamic = "force-dynamic";
export const maxDuration = 120;
/**
 * GET /api/cron/mdvr-poll: called every minute by Supabase pg_cron (migration 20261201), CRON_SECRET bearer.
 * Runs the recorder poll and the roll-call tick side by side (the roll call does not need a recorder).
 */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  const [mdvr, roll] = await Promise.allSettled([pollMdvr(), runRollCallTick()]);
  const result =
    mdvr.status === "fulfilled"
      ? mdvr.value
      : { configured: true, buses: 0, positions: 0, alarms: 0, headcounts: 0, errors: [`poll: ${(mdvr.reason as Error)?.message}`] };
  const rollCalls =
    roll.status === "fulfilled" ? roll.value : { started: 0, reminded: 0, closed: 0, errors: [`roll call: ${(roll.reason as Error)?.message}`] };
  if (result.errors.length) console.warn("[mdvr-poll]", result.errors.slice(0, 5).join(" | "));
  if (rollCalls.errors.length) console.warn("[roll-call tick]", rollCalls.errors.slice(0, 5).join(" | "));
  return NextResponse.json({ success: result.errors.length === 0 && rollCalls.errors.length === 0, ...result, rollCalls });
}
