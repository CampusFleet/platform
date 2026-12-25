import type { ValidationLocksConfig } from "@/lib/types";
import { faceIdOnForBus } from "@/lib/attendance/locks";
/**
 * Does the driver console show the cabin / gate camera (Face ID boarding) for this trip's bus?
 * Only when Face ID runs on that bus: campus switch on and the bus in the pilot list (empty list = every bus).
 */
export function showDriverGateCamera(locks: ValidationLocksConfig, tripBusId: number | string | null | undefined): boolean {
  return tripBusId != null && faceIdOnForBus(locks, tripBusId);
}
