import { db as supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, getOrFetchWithCache } from "@/lib/redis";
import type { TransitAttendanceMode, ValidationLocksConfig } from "@/lib/types";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { resolveCampus, type CampusHint } from "@/lib/settings/campus-of";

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
    return await getOrFetchWithCache<AttendancePolicy | null>({
      key: KEY(campusId),
      ttl: 30,
      fetchFn: async () => {
        const data = await readTransportSettings<{ attendance_mode: string | null; validation_locks: unknown }>("attendance_mode, validation_locks", campusId);
        if (!data?.validation_locks) return null;
        const l = data.validation_locks as Record<string, unknown>;
        return {
          mode: (data.attendance_mode || "ALL") as TransitAttendanceMode,
          // dynamicQr is retired (the QR pass is a permanent staff-scanned backup).
          locks: { faceId: Boolean(l.faceId), dynamicQr: false, rfid: Boolean(l.rfid), staticQr: Boolean(l.staticQr) },
        };
      },
    });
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

export type BoardingMethod = keyof ValidationLocksConfig;

export const BOARDING_METHOD_LABEL: Record<BoardingMethod, string> = {
  faceId: "Face ID",
  dynamicQr: "Backup QR pass",
  rfid: "RFID card",
  staticQr: "Bus / seat QR",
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
