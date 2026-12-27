import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { readTrustSettings, saveTrustSettings, trustSettingsInput } from "@/lib/trust/staff";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" } as const;
const forbidden = () => NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });

/** GET → TrustSettings of the own campus (transport admin and transport manager). docs/STUDENT_TRUST.md */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !["transport_admin", "transport_manager"].includes(session.role)) return forbidden();
  const r = await readTrustSettings(session);
  if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
  return NextResponse.json(r.settings, { headers: NO_STORE });
}

/** PATCH TrustSettings (transport admin only) → the saved TrustSettings; audit UPDATE_TRUST_SETTINGS. */
export async function PATCH(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== "transport_admin") return forbidden();
  const parsed = trustSettingsInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, code: "BAD_REQUEST", error: "Window 7–365 days, points 0–100 each, and Contact below Watch (at most 100)." },
      { status: 400, headers: NO_STORE }
    );
  }
  try {
    const r = await saveTrustSettings(session, parsed.data);
    if (!r.ok) return NextResponse.json({ success: false, code: r.code, error: r.error }, { status: r.status, headers: NO_STORE });
    return NextResponse.json(r.settings, { headers: NO_STORE });
  } catch (err) {
    console.error("[trust-settings] failed:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not save the settings. Try again." }, { status: 500, headers: NO_STORE });
  }
}
