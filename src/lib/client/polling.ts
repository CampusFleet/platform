import type { RideLive } from "@/lib/students/ride";

/**
 * Pure adaptive polling delays + shared Web Push detection for portal pollers.
 * Jitter spreads clients randomly across a window so push wake-ups never hit the server in lockstep.
 */
export const withJitter = (baseMs: number, jitterMs: number, rand: () => number = Math.random) =>
  baseMs + Math.floor(Math.max(0, rand()) * Math.max(0, jitterMs));

export const RIDE_ENDED_POLL_MS = 5 * 60_000;
export const RIDE_ENDED_JITTER_MS = 30_000;
const FRESH_GPS_SECONDS = 180;

export function rideLiveDelayMs(
  live: Pick<RideLive, "status" | "bus"> | null,
  variant: "commute" | "radar",
  rand: () => number = Math.random
): number {
  const status = live?.status;
  if (status === "COMPLETED" || status === "CANCELLED" || status === "NO_RIDE") {
    return withJitter(RIDE_ENDED_POLL_MS, RIDE_ENDED_JITTER_MS, rand);
  }
  const gpsLive = Boolean(live?.bus && live.bus.ageSeconds <= FRESH_GPS_SECONDS);
  if (status === "IN_PROGRESS" || gpsLive) {
    return variant === "radar" ? withJitter(12_000, 3_000, rand) : withJitter(15_000, 3_000, rand);
  }
  // SCHEDULED / DELAYED / unknown (no live GPS yet)
  return variant === "radar" ? withJitter(25_000, 5_000, rand) : withJitter(45_000, 15_000, rand);
}

export function roamingDelayMs(
  state: { hasActiveBooking: boolean; tripStatus?: string | null; roamingStatus?: string | null },
  rand: () => number = Math.random
): number {
  if (
    !state.hasActiveBooking ||
    state.tripStatus === "COMPLETED" ||
    state.tripStatus === "CANCELLED" ||
    state.roamingStatus === "ONBOARD_CONFIRMED"
  ) {
    return withJitter(60_000, 30_000, rand);
  }
  return withJitter(25_000, 5_000, rand);
}

export function notificationBellDelayMs(pushReady: boolean, rand: () => number = Math.random): number {
  return pushReady ? withJitter(120_000, 20_000, rand) : withJitter(60_000, 10_000, rand);
}

export async function isPushSubscribed(): Promise<boolean> {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) {
      return false;
    }
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager?.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}

