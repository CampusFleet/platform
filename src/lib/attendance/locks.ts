/**
 * Boarding-method settings, pure and safe on the server and in the browser (no React; policy.tsx is a client
 * module, so server code imports from here). Rules: docs/BOARDING_LAYERS.md.
 */
import {
  GPS_RADIUS_DEFAULT_M,
  GPS_RADIUS_MAX_M,
  GPS_RADIUS_MIN_M,
  type TransitAttendanceMode,
  type ValidationLocksConfig,
} from "@/lib/types";

/** Check-in distance in metres, clamped to the allowed range (bad or missing values give the default). */
export function clampGpsRadius(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return GPS_RADIUS_DEFAULT_M;
  return Math.round(Math.min(GPS_RADIUS_MAX_M, Math.max(GPS_RADIUS_MIN_M, n)));
}

/** Pilot bus ids: positive integers, no duplicates, sorted; anything else is dropped. */
export function cleanBusIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const ids = value.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
  return Array.from(new Set(ids)).sort((a, b) => a - b);
}

const LEGACY: Record<TransitAttendanceMode, Pick<ValidationLocksConfig, "faceId" | "rfid" | "dynamicQr">> = {
  DYNAMIC_QR: { faceId: false, rfid: false, dynamicQr: true },
  RFID: { faceId: false, rfid: true, dynamicQr: false },
  FACE_ID: { faceId: true, rfid: false, dynamicQr: false },
  ALL: { faceId: true, rfid: true, dynamicQr: true },
};

/**
 * Stored settings → the full lock set. `gps` defaults to on when missing (settings saved before GPS check-in
 * existed). `dynamicQr` is the ESP32 door display; `faceIdBusIds` / `rfidBusIds` / `dynamicQrBusIds` limit Face ID /
 * RFID / the door display to some buses (empty = every bus). Without a stored object the legacy single mode is used.
 */
export function normalizeLocks(raw: unknown, mode?: TransitAttendanceMode | string | null): ValidationLocksConfig {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const l = raw as Record<string, unknown>;
    return {
      gps: l.gps === undefined || l.gps === null ? true : Boolean(l.gps),
      gpsRadiusM: clampGpsRadius(l.gpsRadiusM),
      faceId: Boolean(l.faceId),
      faceIdBusIds: cleanBusIds(l.faceIdBusIds),
      rfid: Boolean(l.rfid),
      rfidBusIds: cleanBusIds(l.rfidBusIds),
      dynamicQr: Boolean(l.dynamicQr),
      dynamicQrBusIds: cleanBusIds(l.dynamicQrBusIds),
    };
  }
  const base = LEGACY[(mode as TransitAttendanceMode) || "ALL"] ?? LEGACY.ALL;
  return { gps: true, gpsRadiusM: GPS_RADIUS_DEFAULT_M, faceIdBusIds: [], rfidBusIds: [], dynamicQrBusIds: [], ...base };
}

/** Does Face ID run on this bus? On for the campus, and the bus is in the pilot list (empty list = every bus). */
export function faceIdOnForBus(locks: ValidationLocksConfig, busId: number | string | null | undefined): boolean {
  if (!locks.faceId) return false;
  if (locks.faceIdBusIds.length === 0) return true;
  const id = Number(busId);
  return Number.isInteger(id) && locks.faceIdBusIds.includes(id);
}

/**
 * Does the RFID door reader mark attendance on this bus? On for the campus, and the bus is in the RFID bus list
 * (empty list = every bus). A bus that is not picked keeps its reader, but taps there mark nobody.
 */
export function rfidOnForBus(locks: ValidationLocksConfig, busId: number | string | null | undefined): boolean {
  if (!locks.rfid) return false;
  if (locks.rfidBusIds.length === 0) return true;
  const id = Number(busId);
  return Number.isInteger(id) && locks.rfidBusIds.includes(id);
}

/**
 * Does the ESP32 door display check run on this bus? On for the campus, and the bus is in the door display list
 * (empty list = every bus). Without a bus (no ride now) only a campus-wide setting counts.
 */
export function doorDisplayOnForBus(locks: ValidationLocksConfig, busId: number | string | null | undefined): boolean {
  if (!locks.dynamicQr) return false;
  if (locks.dynamicQrBusIds.length === 0) return true;
  if (busId === null || busId === undefined) return false;
  const id = Number(busId);
  return Number.isInteger(id) && locks.dynamicQrBusIds.includes(id);
}
/** Must every student set up Face ID at onboarding? Only when Face ID covers every bus (not during a pilot). */
export function faceIdRequiredAtOnboarding(locks: ValidationLocksConfig): boolean {
  return locks.faceId && locks.faceIdBusIds.length === 0;
}

/** Switchable boarding methods that are on (the always-on fallbacks are not counted). */
export function activeMethodCount(locks: ValidationLocksConfig): number {
  return [locks.gps, locks.faceId, locks.rfid, locks.dynamicQr].filter(Boolean).length;
}
