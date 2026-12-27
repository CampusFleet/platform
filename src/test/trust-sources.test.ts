import { beforeEach, describe, expect, it, vi } from "vitest";
/**
 * Trust incident sources on the Face ID paths (docs/STUDENT_TRUST.md): a gate camera boarding on another bus than the
 * booked one adds one WRONG_BUS incident; a bus face scan refused as a spoof adds one FACE_SPOOF incident for the
 * student who asked for it. A failing incident write never changes the boarding result.
 * The RFID (RFID_REPEAT_TAP, WRONG_BUS) and GPS / door (FAKE_GPS, DOOR_CODE_FAR) sources are covered in
 * rfid-reader-ingest.test.ts and boarding-self-check-in-routes.test.ts.
 */
const st = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  writes: [] as { table: string; op: string; values: any }[],
  flags: [] as any[],
  flagMode: "ok" as "ok" | "throw" | "null",
  template: null as any,
  faceEntries: [] as any[],
}));
vi.mock("@/lib/trust/flags", () => ({
  addFlag: vi.fn(async (input: any) => {
    st.flags.push(input);
    if (st.flagMode === "throw") throw new Error("db down");
    return st.flagMode === "null" ? null : { id: "flag-1", created: true };
  }),
}));
vi.mock("@/lib/attendance/server-policy", () => ({ isFaceIdOnForBus: async () => true }));
vi.mock("@/lib/supabaseClient", () => {
  const q = (table: string) => {
    let single = false;
    const self: any = {
      select: () => self, eq: () => self, neq: () => self, is: () => self, in: () => self, not: () => self, gte: () => self, lte: () => self, order: () => self, limit: () => self,
      maybeSingle: () => ((single = true), self),
      single: () => ((single = true), self),
      insert: (values: any) => (st.writes.push({ table, op: "insert", values }), self),
      upsert: (values: any) => (st.writes.push({ table, op: "upsert", values }), self),
      update: (values: any) => (st.writes.push({ table, op: "update", values }), self),
      then: (resolve: any, reject?: any) => {
        const rows = st.tables[table] || [];
        const wrote = st.writes.length && st.writes[st.writes.length - 1].table === table;
        const data = single ? (rows[0] ?? (wrote ? { id: `${table}-new` } : null)) : rows;
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return self;
  };
  const client = {
    from: q,
    rpc: async (fn: string) => (fn === "match_face_v2" ? { data: [{ student_id: "s1", distance: 0.3 }], error: null } : { data: null, error: null }),
  };
  return { supabaseAdmin: client, db: client };
});
vi.mock("@/lib/redis", () => ({ redis: null, cacheGet: async () => null, cacheSet: async () => true, cacheDel: async () => true }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: async () => ({ inserted: 0 }) }));
vi.mock("@/lib/gate/ops-events", () => ({ publishOpsEvent: async () => {} }));
vi.mock("@/lib/gate/evidence", () => ({ readEvidence: async () => Buffer.from([0xff, 0xd8, 0xff]), storeEvidence: async () => null, isJpeg: () => true }));
vi.mock("@/lib/trips/auto-run-server", () => ({ autoRunTrip: async () => null }));
vi.mock("@/lib/boarding/check-in", () => ({
  findRideNow: vi.fn(async () => ({ bookingId: "bk-own", busId: 3, busNumber: "21", status: "CONFIRMED" })),
}));
vi.mock("@/lib/mdvr/frame", () => {
  class FrameError extends Error {}
  return { FrameError, captureCameraPart: async () => Buffer.alloc(100), captureCameraClip: async () => ({ data: Buffer.alloc(100), contentType: "video/x-flv" }) };
});
vi.mock("@/lib/face/client", () => {
  class FaceServiceError extends Error {
    retryable = false;
  }
  return {
    FaceServiceError,
    toVectorLiteral: () => "[0]",
    cosineDistance: (a: number[], b: number[]) => 1 - a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0),
    createFaceTemplate: async () => st.template,
    analyzeImage: async () => ({ model_version: "m1", faces: st.faceEntries }),
  };
});
import { processCapture } from "@/lib/gate/processor";
import { scanStudentOnBus } from "@/lib/mdvr/bus-camera";

const capture = () =>
  ({
    id: "cap-1", device_id: "dev-1", bus_id: 9, trip_id: null, door: "IN", captured_at: new Date().toISOString(),
    latitude: null, longitude: null, gps_accuracy_m: null, evidence_blob_key: "k", attempts: 0, motion_hint: null, speed_kmh: null,
  }) as any;
const nowIst = new Date(Date.now() + 5.5 * 3600_000);
const nowMin = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;

beforeEach(() => {
  st.writes = [];
  st.flags = [];
  st.flagMode = "ok";
  st.template = { accepted: true, template: [0.1, 0.2], model_version: "m1", quality: { passed: true, score: 0.9 }, pad: { real_score: 0.9 }, rejection_reasons: [] };
  st.faceEntries = [];
  st.tables = { face_match_config: [{ threshold: 0.55 }], buses: [{ id: 9, bus_number: 12 }] };
});

describe("gate camera (processCapture)", () => {
  it("a matched student boarding another bus → WRONG_BUS_BOARDING incident + one WRONG_BUS trust incident on their own booking", async () => {
    const r = await processCapture(capture());
    expect(r).toMatchObject({ status: "DECIDED", outcome: "WRONG_BUS" });
    expect(st.writes.some((w) => w.table === "bus_security_incidents" && w.values.incident_type === "WRONG_BUS_BOARDING")).toBe(true);
    expect(st.flags).toHaveLength(1);
    expect(st.flags[0]).toMatchObject({ studentId: "s1", kind: "WRONG_BUS", busId: 9, bookingId: "bk-own", bump: true, details: { source: "face", busNumber: "12", bookedBusNumber: "21" } });
  });
  it.each(["throw", "null"] as const)("a failing incident write (%s) does not change the decision", async (mode) => {
    st.flagMode = mode;
    expect(await processCapture(capture())).toMatchObject({ status: "DECIDED", outcome: "WRONG_BUS" });
    expect(st.flags).toHaveLength(1);
  });
  it("a spoof without a matched student adds no trust incident", async () => {
    st.template = { accepted: false, template: null, model_version: "m1", quality: { passed: true }, pad: {}, rejection_reasons: ["PRESENTATION_ATTACK_SUSPECTED"] };
    expect(await processCapture(capture())).toMatchObject({ status: "REJECTED", outcome: "SPOOF_REJECTED" });
    expect(st.writes.some((w) => w.table === "bus_security_incidents" && w.values.incident_type === "LIVENESS_SPOOF_ATTEMPT")).toBe(true);
    expect(st.flags).toHaveLength(0);
  });
});

describe("bus face scan (scanStudentOnBus)", () => {
  beforeEach(() => {
    st.tables = {
      face_match_config: [{ threshold: 0.55 }],
      bus_reservations: [{ id: "r1", bus_id: 4, trip_id: "t1", shift_id: "sh1", chosen_seat: "B3", status: "ASSIGNED", shifts: { start_time: hhmm(Math.max(0, nowMin - 10)), end_time: hhmm(Math.min(1439, nowMin + 60)) } }],
      buses: [{ bus_number: 4 }],
      mdvr_device_config: [
        {
          bus_id: 4, device_id_no: "118202502855", channel_names: ["CH1"], online: true, last_latitude: null, last_longitude: null, last_gps_at: null,
          camera_functions: { CH1: { face: true, headcount: false, seats: false, intervalS: 60, crewAllowance: 2 } },
        },
      ],
      face_templates: [{ id: "f1" }],
    };
    st.faceEntries = [{ template: [0.1], quality: { reasons: [] }, pad: { passed: false } }];
  });
  it("a spoof → SPOOF refusal + one FACE_SPOOF trust incident for the scanning student", async () => {
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: false, code: "SPOOF" });
    expect(st.flags).toHaveLength(1);
    expect(st.flags[0]).toMatchObject({ studentId: "s1", kind: "FACE_SPOOF", busId: 4, bookingId: "r1" });
  });
  it("a failing incident write does not change the refusal", async () => {
    st.flagMode = "throw";
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: false, code: "SPOOF" });
  });
  it("a live face that matches adds no trust incident", async () => {
    st.faceEntries = [{ template: [0.1], quality: { reasons: [] }, pad: { passed: true } }];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: true });
    expect(st.flags).toHaveLength(0);
  });
});
