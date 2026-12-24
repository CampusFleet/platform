import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { readFuelReceipt, saveFuelReceipt } from "@/lib/fuel/server";
import { FuelReceiptInput } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const Id = z.string().uuid();
/**
 * POST /api/transport-admin/fuel/events/[id]/receipt { image: base64 JPEG ≤ 2 MB } → stores the bill photo in the
 * private evidence Blob store (transport admin, own campus; audited). GET streams it to a signed-in transport admin
 * or super admin of that campus with no-store (no Blob link leaves the server). Campus-scope via src/lib/fuel/server.ts.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const id = Id.safeParse(params.id);
  if (!id.success) return NextResponse.json({ success: false, error: "Fuel event not found." }, { status: 404 });
  const p = FuelReceiptInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: "Send the receipt as a JPEG photo." }, { status: 400 });
  const r = await saveFuelReceipt(session, id.data, p.data.image);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data });
}
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const id = Id.safeParse(params.id);
  if (!id.success) return NextResponse.json({ success: false, error: "No receipt for this event." }, { status: 404 });
  const r = await readFuelReceipt(session, id.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return new NextResponse(new Uint8Array(r.data), {
    headers: { "content-type": "image/jpeg", "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
  });
}
