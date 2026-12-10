import { describe, expect, it } from "vitest";
import { isRingTag, remainingRingTargets, RING_REPEATS } from "@/lib/push/ring-rules";
describe("call-style alerts", () => {
  it("only SOS and roll call tags ring", () => {
    expect(isRingTag("sos-iss_abc123")).toBe(true);
    expect(isRingTag("rollcall-trip-1")).toBe(true);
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
});
