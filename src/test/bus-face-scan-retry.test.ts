import { describe, expect, it } from "vitest";
import { canRetry } from "@/components/portal/BusFaceScan";

describe("face scan retry button", () => {
  it("shows Try again for problems that can pass", () => {
    for (const code of ["RECORDER_OFFLINE", "TOO_FAR", "NO_FACE", "NO_MATCH", "WAIT", "CAMERA_ERROR", "SERVICE_ERROR", "LOCATION_NEEDED"]) {
      expect(canRetry(code, true)).toBe(true);
    }
    expect(canRetry(undefined, undefined)).toBe(true); // network error
  });
  it("hides it when trying again cannot help", () => {
    for (const code of ["NO_TRIP", "NO_CAMERA", "NOT_ENROLLED"]) expect(canRetry(code, true)).toBe(false);
    expect(canRetry("NO_MATCH", false)).toBe(false);
  });
});
