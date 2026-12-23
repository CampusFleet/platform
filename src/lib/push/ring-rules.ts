import type { PushPayload } from "./types";

/** Call-style alerts: pure rules (client-safe). See ring.ts. */
export const RING_EVERY_MS = 30_000;
/** Rings after the first one (3 rings in total, about one minute). */
export const RING_REPEATS = 2;

export const CHANNEL_DEFAULT = "default";
export const CHANNEL_ROLL_CALL = "roll-call-ring-v1";
export const CHANNEL_SOS = "sos-alarm-v1";

export const RING_SOUND_CALL = "cf_ring.wav";
export const RING_SOUND_SOS = "cf_alarm.wav";
/** iPhone ringtone for bus calls (24 s; iOS plays up to 30 s). Android uses the channel's own sound. */
export const RING_SOUND_CALL_LONG = "cf_call.wav";

/** Tags that may ring: one SOS, one trip's roll call, or one bus-arriving-at-stop call. */
export const isRingTag = (tag: unknown): tag is string =>
  typeof tag === "string" && /^(sos|rollcall|busstop)-[A-Za-z0-9_-]{1,80}$/.test(tag);

/** Who to ring again: not acked and, when known, still waiting for an answer. */
export function remainingRingTargets(ids: string[], acked: Set<string>, stillWaiting: Set<string> | null): string[] {
  return ids.filter((id) => !acked.has(id) && (!stillWaiting || stillWaiting.has(id)));
}

/** Call-like vibration (ms): three long buzzes, a pause, repeated. Android Chrome & native Android. */
export const RING_VIBRATE = [700, 300, 700, 300, 700, 1200, 700, 300, 700, 300, 700];

export interface ExpoAlertOptions {
  channelId: string;
  sound: string;
  priority: "default" | "high";
  interruptionLevel: "active" | "time-sensitive";
  categoryId?: "SOS" | "ROLL_CALL" | "BUS_STOP";
  ttl: number;
}

/** Maps a CampusFleet PushPayload to native Android/iOS Expo Push delivery options. */
export function resolveExpoAlertOptions(payload: Pick<PushPayload, "ring" | "tag" | "data">): ExpoAlertOptions {
  const kind = (payload.data?.kind || "").toUpperCase();
  const tag = payload.tag || "";
  const isSos = kind === "SOS" || tag.startsWith("sos-");
  const isRollCall = kind === "ROLL_CALL" || tag.startsWith("rollcall-");
  const isBusStop = kind === "BUS_STOP" || tag.startsWith("busstop-");
  const shouldRing = Boolean(payload.ring || isSos || (isRollCall && isRingTag(tag)) || (isBusStop && isRingTag(tag)));

  if (!shouldRing) {
    return {
      channelId: CHANNEL_DEFAULT,
      sound: "default",
      priority: "default",
      interruptionLevel: "active",
      ttl: 3600,
    };
  }

  if (isSos) {
    return {
      channelId: CHANNEL_SOS,
      sound: RING_SOUND_SOS,
      priority: "high",
      interruptionLevel: "time-sensitive",
      categoryId: "SOS",
      ttl: 120,
    };
  }

  return {
    channelId: CHANNEL_ROLL_CALL,
    sound: RING_SOUND_CALL_LONG,
    priority: "high",
    interruptionLevel: "time-sensitive",
    categoryId: isBusStop ? "BUS_STOP" : "ROLL_CALL",
    ttl: 120,
  };
}
