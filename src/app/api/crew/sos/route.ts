import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { waitUntil } from "@vercel/functions";
import { canActOnTrip } from "@/lib/crew/duty";
import { notifyUsers } from "@/lib/notifications/notify";
import { ringUsers } from "@/lib/push/ring";

export const dynamic = "force-dynamic";
// Emergencies ring again for up to a minute after the response (src/lib/push/ring.ts).
export const maxDuration = 90;

const TYPES = {
  BREAKDOWN: { issue_type: "BREAKDOWN", severity: "HIGH", label: "Bus breakdown" },
  TRAFFIC: { issue_type: "DELAY", severity: "MEDIUM", label: "Traffic / route blocked" },
  MEDICAL: { issue_type: "EMERGENCY", severity: "CRITICAL", label: "Medical emergency / accident" },
} as const;

const Body = z.object({
  tripId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  type: z.enum(["BREAKDOWN", "TRAFFIC", "MEDICAL"]),
  note: z.string().max(500).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

/** POST /api/crew/sos — driver or conductor reports an incident on their trip to the transport office. */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const { tripId, type, note, latitude, longitude } = parsed.data;

  const allowed = (await canActOnTrip(session, tripId, "driver")) || (await canActOnTrip(session, tripId, "conductor"));
  if (!allowed) return NextResponse.json({ success: false, error: "This trip is not assigned to you." }, { status: 403 });

  const { data: trip } = await supabaseAdmin.from("trips").select("bus_id, buses(bus_number)").eq("id", tripId).maybeSingle();
  const kind = TYPES[type];
  const issueId = `iss_${crypto.randomUUID().replace(/-/g, "")}`;
  const { error } = await supabaseAdmin.from("vehicle_issues").insert({
    id: issueId,
    bus_id: trip?.bus_id ?? null,
    reported_by: session.userId,
    issue_type: kind.issue_type,
    severity: kind.severity,
    description: [kind.label, note].filter(Boolean).join(" — "),
    status: "OPEN",
    latitude: latitude ?? null,
    longitude: longitude ?? null,
    reported_at: new Date().toISOString(),
  });
  if (error) return NextResponse.json({ success: false, error: "Could not send the report." }, { status: 500 });
  // Tell the transport office (before, the report was only stored). Medical and breakdown ring like a call;
  // traffic is a normal notification.
  waitUntil(
    (async () => {
      const { data: managers } = await supabaseAdmin.from("users").select("id").in("role", ["admin", "transport_admin", "transport_manager"]);
      const ids = (managers || []).map((m) => m.id).filter((id) => id !== session.userId);
      if (!ids.length) return;
      const busNo = (trip as { buses?: { bus_number?: number } | null } | null)?.buses?.bus_number;
      const where = latitude != null && longitude != null ? ` https://maps.google.com/?q=${latitude},${longitude}` : "";
      const who = session.fullName || "Crew";
      const message = `${who}${busNo != null ? ` (Bus ${busNo})` : ""}: ${kind.label}${note ? ` — ${note}` : ""}.${where}`;
      const input = { title: type === "TRAFFIC" ? "Bus delayed" : "🚨 Crew SOS", message, url: "/transport-manager/security", type: "SOS" };
      if (type === "TRAFFIC") await notifyUsers(ids, input);
      else await ringUsers(ids, { ...input, tag: `sos-${issueId}`, push: { data: { kind: "SOS" } } });
    })().catch(() => console.warn("[crew/sos] notify failed"))
  );
  return NextResponse.json({ success: true });
}
