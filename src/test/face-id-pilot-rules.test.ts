import { beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeLocks } from "@/lib/attendance/locks";
/**
 * Face ID pilot rules outside the bus: pass activation needs Face ID only when Face ID covers every bus,
 * the driver console shows the gate camera only on Face ID buses, and the Settings card shows for students
 * without Face ID.
 */
const st = vi.hoisted(() => ({ locks: null as any, enrolled: false, whereSeen: [] as unknown[] }));
vi.mock("@/lib/attendance/server-policy", async () => {
  const { faceIdRequiredAtOnboarding } = await vi.importActual<any>("@/lib/attendance/locks");
  return {
    isFaceIdRequiredAtOnboarding: async (where: unknown) => (st.whereSeen.push(where), faceIdRequiredAtOnboarding(st.locks)),
  };
});
vi.mock("@/lib/supabaseClient", () => {
  const chain = (table: string) => {
    const c: any = {
      select: () => c, eq: () => c, is: () => c, order: () => c, limit: () => c,
      maybeSingle: async () => ({ data: table === "biometric_consents" && st.enrolled ? { withdrawn_at: null } : null, error: null }),
      then: (r: any) => r({ count: table === "face_templates" && st.enrolled ? 2 : 0, error: null }),
    };
    return c;
  };
  return { supabaseAdmin: { from: chain }, db: { from: chain } };
});
import { faceIdRequiredButMissing } from "@/lib/face/status";
import { showDriverGateCamera } from "@/lib/driver/gate-camera";
import { showFaceIdSettingsCard } from "@/components/portal/FaceIdSettingsCard";
const allBuses = normalizeLocks({ gps: true, faceId: true, faceIdBusIds: [] });
const pilot = normalizeLocks({ gps: true, faceId: true, faceIdBusIds: [4, 9] });
const off = normalizeLocks({ gps: true, faceId: false });
beforeEach(() => {
  st.enrolled = false;
  st.whereSeen = [];
});
describe("FACE_ID_REQUIRED at onboarding / pass activation", () => {
  it("is required when Face ID runs on every bus and the student has none", async () => {
    st.locks = allBuses;
    expect(await faceIdRequiredButMissing("s1")).toBe(true);
    expect(st.whereSeen).toEqual([{ studentId: "s1" }]);
  });
  it("is not required during a pilot on some buses", async () => {
    st.locks = pilot;
    expect(await faceIdRequiredButMissing("s1")).toBe(false);
  });
  it("is not required when Face ID is off, or when the student already has it", async () => {
    st.locks = off;
    expect(await faceIdRequiredButMissing("s1")).toBe(false);
    st.locks = allBuses;
    st.enrolled = true;
    expect(await faceIdRequiredButMissing("s1")).toBe(false);
  });
});
describe("driver console gate camera", () => {
  it("shows on every bus when Face ID covers all buses", () => {
    expect(showDriverGateCamera(allBuses, 4)).toBe(true);
    expect(showDriverGateCamera(allBuses, 12)).toBe(true);
  });
  it("shows only on pilot buses during a pilot", () => {
    expect(showDriverGateCamera(pilot, 4)).toBe(true);
    expect(showDriverGateCamera(pilot, "9")).toBe(true);
    expect(showDriverGateCamera(pilot, 12)).toBe(false);
  });
  it("hides when Face ID is off or the trip has no bus", () => {
    expect(showDriverGateCamera(off, 4)).toBe(false);
    expect(showDriverGateCamera(allBuses, null)).toBe(false);
  });
});
describe("Settings Face ID card", () => {
  it("shows for a student without Face ID or with old consent, only while Face ID is on", () => {
    expect(showFaceIdSettingsCard(true, { enrolled: false, needsReconsent: false })).toBe(true);
    expect(showFaceIdSettingsCard(true, { enrolled: true, needsReconsent: true })).toBe(true);
    expect(showFaceIdSettingsCard(true, { enrolled: true, needsReconsent: false })).toBe(false);
    expect(showFaceIdSettingsCard(false, { enrolled: false, needsReconsent: false })).toBe(false);
    expect(showFaceIdSettingsCard(true, null)).toBe(false);
  });
});
