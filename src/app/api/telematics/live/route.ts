import { NextRequest, NextResponse } from "next/server";
import { cacheGet } from "@/lib/redis";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole, isStaffRole } from "@/lib/security/actor";
import { safeEqual } from "@/lib/security/api-access";
import { authenticateDevice, hasDeviceSignature } from "@/lib/gate/device-auth";
import { crewsBusToday } from "@/lib/gate/ingest";
import { recordBusLocation } from "@/lib/telematics/location";
import type { LocationKind } from "@/lib/telematics/sources";
import { lastLocationKey } from "@/lib/telematics/last-location";
import { waitUntil } from "@vercel/functions";
import { checkArrivalCalls } from "@/lib/boarding/arrival-calls";

export const dynamic = "force-dynamic";
// Arrival call rings repeat for about a minute after the response (waitUntil).
export const maxDuration = 90;

/**
 * GET /api/telematics/live
 * Fetches live GPS tracking data for a specific bus or all active buses.
 * ?busId= → the bus's live fix from Redis (120 s), else its last fix (kept 7 days). Live location is Redis only.
 */
export async function GET(req: NextRequest) {
  try {
    // Reads need a signed-in user. Riders never get trip ids or driver identity (AGENTS.md transit rule).
    const session = await getSessionFromRequest(req);
    if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
    const isCrewOrStaff = isStaffRole(session.role);
    const { searchParams } = new URL(req.url);
    const busId = searchParams.get("busId");
    if (!busId) return NextResponse.json({ success: false, error: "busId is required." }, { status: 400 });
    // Specific bus: live fix first, then the last known fix
    const strBusId = String(busId).trim();
    const cleanNum = strBusId.replace(/[^0-9]/g, "");
    const candidateKeys = [
      `telematics:bus:${strBusId}`,
      `telematics:bus:${strBusId.toLowerCase()}`,
      `telematics:bus:bus-${strBusId}`,
      `telematics:bus:Bus ${strBusId}`,
    ];
    if (cleanNum) {
      candidateKeys.push(
        `telematics:bus:${cleanNum}`,
        `telematics:bus:bus-${cleanNum}`,
        `telematics:bus:Bus ${cleanNum}`
      );
    }

    let liveLocation: any = null;
    for (const key of candidateKeys) {
      liveLocation = await cacheGet(key).catch(() => null);
      if (liveLocation) break;
    }

    if (!liveLocation) {
      liveLocation = (await cacheGet(lastLocationKey(strBusId)).catch(() => null)) || (cleanNum ? await cacheGet(lastLocationKey(cleanNum)).catch(() => null) : null);
    }
    let isStale = false;
    let ageSeconds = 0;
    if (liveLocation) {
      const pingTime = liveLocation.timestamp || liveLocation.lastPingAt;
      const lastEpoch = pingTime ? new Date(pingTime).getTime() : Date.now();
      ageSeconds = Math.max(0, Math.round((Date.now() - lastEpoch) / 1000));
      isStale = ageSeconds > 180; // Over 3 minutes since last GPS broadcast
      liveLocation.ageSeconds = ageSeconds;
      liveLocation.isStale = isStale;
    }

    if (liveLocation && !isCrewOrStaff) {
      const { tripId: _t, driverId: _d, driverName: _n, ...riderView } = liveLocation;
      liveLocation = riderView;
    }
    const latestRfid = isCrewOrStaff ? await cacheGet(`telematics:rfid:latest:${strBusId}`).catch(() => null) : null;

    return NextResponse.json(
      {
        success: true,
        liveLocation: liveLocation || null,
        location: liveLocation || null,
        isStale,
        ageSeconds,
        latestRfid: latestRfid || null,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, max-age=2, stale-while-revalidate=5",
        },
      }
    );
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * POST /api/telematics/live
 * Driver's smartphone / AIS-140 GPS telematics hardware pushes coordinates here.
 * - Caches in Redis for high-concurrency student reads (<5ms).
 * - Records driver identity, bus details, GPS accuracy, and movement telemetry.
 * - Zero impact on Supabase PostgreSQL tables or Supabase Realtime WebSocket message limits!
 */
export async function POST(req: NextRequest) {
  try {
    const raw = Buffer.from(await req.arrayBuffer());
    if (raw.length > 16 * 1024) return NextResponse.json({ success: false, error: "Too large." }, { status: 413 });
    let body: any;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return NextResponse.json({ success: false, error: "Invalid JSON." }, { status: 400 });
    }
    if (!body?.busId || !Number.isFinite(Number(body.latitude)) || !Number.isFinite(Number(body.longitude))) {
      return NextResponse.json({ success: false, error: "busId, latitude, and longitude are required." }, { status: 400 });
    }
    // Who may report this bus's position. The middleware lets signed-looking requests through,
    // so the signature is verified here (a fake x-cf-signature used to be enough).
    // Bus Data Sources: the kind comes from how the report was authenticated, not from the body.
    let kind: LocationKind = "phone";
    if (hasDeviceSignature(req.headers)) {
      kind = "gps_device";
      const auth = await authenticateDevice(req.headers, "POST", new URL(req.url).pathname, raw);
      if (!auth.ok) return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
      if (!auth.device.bus_id) return NextResponse.json({ success: false, error: "Device is not paired to a bus." }, { status: 409 });
      body.busId = auth.device.bus_id; // a device reports only its own bus
    } else {
      const deviceKey = process.env.TELEMATICS_DEVICE_KEY || "";
      const presented = req.headers.get("x-device-key") || "";
      const sharedKey = deviceKey.length >= 32 && presented && safeEqual(presented, deviceKey);
      if (sharedKey) kind = "gps_device";
      if (!sharedKey) {
        const session = await getSessionFromRequest(req);
        if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
        if (!isManageRole(session.role)) {
          if (!["driver", "conductor"].includes(session.role) || !(await crewsBusToday(session.userId, Number(body.busId)))) {
            return NextResponse.json({ success: false, error: "You can only report the bus you crew today." }, { status: 403 });
          }
        }
      }
    }
    const location = await recordBusLocation({
      busId: body.busId,
      tripId: body.tripId,
      driverId: body.driverId,
      driverName: body.driverName,
      busNumber: body.busNumber,
      accuracy: body.accuracy != null ? Number(body.accuracy) : undefined,
      latitude: Number(body.latitude),
      longitude: Number(body.longitude),
      speedKmh: body.speedKmh,
      headingDeg: body.headingDeg,
      currentStopId: body.currentStopId,
      delayMinutes: body.delayMinutes,
      timestamp: body.timestamp,
      source: body.source,
      kind,
    });
    // "Bus reaches your stop in 10 / 5 min" for inbound shifts, after the response (throttled per bus in Redis).
    if (location) {
      waitUntil(
        checkArrivalCalls({ busId: location.busId, latitude: location.latitude, longitude: location.longitude, speedKmh: location.speedKmh }).catch((e) =>
          console.warn("[arrival-calls]", (e as Error)?.message)
        )
      );
    }
    // ignored: another device is this bus's data source right now (Transport admin → Bus Data Sources).
    return NextResponse.json({ success: true, location, ignored: location === null });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
