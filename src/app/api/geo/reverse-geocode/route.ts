import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { allowPerUser } from "@/lib/geo/rate-limit";
import { reverseGeocode } from "@/lib/geo/geocode";

export const dynamic = "force-dynamic";

const RATE_LIMIT_MAX = 20;

/**
 * GET /api/geo/reverse-geocode?lat=29.220849&lng=79.514651
 * Session required, 20/min/user. Photon → Nominatim (Google only with GEOCODE_PROVIDER=google),
 * ~11 m rounding, Redis-cached 30 days (src/lib/geo/geocode.ts). When no service answers, returns
 * the coordinates as the address (provider "coordinates-fallback").
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  if (!(await allowPerUser("geo:rgc:rl", session.userId, RATE_LIMIT_MAX))) {
    return NextResponse.json({ success: false, error: "Too many address lookups. Wait a moment." }, { status: 429 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const latitude = Number(searchParams.get("lat"));
    const longitude = Number(searchParams.get("lng"));
    if (!searchParams.get("lat") || !searchParams.get("lng")) {
      return NextResponse.json({ success: false, message: "Missing required lat and lng parameters." }, { status: 400 });
    }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      return NextResponse.json({ success: false, message: "Invalid numeric coordinates." }, { status: 400 });
    }

    const result = await reverseGeocode(latitude, longitude);
    if (result) return NextResponse.json({ success: true, ...result });

    return NextResponse.json({
      success: true,
      address: `Location (${latitude.toFixed(5)}, ${longitude.toFixed(5)})`,
      provider: "coordinates-fallback",
    });
  } catch (error: any) {
    console.error("[api/geo/reverse-geocode] Unexpected error:", error?.message || error);
    return NextResponse.json({ success: false, message: "Failed to reverse geocode coordinates." }, { status: 500 });
  }
}
