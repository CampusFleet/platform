import { describe, expect, it } from "vitest";
import {
  CHANNEL_DEFAULT,
  CHANNEL_ROLL_CALL,
  CHANNEL_SOS,
  RING_REPEATS,
  RING_SOUND_CALL_LONG,
  RING_SOUND_SOS,
  isRingTag,
  remainingRingTargets,
  resolveExpoAlertOptions,
} from "@/lib/push/ring-rules";

describe("call-style alerts", () => {
  it("only SOS, roll call, and bus-stop tags ring", () => {
    expect(isRingTag("sos-iss_abc123")).toBe(true);
    expect(isRingTag("rollcall-trip-1")).toBe(true);
    expect(isRingTag("busstop-trip1-stop4")).toBe(true);
    expect(isRingTag("headcount-53")).toBe(false);
    expect(isRingTag("sos-../x")).toBe(false);
  });

  it("rings again only for people who have not answered", () => {
    expect(remainingRingTargets(["a", "b", "c"], new Set(["b"]), null)).toEqual(["a", "c"]);
    expect(remainingRingTargets(["a", "b", "c"], new Set(["b"]), new Set(["a", "b"]))).toEqual(["a"]);
  });

  it("rings three times in total", () => {
    expect(RING_REPEATS + 1).toBe(3);
  });

  it("maps SOS, roll call, bus stop, and regular pushes to the right native Expo channels", () => {
    expect(resolveExpoAlertOptions({ ring: true, tag: "sos-123", data: { kind: "SOS" } })).toEqual({
      channelId: CHANNEL_SOS,
      sound: RING_SOUND_SOS,
      priority: "high",
      interruptionLevel: "time-sensitive",
      categoryId: "SOS",
      ttl: 120,
    });
    expect(resolveExpoAlertOptions({ ring: true, tag: "rollcall-trip-1", data: { kind: "ROLL_CALL" } })).toEqual({
      channelId: CHANNEL_ROLL_CALL,
      sound: RING_SOUND_CALL_LONG,
      priority: "high",
      interruptionLevel: "time-sensitive",
      categoryId: "ROLL_CALL",
      ttl: 120,
    });
    expect(resolveExpoAlertOptions({ ring: true, tag: "busstop-trip1-stop2", data: { kind: "BUS_STOP" } }).categoryId).toBe(
      "BUS_STOP"
    );
    expect(resolveExpoAlertOptions({ ring: false, tag: "general-1" })).toEqual({
      channelId: CHANNEL_DEFAULT,
      sound: "default",
      priority: "default",
      interruptionLevel: "active",
      ttl: 3600,
    });
  });
});
