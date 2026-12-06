/**
 * Recorder camera channels: pure helpers shared by the poller (server) and the manager UI.
 * Source of truth is the recorder via Lagaam: names from queryUserVehicle (cc/cn),
 * health from getLoadDeviceInfo (VideoLost / Record bitmasks). Nothing here is set by hand.
 */

/** Stored per channel in mdvr_device_config.channel_health (index 0 = CH1). */
export interface ChannelHealth {
  signal: boolean;
  recording: boolean;
}

/** Channels that had a camera signal last time and have lost it now (edge-triggered: one alert per loss). */
export function newlyLostChannels(before: ChannelHealth[] | null, now: ChannelHealth[]): number[] {
  if (!before) return [];
  return now.flatMap((h, i) => (before[i]?.signal && !h.signal ? [i] : []));
}

/**
 * Camera health as the recorder reports it (Lagaam getLoadDeviceInfo, polled every 5 min while online).
 * LIVE = signal present, NO_SIGNAL = video lost, UNKNOWN = no fresh report (recorder offline or not polled yet).
 */
export type ChannelHealthState = "LIVE" | "NO_SIGNAL" | "UNKNOWN";

export interface RecorderChannel {
  /** "CH1" … = recorder channel index + 1. */
  id: string;
  /** Name set in Lagaam, or "Channel N". */
  name: string;
  state: ChannelHealthState;
  /** Recording to the recorder's disk; null when unknown. */
  recording: boolean | null;
}

/** A health report older than this is shown as UNKNOWN instead of a stale status. */
export const CHANNEL_HEALTH_MAX_AGE_MS = 15 * 60_000;

export function buildRecorderChannels(
  names: unknown,
  health: unknown,
  healthAt: string | null,
  online: boolean | null,
  nowMs = Date.now()
): RecorderChannel[] {
  const nameList = Array.isArray(names) ? names.map(String) : [];
  const healthList = Array.isArray(health) ? (health as { signal?: unknown; recording?: unknown }[]) : [];
  const fresh = online !== false && healthAt != null && nowMs - new Date(healthAt).getTime() <= CHANNEL_HEALTH_MAX_AGE_MS;
  const count = Math.max(nameList.length, healthList.length);
  return Array.from({ length: count }, (_, i) => {
    const h = fresh ? healthList[i] : undefined;
    return {
      id: `CH${i + 1}`,
      name: nameList[i] || `Channel ${i + 1}`,
      state: h ? (h.signal === true ? "LIVE" : "NO_SIGNAL") : "UNKNOWN",
      recording: h && typeof h.recording === "boolean" ? h.recording : null,
    };
  });
}
