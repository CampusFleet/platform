import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { actorFromSession } from "@/lib/audit/log";
import { isCmsv6Configured, isCmsv6Error } from "@/lib/mdvr/cmsv6";
import { discoverDevices, linkDevice } from "@/lib/mdvr/sync";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";

export const dynamic = "force-dynamic";

/** GET: Lagaam recorders with link / suggestion. POST { deviceId, busId }: link a recorder to a bus. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  if (!isCmsv6Configured()) return NextResponse.json({ success: true, configured: false, devices: [] });
  try {
    return NextResponse.json({ success: true, configured: true, devices: await discoverDevices() }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (!isCmsv6Error(e)) console.error("[mdvr/devices]", e);
    const msg = isCmsv6Error(e) ? e.message : `Recorder list failed: ${(e as Error).message || "unknown error"}`;
    return NextResponse.json({ success: false, configured: true, error: msg }, { status: 502 });
  }
}

const Link = z.object({ deviceId: z.string().min(3).max(40).regex(/^[A-Za-z0-9_-]+$/), busId: z.number().int().positive() });

export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const denied = await engineeringWriteDenied(session, ["admin", "transport_admin", "transport_manager"]);
  if (!session || denied) return NextResponse.json({ success: false, error: denied || "Forbidden." }, { status: 403 });
  const parsed = Link.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Send deviceId and busId." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, parsed.data.busId);
  if (outOfScope) return outOfScope;
  try {
    await linkDevice(parsed.data.deviceId, parsed.data.busId, actorFromSession(session));
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ success: false, error: (e as Error).message }, { status: 500 });
  }
}
