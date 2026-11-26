import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { crewsBusToday } from "@/lib/gate/ingest";

export const dynamic = "force-dynamic";

const STAFF = ["admin", "transport_admin", "transport_manager", "driver", "conductor"];

/**
 * GET /api/gate/occupancy?busId= — live automated passenger count (APC) from today's door/cabin decisions
 * reconciled with CIBO alighting in bus_reservations.
 * A rider is onboard when their latest door event today is BOARDED and their reservation hasn't ALIGHTED via CIBO.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !STAFF.includes(session.role)) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  const busId = Number(new URL(req.url).searchParams.get("busId"));
  if (!Number.isFinite(busId) || busId <= 0) return NextResponse.json({ error: "busId required" }, { status: 400 });
  // Crew see only the bus they crew today; managers see any bus.
  if (["driver", "conductor"].includes(session.role) && !(await crewsBusToday(session.userId, busId))) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const istNow = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const dayStart = new Date(`${istNow}T00:00:00+05:30`).toISOString();
  const [{ data, error }, { data: resRows }] = await Promise.all([
    supabaseAdmin
      .from("gate_captures")
      .select("matched_student_id, outcome, captured_at, trip_id")
      .eq("bus_id", busId)
      .eq("status", "DECIDED")
      .gte("captured_at", dayStart)
      .order("captured_at", { ascending: true })
      .limit(2000),
    supabaseAdmin
      .from("bus_reservations")
      .select("student_id, trip_id, status, alighted_at")
      .eq("bus_id", busId)
      .eq("reservation_date", istNow)
      .eq("status", "ALIGHTED"),
  ]);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const ciboAlighted = new Map<string, string | null>();
  for (const r of resRows || []) {
    if (r.student_id) ciboAlighted.set(`${r.student_id}:${r.trip_id || ""}`, r.alighted_at || null);
  }

  const latest = new Map<string, { outcome: string; capturedAt: string; tripId: string | null }>();
  let unregisteredIn = 0;
  let unregisteredOut = 0;
  for (const r of data || []) {
    if (r.matched_student_id && ["BOARDED", "WRONG_BUS", "ALIGHTED", "ROAMING"].includes(r.outcome)) {
      latest.set(r.matched_student_id, { outcome: r.outcome, capturedAt: r.captured_at, tripId: r.trip_id || null });
    }
    if (r.outcome === "UNAUTHORIZED") unregisteredIn++;
    if (r.outcome === "UNKNOWN_DEBOARDER" || r.outcome === "INTRUDER_LEFT") unregisteredOut++;
  }

  let onboard = 0;
  let roaming = 0;
  let alighted = 0;
  for (const [studentId, info] of Array.from(latest.entries())) {
    if (info.outcome === "ALIGHTED") {
      alighted++;
    } else if (info.outcome === "ROAMING") {
      roaming++;
    } else if (info.outcome === "BOARDED" || info.outcome === "WRONG_BUS") {
      const alightedAt =
        ciboAlighted.get(`${studentId}:${info.tripId || ""}`) ??
        ciboAlighted.get(`${studentId}:`);
      if (alightedAt !== undefined && (!alightedAt || new Date(alightedAt).getTime() >= new Date(info.capturedAt).getTime())) {
        alighted++;
      } else {
        onboard++;
      }
    }
  }

  return NextResponse.json(
    {
      busId,
      onboard,
      roaming,
      alighted,
      unregisteredOnboard: Math.max(0, unregisteredIn - unregisteredOut),
      updatedAt: new Date().toISOString(),
    },
    { headers: { "cache-control": "no-store" } }
  );
}
