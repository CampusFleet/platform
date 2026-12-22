import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getCampusFleet } from "@/lib/security/campus-scope";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { alarmName, classifyAlarm } from "@/lib/mdvr/alarm-types";

export const dynamic = "force-dynamic";

const db = supabaseAdmin as any;

/**
 * GET /api/transport-manager/mdvr-alarms?status=&kind=&includeInfo=0&busId=&limit=
 * Returns Lagaam recorder alarms stored in mdvr_alarms, enriched with plain names and severity.
 * Hides informational noise (ACC on/off, online/offline, "ended", custom heartbeats) unless includeInfo=1.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) {
    return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const kindFilter = sp.get("kind"); // "critical" | "normal" | "informational"
  const includeInfo = sp.get("includeInfo") === "1";
  const busIdRaw = sp.get("busId");
  const limit = Math.min(300, Math.max(1, Number(sp.get("limit") || 150) || 150));

  let q = db
    .from("mdvr_alarms")
    .select("guid, bus_id, alarm_type, description, alarm_at, latitude, longitude, created_at, status, resolution_kind, resolution_notes, resolved_by, resolved_at")
    .order("alarm_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(includeInfo || kindFilter === "informational" ? limit : 500);

  if (status && ["OPEN", "ACKNOWLEDGED", "RESOLVED"].includes(status)) q = q.eq("status", status);
  if (busIdRaw) {
    const busId = Number(busIdRaw);
    if (!Number.isInteger(busId) || busId <= 0) {
      return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
    }
    q = q.eq("bus_id", busId);
  }

  const [fleet, { data, error }] = await Promise.all([getCampusFleet(session), q]);
  if (error) {
    return NextResponse.json({ success: false, error: "Could not load Lagaam alarms." }, { status: 500 });
  }

  const filtered = ((data || []) as any[])
    .filter((r) => fleet.busOk(r.bus_id != null ? Number(r.bus_id) : null))
    .map((r) => {
      const alarmType = Number(r.alarm_type) || 0;
      const kind = classifyAlarm(alarmType);
      const name = alarmName(alarmType);
      return { r, alarmType, kind, name };
    })
    .filter(({ kind }) => {
      if (kindFilter && ["critical", "normal", "informational"].includes(kindFilter)) return kind === kindFilter;
      if (!includeInfo && kind === "informational") return false;
      return true;
    })
    .slice(0, limit);

  const busIds = Array.from(new Set(filtered.map(({ r }) => Number(r.bus_id)).filter((n) => Number.isInteger(n) && n > 0)));
  const busesRes = busIds.length
    ? await supabaseAdmin.from("buses").select("id, bus_number, registration_no").in("id", busIds)
    : { data: [] as { id: number; bus_number: number | null; registration_no: string | null }[] };
  const busMap = new Map<number, { busNumber: number | null; registrationNo: string | null }>();
  for (const b of busesRes.data || []) {
    busMap.set(Number(b.id), { busNumber: b.bus_number ?? null, registrationNo: b.registration_no ?? null });
  }

  const alarms = filtered.map(({ r, alarmType, kind, name }) => {
    const bus = r.bus_id != null ? busMap.get(Number(r.bus_id)) : undefined;
    return {
      guid: String(r.guid),
      busId: r.bus_id != null ? Number(r.bus_id) : null,
      busNumber: bus?.busNumber ?? null,
      registrationNo: bus?.registrationNo ?? null,
      alarmType,
      name,
      kind,
      alarmAt: r.alarm_at ?? r.created_at,
      latitude: r.latitude ?? null,
      longitude: r.longitude ?? null,
      status: r.status ?? "OPEN",
      resolutionKind: r.resolution_kind ?? null,
      resolutionNotes: r.resolution_notes ?? null,
      resolvedBy: r.resolved_by ?? null,
      resolvedAt: r.resolved_at ?? null,
    };
  });

  return NextResponse.json({ success: true, alarms }, { headers: { "cache-control": "no-store" } });
}
