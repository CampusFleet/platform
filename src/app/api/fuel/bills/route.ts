import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { captureFuelBill } from "@/lib/fuel/bills-server";
import { FuelBillInput } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
/**
 * POST /api/fuel/bills { busId, image, capturedAt, latitude, longitude, accuracyM, mocked?, source, litres,
 * amountRupees, odometerKm?, note? } → { success, bill } or { success: false, code, message } (docs/FUEL_BILLS.md).
 * Driver of that bus today or transport admin of its campus; the photo is taken live in the app or web page.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelBillInput.safeParse(await req.json().catch(() => null));
  if (!p.success) {
    const imageIssue = p.error.issues.some((i) => i.path[0] === "image");
    const message = imageIssue ? "The bill photo must be a JPEG up to 2 MB. Take the photo again." : p.error.issues[0]?.message || "Invalid request.";
    return NextResponse.json({ success: false, ...(imageIssue ? { code: "BAD_IMAGE" } : {}), message, error: message }, { status: 400 });
  }
  const r = await captureFuelBill(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, code: r.code, message: r.error, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, bill: r.data });
}
