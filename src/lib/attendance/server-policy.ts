import { db as supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, getOrFetchWithCache } from "@/lib/redis";
import { GPS_RADIUS_DEFAULT_M, type TransitAttendanceMode, type ValidationLocksConfig } from "@/lib/types";
import { doorDisplayOnForBus, faceIdOnForBus, faceIdRequiredAtOnboarding, normalizeLocks, rfidOnForBus } from "./locks";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { resolveCampus, type CampusHint } from "@/lib/settings/campus-of";
import { hasActiveDisplay, hasActiveReader } from "@/lib/devices/installed";

/** Server-only: the transport office's active boarding methods (transport_settings.validation_locks). */
export interface AttendancePolicy {
  mode: TransitAttendanceMode;
  locks: ValidationLocksConfig;
}

const KEY = (campusId: string | null) => `policy:attendance:${campusId || "default"}`;

/**
 * Boarding methods for a campus (its own transit settings, else the shared default). Pass where the
 * boarding happens: a campus, bus, student or person (src/lib/settings/campus-of.ts). No hint = default.
 */
export async function getAttendancePolicy(where?: CampusHint): Promise<AttendancePolicy | null> {
  try {
    const campusId = await resolveCampus(where);
    const policy = await getOrFetchWithCache<AttendancePolicy | null>({
      key: KEY(campusId),
      ttl: 30,
      fetchFn: async () => {
        const data = await readTransportSettings<{ attendance_mode: string | null; validation_locks: unknown }>("attendance_mode, validation_locks", campusId);
        if (!data?.validation_locks) return null;
        const mode = (data.attendance_mode || "ALL") as TransitAttendanceMode;
        // gps defaults to on when missing (docs/BOARDING_LAYERS.md).
        return { mode, locks: normalizeLocks(data.validation_locks, mode) };
      },
    });
    // Normalise again: a value cached by an older deployment may lack keys added since (e.g. rfidBusIds).
    return policy ? { mode: policy.mode, locks: normalizeLocks(policy.locks, policy.mode) } : null;
  } catch {
    return null;
  }
}

/** After a settings change: that campus's cache, or every campus when the shared default changed. */
export async function invalidateAttendancePolicy(campusId?: string | null): Promise<void> {
  if (campusId) {
    await cacheDel(KEY(campusId));
    return;
  }
  await cacheDel(KEY(null));
  // Campuses without their own row also cache the shared value: clear them too (never fail the save).
  try {
    const { data } = await supabaseAdmin.from("campuses").select("id");
    await Promise.all(((data || []) as { id: string }[]).map((c) => cacheDel(KEY(c.id))));
  } catch {
    /* entries expire within 30 s */
  }
}

/** Switchable boarding methods (the on/off keys of ValidationLocksConfig). */
export type BoardingMethod = "gps" | "faceId" | "rfid" | "dynamicQr";

export const BOARDING_METHOD_LABEL: Record<BoardingMethod, string> = {
  gps: "GPS check-in",
  faceId: "Face ID",
  rfid: "RFID card",
  dynamicQr: "ESP32 door display",
};

/**
 * Is this boarding method switched on by the transport office? Every boarding API calls this.
 * When the setting cannot be read (no row, database down) the method is treated as on, so an
 * outage of the settings table never stops buses from boarding. The conductor's manual check is not
 * a method here and is always available.
 */
export async function isBoardingMethodOn(method: BoardingMethod, where?: CampusHint): Promise<boolean> {
  const policy = await getAttendancePolicy(where);
  if (!policy) return true;
  return Boolean(policy.locks[method]);
}

/**
 * RFID on this bus: on for the bus's campus and the bus is in the RFID bus list (empty list = every bus).
 * Treated as on when the setting cannot be read, like isBoardingMethodOn.
 */
export async function isRfidOnForBus(busId: number | string | null | undefined, where?: CampusHint): Promise<boolean> {
  const policy = await getAttendancePolicy(where ?? { busId: busId ?? null });
  if (!policy) return true;
  return rfidOnForBus(policy.locks, busId);
}

/**
 * Face ID on this bus: on for the bus's campus and the bus is in the pilot list (empty list = every bus).
 * Treated as on when the setting cannot be read, like isBoardingMethodOn.
 */
export async function isFaceIdOnForBus(busId: number | string | null | undefined, where?: CampusHint): Promise<boolean> {
  const policy = await getAttendancePolicy(where ?? { busId: busId ?? null });
  if (!policy) return true;
  return faceIdOnForBus(policy.locks, busId);
}

/**
 * ESP32 door display check on this bus: on for the bus's campus and the bus is in the door display list
 * (empty list = every bus). Treated as on when the setting cannot be read, like isBoardingMethodOn.
 */
export async function isDoorDisplayOnForBus(busId: number | string | null | undefined, where?: CampusHint): Promise<boolean> {
  const policy = await getAttendancePolicy(where ?? { busId: busId ?? null });
  if (!policy) return true;
  return doorDisplayOnForBus(policy.locks, busId);
}

/**
 * RFID live on this bus (docs/DEVICE_SETUP_SPLIT.md): a reader is installed AND the engineer's setting covers
 * the bus. Student screens use this. Fails closed: unreadable setting or device table → false.
 */
export async function isRfidLiveForBus(busId: number | string | null | undefined, where?: CampusHint): Promise<boolean> {
  if (busId == null || !/^\d{1,12}$/.test(String(busId))) return false;
  try {
    const [policy, installed] = await Promise.all([getAttendancePolicy(where ?? { busId }), hasActiveReader(busId)]);
    return Boolean(policy && installed && rfidOnForBus(policy.locks, busId));
  } catch {
    return false;
  }
}

/** Door display live on this bus: an ACTIVE display AND the setting covers the bus. Fails closed like isRfidLiveForBus. */
export async function isDoorDisplayLiveForBus(busId: number | string | null | undefined, where?: CampusHint): Promise<boolean> {
  if (busId == null || !/^\d{1,12}$/.test(String(busId))) return false;
  try {
    const [policy, installed] = await Promise.all([getAttendancePolicy(where ?? { busId }), hasActiveDisplay(busId)]);
    return Boolean(policy && installed && doorDisplayOnForBus(policy.locks, busId));
  } catch {
    return false;
  }
}

/** Must this student / campus set up Face ID at onboarding? Only when Face ID covers every bus. */
export async function isFaceIdRequiredAtOnboarding(where?: CampusHint): Promise<boolean> {
  const policy = await getAttendancePolicy(where);
  if (!policy) return true;
  return faceIdRequiredAtOnboarding(policy.locks);
}

/** GPS check-in distance (metres) for where the boarding happens. */
export async function gpsCheckInRadiusM(where?: CampusHint): Promise<number> {
  const policy = await getAttendancePolicy(where);
  return policy?.locks.gpsRadiusM ?? GPS_RADIUS_DEFAULT_M;
}

/** Standard refusal body for a switched-off method (HTTP 403, code METHOD_DISABLED). */
export function methodDisabledBody(method: BoardingMethod) {
  return {
    success: false,
    status: "METHOD_DISABLED",
    code: "METHOD_DISABLED",
    method,
    message: `${BOARDING_METHOD_LABEL[method]} boarding is switched off by the transport office.`,
    error: `${BOARDING_METHOD_LABEL[method]} boarding is switched off by the transport office.`,
  };
}

/** Refusal body for a bus outside the Face ID pilot (HTTP 403, code METHOD_DISABLED; campus Face ID is on). */
export function faceIdNotOnBusBody() {
  const message = "Face ID is not on for this bus. Only the buses picked in the transit settings use it.";
  return { success: false, status: "METHOD_DISABLED", code: "METHOD_DISABLED", method: "faceId" as const, message, error: message };
}
