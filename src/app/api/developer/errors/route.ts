import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { getErrorDetail, inboxQuery, listErrorGroups, setErrorStatus, statusInput } from "@/lib/errors/inbox";

export const dynamic = "force-dynamic";

const allowed = (role?: string) => role === "developer" || role === "owner";

/**
 * GET ?status=&kind=&q=&days= → error groups. GET ?fp=<fingerprint> → one group with its last 25 events.
 * PATCH { fingerprint, status } → open / fixed / ignored (audit ERROR_STATUS_SET). Developers and the owner.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !allowed(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const fp = req.nextUrl.searchParams.get("fp");
  if (fp) {
    if (!/^[a-z]+-[0-9a-f]{8}$/.test(fp)) return NextResponse.json({ success: false, error: "Invalid error id." }, { status: 400 });
    const detail = await getErrorDetail(fp);
    if (!detail) return NextResponse.json({ success: false, error: "Not found." }, { status: 404 });
    return NextResponse.json({ success: true, ...detail }, { headers: { "cache-control": "no-store" } });
  }
  const q = inboxQuery.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!q.success) return NextResponse.json({ success: false, error: "Invalid filter." }, { status: 400 });
  return NextResponse.json({ success: true, ...(await listErrorGroups(q.data)) }, { headers: { "cache-control": "no-store" } });
}

export async function PATCH(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session || !allowed(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const parsed = statusInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const ok = await setErrorStatus(session, parsed.data);
  return ok ? NextResponse.json({ success: true }) : NextResponse.json({ success: false, error: "Could not change the status." }, { status: 500 });
}
