import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { getSessionFromRequest } from "@/lib/jwt";
import { cacheGet, cacheSet, redis } from "@/lib/redis";

export const dynamic = "force-dynamic";

const CACHE_TTL_SECONDS = 60 * 60 * 24; // 24 hours (roads rarely change)
const RATE_LIMIT_WINDOW_S = 60;
const RATE_LIMIT_MAX = 90;
const MAX_INPUT_POINTS = 50;

interface CachedDirection {
  coordinates: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
}

/** Decodes Google's Encoded Polyline format into [latitude, longitude] pairs. */
function decodeGooglePolyline(encoded: string): [number, number][] {
  const points: [number, number][] = [];
  let index = 0;
  const len = encoded.length;
  let lat = 0;
  let lng = 0;

  while (index < len) {
    let b: number;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    points.push([Number((lat / 1e5).toFixed(6)), Number((lng / 1e5).toFixed(6))]);
  }

  return points;
}

async function allowRequest(userId: string): Promise<boolean> {
  if (!redis) return true;
  try {
    const key = `geo:dir:rl:${userId}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, RATE_LIMIT_WINDOW_S);
    return count <= RATE_LIMIT_MAX;
  } catch {
    return true;
  }
}

/**
 * GET /api/geo/directions?coords=lat1,lng1;lat2,lng2...&mode=walk|drive
 * Session required, coordinate bounds validated, Redis-cached (24 h), per-user rate-limited.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Unauthorized." }, { status: 401 });
  }
  if (!(await allowRequest(session.userId))) {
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

    const normKey = `${isWalk ? "WALK" : "DRIVE"}:${waypoints.map(([la, ln]) => `${la.toFixed(5)},${ln.toFixed(5)}`).join(";")}`;
    const cacheKey = `geo:dir:v1:${createHash("sha256").update(normKey).digest("hex").slice(0, 32)}`;
    const cached = await cacheGet<CachedDirection>(cacheKey);
    if (cached && Array.isArray(cached.coordinates) && cached.coordinates.length >= 2) {
      return NextResponse.json({
        success: true,
        provider: "google_cache",
        mode: isWalk ? "walk" : "drive",
        coordinates: cached.coordinates,
        distanceMeters: cached.distanceMeters,
        durationSeconds: cached.durationSeconds,
      });
    }

    const googleKey = process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
    if (!googleKey) {
      console.warn("[/api/geo/directions] GOOGLE_MAPS_API_KEY not set");
      return NextResponse.json({
        success: true,
        provider: "fallback_waypoints",
        mode: isWalk ? "walk" : "drive",
        coordinates: waypoints,
      });
    }

    let referer = req.headers.get("referer") || req.headers.get("origin") || "https://campusfleet.vercel.app/";
    if (!referer.includes("campusfleet.vercel.app")) {
      referer = "https://campusfleet.vercel.app/";
    }

    // Google Routes API limits intermediate stops to 25
    const maxIntermediates = 25;
    let intermediates = waypoints.slice(1, -1);
    if (intermediates.length > maxIntermediates) {
      const step = Math.ceil(intermediates.length / maxIntermediates);
      intermediates = intermediates.filter((_, idx) => idx % step === 0).slice(0, maxIntermediates);
    }

    const payload = {
      origin: { location: { latLng: { latitude: waypoints[0][0], longitude: waypoints[0][1] } } },
      destination: {
        location: { latLng: { latitude: waypoints[waypoints.length - 1][0], longitude: waypoints[waypoints.length - 1][1] } },
      },
      intermediates: intermediates.map((w) => ({ location: { latLng: { latitude: w[0], longitude: w[1] } } })),
      travelMode: isWalk ? "WALK" : "DRIVE",
      routingPreference: isWalk ? undefined : "TRAFFIC_UNAWARE",
    };

    const gRes = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": googleKey,
        "X-Goog-FieldMask": "routes.polyline.encodedPolyline,routes.distanceMeters,routes.duration",
        Referer: referer,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(9000),
    });

    if (gRes.ok) {
      const gData = await gRes.json();
      const encoded = gData?.routes?.[0]?.polyline?.encodedPolyline;
      if (encoded) {
        const decoded = decodeGooglePolyline(encoded);
        if (decoded.length >= 2) {
          const distanceMeters = Number(gData.routes[0].distanceMeters) || 0;
          const durSeconds =
            typeof gData.routes[0].duration === "string"
              ? parseInt(gData.routes[0].duration.replace(/\D/g, ""), 10) || 0
              : Number(gData.routes[0].duration) || 0;

          await cacheSet<CachedDirection>(
            cacheKey,
            { coordinates: decoded, distanceMeters, durationSeconds: durSeconds },
            CACHE_TTL_SECONDS
          );

          return NextResponse.json({
            success: true,
            provider: "google",
            mode: isWalk ? "walk" : "drive",
            coordinates: decoded,
            distanceMeters,
            durationSeconds: durSeconds,
          });
        }
      }
    } else {
      const errBody = await gRes.text().catch(() => "");
      console.warn(`[/api/geo/directions] Google API returned ${gRes.status}:`, errBody.slice(0, 300));
    }

    return NextResponse.json({
      success: true,
      provider: "fallback_waypoints",
      mode: isWalk ? "walk" : "drive",
      coordinates: waypoints,
    });
  } catch (error: any) {
    console.error("[/api/geo/directions] Error:", error?.message || error);
    return NextResponse.json({ success: false, message: "Internal error" }, { status: 500 });
  }
}
