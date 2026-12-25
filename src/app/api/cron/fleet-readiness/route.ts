import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { watchReadiness } from "@/lib/fleet/readiness-watch";
import { executeDueMerges } from "@/lib/fleet/live-merge-server";
import { combineDueShifts } from "@/lib/fleet/combine-server";
import { decideDueStandbys } from "@/lib/fleet/standby-server";
import {
  drainNotificationEmailOutbox,
  optimizeDueInterCampusTrips,
  sendInterCampusRsvpReminders,
} from "@/lib/super-admin/inter-campus-rsvp";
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
    // Standby buses first (chart lock: called in or released), then outgoing runs are combined.
    const standby = await decideDueStandbys().catch(() => ({ called: 0, released: 0, cancelled: 0 }));
    const combined = await combineDueShifts().catch(() => ({ groups: 0, absorbed: 0 }));
    const icReminders = await sendInterCampusRsvpReminders().catch(() => ({ remindedGroups: 0 }));
    const icOptimized = await optimizeDueInterCampusTrips().catch(() => ({ optimized: 0, autoCancelled: 0, rightSized: 0 }));
    const emails = await drainNotificationEmailOutbox().catch(() => ({ sent: 0, failed: 0, retried: 0 }));
    return NextResponse.json({ success: true, merged, standby, combined, icReminders, icOptimized, emails, ...(await watchReadiness()) });
  } catch (e) {
    console.error("[fleet-readiness]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Check failed." }, { status: 500 });
  }
}
