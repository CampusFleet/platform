import { z } from "zod";
import { GPS_RADIUS_MAX_M, GPS_RADIUS_MIN_M, type TransitAttendanceMode, type ValidationLocksConfig } from "@/lib/types";
import { activeMethodCount } from "@/lib/attendance/locks";

/**
 * Boarding-method settings sent to POST /api/fleet/settings (pure; rules in docs/BOARDING_LAYERS.md).
 * Strict: every key is required (except `rfidBusIds` / `dynamicQrBusIds`, which keep the saved list when missing) and unknown
 * keys (e.g. the retired `staticQr`) are rejected with 400, so an old client cannot save a lock set the server
 * would silently reinterpret.
 */
export const validationLocksInput = z
  .object({
    gps: z.boolean(),
    gpsRadiusM: z
      .number()
      .int("Check-in distance must be a whole number of metres.")
      .min(GPS_RADIUS_MIN_M, `Check-in distance must be ${GPS_RADIUS_MIN_M}–${GPS_RADIUS_MAX_M} m.`)
      .max(GPS_RADIUS_MAX_M, `Check-in distance must be ${GPS_RADIUS_MIN_M}–${GPS_RADIUS_MAX_M} m.`),
    faceId: z.boolean(),
    faceIdBusIds: z
      .array(z.number().int().positive())
      .max(50, "Pick at most 50 buses for the Face ID pilot.")
      .transform((ids) => Array.from(new Set(ids)).sort((a, b) => a - b)),
    rfid: z.boolean(),
    // Optional so app builds from before the RFID bus list can still save: missing = keep the saved list.
    rfidBusIds: z
      .array(z.number().int().positive())
      .max(50, "Pick at most 50 RFID buses.")
      .transform((ids) => Array.from(new Set(ids)).sort((a, b) => a - b))
      .optional(),
    dynamicQr: z.boolean(),
    // Missing = keep the saved list (app builds from before door display bus lists).
    dynamicQrBusIds: z
      .array(z.number().int().positive())
      .max(50, "Pick at most 50 buses for the door display.")
      .transform((ids) => Array.from(new Set(ids)).sort((a, b) => a - b))
      .optional(),
  })
  .strict();

export type ValidationLocksInput = z.infer<typeof validationLocksInput>;

/** First problem with a locks body, as a sentence for the screen. */
export function locksInputError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid boarding checks.";
  if (issue.code === "unrecognized_keys") return `Unknown boarding check: ${issue.keys.join(", ")}.`;
  if (issue.path.length && issue.message === "Required") return `Missing boarding check setting: ${issue.path.join(".")}.`;
  return issue.message.startsWith("Expected") ? `Invalid boarding check setting: ${issue.path.join(".")}.` : issue.message;
}

/**
 * attendance_mode stored next to the locks (DB CHECK allows FACE_ID, DYNAMIC_QR, RFID, ALL). More than one method
 * → ALL; exactly one of Face ID / RFID / ESP32 → that mode; GPS only → ALL (no constraint change needed).
 */
export function attendanceModeFor(locks: ValidationLocksConfig): TransitAttendanceMode {
  if (activeMethodCount(locks) !== 1) return "ALL";
  if (locks.faceId) return "FACE_ID";
  if (locks.rfid) return "RFID";
  if (locks.dynamicQr) return "DYNAMIC_QR";
  return "ALL";
}
