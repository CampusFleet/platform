import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { allowPerUser } from "@/lib/geo/rate-limit";
import { getDirections } from "@/lib/geo/directions";

export const dynamic = "force-dynamic";

const RATE_LIMIT_MAX = 90;
const MAX_INPUT_POINTS = 50;

/**
 * GET /api/geo/directions?coords=lat1,lng1;lat2,lng2...&mode=walk|drive
 * Session required, coordinate bounds validated, per-user rate-limited (90/min).
 * OSRM car (drive) / foot (walk) by default, Google only with ROUTING_PROVIDER=google; Redis-cached
 * on ~11 m rounded coordinates (30 days, 365 days for 3+ point stop paths). See src/lib/geo/directions.ts.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  }
  if (!(await allowPerUser("geo:dir:rl", session.userId, RATE_LIMIT_MAX))) {
    return NextResponse.json({ success: false, error: "Too many route requests. Wait a moment." }, { status: 429 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const coordsParam = searchParams.get("coords");
    const modeParam = (searchParams.get("mode") || "drive").toLowerCase();
    const isWalk = modeParam === "walk" || modeParam === "foot" || modeParam === "pedestrian";

    if (!coordsParam) {
      return NextResponse.json({ success: false, message: "Missing coords query parameter" }, { status: 400 });
    }

    const rawPairs = coordsParam.split(";").map((p) => p.trim()).filter(Boolean);
    if (rawPairs.length < 2) {
      return NextResponse.json({ success: false, message: "At least 2 coordinate points required" }, { status: 400 });
    }
    if (rawPairs.length > MAX_INPUT_POINTS) {
      return NextResponse.json({ success: false, message: `At most ${MAX_INPUT_POINTS} waypoints allowed` }, { status: 400 });
    }

    const waypoints: [number, number][] = [];
    for (const pair of rawPairs) {
      const parts = pair.split(",");
      if (parts.length !== 2) continue;
      const lat = Number(parts[0]);
      const lng = Number(parts[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        return NextResponse.json({ success: false, message: "Invalid coordinate bounds" }, { status: 400 });
      }
      waypoints.push([lat, lng]);
    }

    if (waypoints.length < 2) {
      return NextResponse.json({ success: false, message: "Invalid coordinate pairs" }, { status: 400 });
    }

    const result = await getDirections(isWalk ? "walk" : "drive", waypoints);
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    console.error("[/api/geo/directions] Error:", error?.message || error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}
