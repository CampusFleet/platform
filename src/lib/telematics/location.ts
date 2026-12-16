import { cacheSet } from "@/lib/redis";
import { acceptLocation, type LocationKind } from "./sources";
import { LAST_LOCATION_TTL_S, lastLocationKey } from "./last-location";
import { waitUntil } from "@vercel/functions";
import { trackBusZones } from "@/lib/fleet/zone-tracker";

/**
 * Store one bus position in Redis: live fix 120 s (read by students and managers) and the last fix 7 days.
 * Used by POST /api/telematics/live (phones, GPS hardware) and the MDVR poller (lib/mdvr).
 */
export interface BusLocationInput {
  busId: string | number;
  tripId?: string;
  driverId?: string;
  driverName?: string;
  busNumber?: string | number;
  accuracy?: number | null;
  latitude: number;
  longitude: number;
  speedKmh?: number | null;
  headingDeg?: number | null;
  currentStopId?: string;
  delayMinutes?: number | null;
  timestamp?: string;
  source?: string;
  /** Which device reported, decided by the caller from how the report was authenticated (Bus Data Sources). */
  kind?: LocationKind;
}

/** Stores the position, or returns null when the bus's data source setting says another device wins now. */
export async function recordBusLocation(input: BusLocationInput) {
  const { busId, tripId, driverId, driverName, busNumber, accuracy, latitude, longitude, speedKmh, headingDeg, currentStopId, delayMinutes, timestamp, source, kind } = input;
  if (kind && !(await acceptLocation(busId, kind))) return null;
    const locationData = {
    busId,
    tripId,
    driverId: driverId || undefined,
    driverName: driverName || undefined,
    busNumber: busNumber || undefined,
    accuracy: accuracy != null ? Number(accuracy) : undefined,
    latitude: Number(latitude),
    longitude: Number(longitude),
    speedKmh: speedKmh != null ? Number(speedKmh) : 0,
    headingDeg: headingDeg != null ? Number(headingDeg) : 0,
    currentStopId,
    delayMinutes: delayMinutes != null ? Number(delayMinutes) : 0,
    timestamp: timestamp || new Date().toISOString(),
    source: source || "driver_console",
  };

  // 1. Store in Redis with a 120-second TTL for live bus GPS verification
  const strBusId = String(busId).trim();
  const cleanNum = strBusId.replace(/[^0-9]/g, "");

  const redisPromises = [
    cacheSet(`telematics:bus:${strBusId}`, locationData, 120),
    cacheSet(`telematics:bus:${strBusId.toLowerCase()}`, locationData, 120),
    cacheSet(`telematics:bus:bus-${strBusId}`, locationData, 120),
    cacheSet(`telematics:bus:Bus ${strBusId}`, locationData, 120),
    // Last known position, kept 7 days so maps can show an offline bus where it was last seen.
    cacheSet(lastLocationKey(strBusId), locationData, LAST_LOCATION_TTL_S),
  ];

  if (cleanNum) {
    redisPromises.push(
      cacheSet(`telematics:bus:${cleanNum}`, locationData, 120),
      cacheSet(`telematics:bus:bus-${cleanNum}`, locationData, 120),
      cacheSet(`telematics:bus:Bus ${cleanNum}`, locationData, 120)
    );
  }

  if (busNumber) {
    const strBusNum = String(busNumber).trim();
    const numOnly = strBusNum.replace(/[^0-9]/g, "");
    redisPromises.push(
      cacheSet(`telematics:bus:${strBusNum}`, locationData, 120),
      cacheSet(`telematics:bus:${strBusNum.toLowerCase()}`, locationData, 120),
      cacheSet(`telematics:bus:Bus ${strBusNum}`, locationData, 120)
    );
    if (numOnly) {
      redisPromises.push(cacheSet(`telematics:bus:${numOnly}`, locationData, 120));
    }
  }
  await Promise.all(redisPromises).catch(() => {});

  // Arrivals at / departures from campus and depot areas (fleet plan Task 3), after the response.
  const zones = trackBusZones(
    busId,
    { latitude: locationData.latitude, longitude: locationData.longitude, accuracyM: locationData.accuracy ?? null, speedKmh: locationData.speedKmh, at: Date.parse(locationData.timestamp) || Date.now() },
    tripId
  );
  try {
    waitUntil(zones);
  } catch {
    await zones;
  }

  return locationData;
}
