import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCron } from "@/lib/security/cron-auth";
import { runFuelDaily } from "@/lib/fuel/daily-server";
import { FuelDailyQuery } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
/**
 * GET /api/cron/fuel-daily[?day=YYYY-MM-DD]: Supabase pg_cron at 00:30 IST (migration 20270130), CRON_SECRET bearer.
 * Yesterday's per-bus fuel totals (bus_fuel_days) and the 400-day purge of bus_fuel_readings. `day` re-runs one day.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  const p = FuelDailyQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ success: false, error: "Use day=YYYY-MM-DD." }, { status: 400 });
  const result = await runFuelDaily(p.data.day);
  if (result.errors.length) console.warn("[fuel-daily]", result.errors.slice(0, 5).join(" | "));
  return NextResponse.json({ success: result.errors.length === 0, ...result });
}
