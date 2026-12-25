import { describe, it, expect, vi, beforeEach } from "vitest";

const { createFaceTemplateMock, state } = vi.hoisted(() => ({
  createFaceTemplateMock: vi.fn(async () => ({
    model_version: "yunet2023mar+auraface-v1+minifasnet-v2v1se/1",
    faces_detected: 0,
    accepted: false,
    rejection_reasons: ["NO_FACE_DETECTED"],
    template: null,
    quality: null,
    pad: null,
    bbox: null,
    elapsed_ms: 12,
  })),
  state: { currentDeviceKind: "MDVR_STREAM" },
}));

vi.mock("@/lib/attendance/server-policy", () => ({ isFaceIdOnForBus: async () => true }));
vi.mock("@/lib/gate/evidence", () => ({
  readEvidence: vi.fn(async () => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])),
}));

vi.mock("@/lib/face/client", async () => {
  const real = await vi.importActual<any>("@/lib/face/client");
  return {
    ...real,
    createFaceTemplate: createFaceTemplateMock,
  };
});

vi.mock("@/lib/supabaseClient", () => {
  const makeChain = (table: string) => {
    const c: any = {
      select: () => c,
      insert: () => c,
      update: () => c,
      eq: () => c,
      neq: () => c,
      order: () => c,
      limit: () => c,
      maybeSingle: async () => {
        if (table === "buses") return { data: { id: 37, bus_number: 37 }, error: null };
        if (table === "gate_devices") return { data: { kind: state.currentDeviceKind }, error: null };
        return { data: null, error: null };
      },
      single: async () => ({ data: null, error: null }),
      then: (res: any) => res({ data: [], error: null }),
    };
    return c;
  };
  return {
    supabaseAdmin: { from: makeChain },
    db: { from: makeChain },
  };
});

import { processCapture } from "@/lib/gate/processor";
import { MdvrConfigInputSchema } from "@/lib/manager/bus-monitor";

const sampleCapture: any = {
  id: "cap-mdvr-1",
  device_id: "dev-mdvr-37",
  bus_id: 37,
  trip_id: null,
  door: "CABIN",
  captured_at: "2026-11-30T07:30:00.000Z",
  latitude: 29.374373,
  longitude: 79.53111,
  gps_accuracy_m: 10,
  evidence_blob_key: "gate-evidence/2026-11-30/bus-37/cabin.jpg",
  attempts: 0,
};

describe("MDVR processor & Bus Monitor schemas", () => {
  beforeEach(() => {
    createFaceTemplateMock.mockClear();
  });

  it("keeps anti-spoof (PAD) on for MDVR_STREAM devices too", async () => {
    state.currentDeviceKind = "MDVR_STREAM";
    await processCapture(sampleCapture);
    expect(createFaceTemplateMock).toHaveBeenCalledTimes(1);
    expect(createFaceTemplateMock).toHaveBeenCalledWith(expect.any(Buffer), { requestId: "cap-mdvr-1" });
  });

  it("keeps PAD enabled for non-MDVR devices such as PI_GATE", async () => {
    state.currentDeviceKind = "PI_GATE";
    await processCapture(sampleCapture);
    expect(createFaceTemplateMock).toHaveBeenCalledTimes(1);
    expect(createFaceTemplateMock).toHaveBeenCalledWith(expect.any(Buffer), {
      requestId: "cap-mdvr-1",
    });
  });

  it("validates MDVR configuration input bounds", () => {
    expect(
      MdvrConfigInputSchema.safeParse({
        deviceIdNo: "1001",
        snapshotIntervalS: 300,
      }).success
    ).toBe(true);

    expect(MdvrConfigInputSchema.safeParse({ deviceIdNo: "", snapshotIntervalS: 300 }).success).toBe(false);
    expect(MdvrConfigInputSchema.safeParse({ deviceIdNo: "1001", snapshotIntervalS: 5 }).success).toBe(false);
  });
});
