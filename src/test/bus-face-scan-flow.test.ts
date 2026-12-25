import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * End-to-end path of "Scan my face on the bus" on the server, with fakes for Lagaam (captureCameraPart), the face
 * service (analyzeImage) and the database: booking of the shift now → recorder online → picture → face match →
 * attendance row + booking BOARDED.
 */
const st = vi.hoisted(() => ({
  tables: {} as Record<string, any[]>,
  writes: [] as { table: string; op: string; values: any }[],
  deletedKeys: [] as string[],
  writeError: null as any,
  match: true,
  captureFails: [] as string[],
  faces: 1,
  faceEntries: null as any[] | null,
  pilotBuses: null as number[] | null, // null = Face ID on every bus
  policyCalls: [] as unknown[],
}));
vi.mock("@/lib/attendance/server-policy", () => ({
  isFaceIdOnForBus: async (busId: unknown) => (st.policyCalls.push(busId), st.pilotBuses === null || st.pilotBuses.includes(Number(busId))),
}));

vi.mock("@/lib/supabaseClient", () => {
  const q = (table: string) => {
    const self: any = {
      select: () => self, eq: () => self, neq: () => self, is: () => self, in: () => self, not: () => self, order: () => self, limit: () => self,
      maybeSingle: async () => ({ data: (st.tables[table] || [])[0] ?? null, error: null }),
      upsert: async (values: any) => (st.writes.push({ table, op: "upsert", values }), { error: st.writeError }),
      insert: (values: any) => (
        st.writes.push({ table, op: "insert", values }),
        {
          select: () => ({
            maybeSingle: async () => ({ data: { id: "inc-1" }, error: null }),
          }),
        }
      ),
      update: (values: any) => (st.writes.push({ table, op: "update", values }), { eq: () => ({ neq: async () => ({ error: st.writeError }) }) }),
      then: (r: any) => r({ data: st.tables[table] || [], error: null }),
    };
    return self;
  };
  const client = {
    from: q,
    rpc: async (fn: string) =>
      fn === "match_face_v2" ? { data: st.match ? [{ student_id: "s1", distance: 0.3 }] : [], error: null } : { data: { ok: true, changed: false }, error: null },
  };
  return { supabaseAdmin: client, db: client };
});
vi.mock("@/lib/redis", () => ({ cacheGet: async () => null, cacheSet: async () => {}, cacheDel: async (k: string) => { st.deletedKeys.push(k); } }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: async () => {} }));
vi.mock("@/lib/mdvr/frame", () => {
  class FrameError extends Error {}
  const captureCameraPart = async (_d: string, ch: number) => {
    if (st.captureFails.includes(`CH${ch + 1}`)) throw new FrameError("no video");
    return Buffer.alloc(20_000, 0x47);
  };
  return {
    FrameError,
    captureCameraPart,
    captureCameraClip: async (d: string, ch: number) => ({
      data: await captureCameraPart(d, ch),
      contentType: "video/x-flv" as const,
    }),
  };
});
vi.mock("@/lib/face/client", () => {
  class FaceServiceError extends Error {}
  return {
    FaceServiceError,
    toVectorLiteral: () => "[0]",
    cosineDistance: (a: number[], b: number[]) => 1 - a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0),
    analyzeImage: async () => ({
      model_version: "m1",
      faces:
        st.faceEntries ??
        Array.from({ length: st.faces }, () => ({ template: [0.1], quality: { reasons: [] }, pad: { passed: true } })),
    }),
  };
});
vi.mock("@/lib/gate/processor", () => ({
  getMatchThreshold: async () => 0.55,
  parseVector: (v: unknown) => (Array.isArray(v) ? v.map(Number) : typeof v === "string" && v.startsWith("[") ? v.slice(1, -1).split(",").map(Number) : null),
}));

import { runPassiveFaceScan, scanStudentOnBus } from "@/lib/mdvr/bus-camera";

const nowIst = new Date(Date.now() + 5.5 * 3600_000);
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
const nowMin = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes();

beforeEach(() => {
  st.writes = [];
  st.deletedKeys = [];
  st.writeError = null;
  st.match = true;
  st.captureFails = [];
  st.faces = 1;
  st.faceEntries = null;
  st.pilotBuses = null;
  st.policyCalls = [];
  st.tables = {
    // Shift started 10 minutes ago and runs another hour: "happening now".
    bus_reservations: [{ id: "r1", bus_id: 4, trip_id: "t1", shift_id: "sh1", chosen_seat: "B3", status: "ASSIGNED", shifts: { start_time: hhmm(Math.max(0, nowMin - 10)), end_time: hhmm(Math.min(1439, nowMin + 60)) } }],
    buses: [{ bus_number: 4 }],
    mdvr_device_config: [
      {
        bus_id: 4,
        device_id_no: "118202502855",
        channel_names: ["CH1", "CH2"],
        camera_functions: { CH1: { face: true, headcount: false, seats: false, intervalS: 60, crewAllowance: 2 }, CH2: { face: true, headcount: false, seats: false, intervalS: 60, crewAllowance: 2 } },
        online: true,
        last_latitude: null,
        last_longitude: null,
        last_gps_at: null,
      },
    ],
    face_templates: [{ id: "f1" }],
  };
});

describe("face scan on the bus, end to end", () => {
  it("marks the student boarded on the booking's run", async () => {
    const r = await scanStudentOnBus("s1", {});
    expect(r).toMatchObject({ ok: true, busNumber: 4, seatNumber: "B3", channel: "CH1" });
    const att = st.writes.find((w) => w.table === "attendance_records");
    expect(att?.values).toMatchObject({ student_id: "s1", trip_id: "t1", reservation_id: "r1", status: "BOARDED", method: "BIOMETRIC_FACE_ID" });
    expect(st.writes.find((w) => w.table === "bus_reservations")?.values.status).toBe("BOARDED");
  });
  it("tries the second face camera when the first gives no picture", async () => {
    st.captureFails = ["CH1"];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: true, channel: "CH2" });
  });
  it("says so when both cameras give no picture", async () => {
    st.captureFails = ["CH1", "CH2"];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: false, code: "CAMERA_ERROR", retry: true });
  });
  it("does not claim success when the attendance could not be saved", async () => {
    st.writeError = { message: "db down" };
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: false, code: "SAVE_ERROR" });
  });
  it("refuses with the bus off, no Face ID, or no match", async () => {
    st.tables.mdvr_device_config[0].online = false;
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ code: "RECORDER_OFFLINE", retry: true });
    st.tables.mdvr_device_config[0].online = true;
    st.tables.face_templates = [];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ code: "NOT_ENROLLED" });
    st.tables.face_templates = [{ id: "f1" }];
    st.match = false;
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ code: "NO_MATCH" });
    expect(st.writes.some((w) => w.table === "bus_security_incidents" && w.values?.metadata?.source === "BUS_FACE_SCAN" && w.values?.metadata?.reason === "NO_MATCH")).toBe(true);
    st.faces = 0;
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ code: "NO_FACE" });
  });
  it("refuses outside the shift", async () => {
    st.tables.bus_reservations[0].shifts = { start_time: hhmm((nowMin + 300) % 1440), end_time: hhmm((nowMin + 360) % 1440) };
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ code: "NO_TRIP" });
    expect(st.deletedKeys).toContain("busscan:rate:s1");
  });
  it("matches locally against stored embeddings and reports FACE_TOO_SMALL when skipped", async () => {
    st.tables.face_templates = [{ id: "f1", model_version: "m1", embedding: "[1,0]" }];
    st.faceEntries = [{ template: [0.9, 0.1], quality: { reasons: [] }, pad: { passed: true } }];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: true, busNumber: 4, channel: "CH1" });

    st.faceEntries = [{ template: null, quality: { reasons: ["FACE_TOO_SMALL"] }, pad: null }];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: false, code: "FACE_TOO_SMALL" });
  });
});

describe("passive low-speed face scan", () => {
  it("skips when moving fast (>= 10 km/h)", async () => {
    expect(await runPassiveFaceScan({ busId: 4, busNumber: 4 }, { online: true, speedKmh: 24 })).toMatchObject({ ran: false, reason: "moving fast" });
  });
  it("auto-boards a booked student and alerts on an unverified face when slowing down", async () => {
    st.tables.trips = [{ id: "t1", conductor_id: null, shift_id: "sh1" }];
    st.tables.bus_reservations[0].student_id = "s1";
    st.tables.face_templates = [{ student_id: "s1", model_version: "m1", embedding: "[1,0]" }];
    st.faceEntries = [
      { template: [0.99, 0.01], quality: { reasons: [] }, pad: { passed: true } },
      { template: [0, 1], quality: { reasons: [] }, pad: { passed: true } },
    ];
    const r = await runPassiveFaceScan({ busId: 4, busNumber: 4 }, { online: true, speedKmh: 4, latitude: 29.37, longitude: 79.53 });
    expect(r).toMatchObject({ ran: true, autoBoarded: 1, alerts: 1 });
    const att = st.writes.find((w) => w.table === "attendance_records");
    expect(att?.values).toMatchObject({ verified_by: "Bus camera CH1 (auto)", latitude: 29.37, longitude: 79.53 });
    expect(st.writes.some((w) => w.table === "bus_security_incidents" && w.values?.metadata?.source === "PASSIVE_BUS_SCAN" && w.values?.metadata?.reason === "UNVERIFIED_RIDER")).toBe(true);
  });
});
describe("Face ID pilot", () => {
  it("refuses a student whose bus is not in the pilot, without retry, and frees the rate key", async () => {
    st.pilotBuses = [7];
    const r = await scanStudentOnBus("s1", {});
    expect(r).toEqual({ ok: false, code: "NOT_PILOT", message: "Face ID is not on for your bus yet. Use “Mark me on the bus”.", retry: false });
    expect(st.policyCalls).toEqual([4]);
    expect(st.deletedKeys).toContain("busscan:rate:s1");
    expect(st.writes.some((w) => w.table === "attendance_records")).toBe(false);
  });
  it("scans as usual when the student's bus is in the pilot", async () => {
    st.pilotBuses = [4];
    expect(await scanStudentOnBus("s1", {})).toMatchObject({ ok: true, busNumber: 4 });
  });
  it("passive scan skips a bus outside the pilot", async () => {
    st.pilotBuses = [7];
    expect(await runPassiveFaceScan({ busId: 4, busNumber: 4 }, { online: true, speedKmh: 4 })).toEqual({ ran: false, reason: "not a Face ID bus" });
  });
});
