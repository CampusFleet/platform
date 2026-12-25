import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
/**
 * Face ID pilot on the gate cameras: a bus outside `faceIdBusIds` gets no Face ID attendance and no intruder
 * handling. The capture routes refuse with 403 METHOD_DISABLED and the processor closes queued captures quietly.
 */
const st = vi.hoisted(() => ({
  campusFaceId: true,
  pilotBuses: [9] as number[],
  ingested: 0,
  updates: [] as { table: string; values: any }[],
  faceServiceCalls: 0,
}));
vi.mock("@/lib/attendance/server-policy", async () => {
  const real = await vi.importActual<any>("@/lib/attendance/server-policy");
  return {
    ...real,
    isBoardingMethodOn: async () => st.campusFaceId,
    isFaceIdOnForBus: async (busId: unknown) => st.campusFaceId && st.pilotBuses.includes(Number(busId)),
  };
});
vi.mock("@vercel/functions", () => ({ waitUntil: () => {} }));
vi.mock("@/lib/gate/device-auth", () => ({
  hasDeviceSignature: () => true,
  authenticateDevice: async () => ({ ok: true, device: { id: "dev-1", bus_id: 7, door: "BOTH", kind: "PI_GATE" } }),
  touchDevice: async () => {},
}));
vi.mock("@/lib/gate/ingest", () => ({
  MAX_BATCH: 20,
  resolvePhoneDevice: async () => ({ error: "unused" }),
  ingestCaptures: async () => ((st.ingested += 1), { accepted: [], rejected: [] }),
}));
vi.mock("@/lib/gate/ops-events", () => ({ publishOpsEvent: async () => {} }));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: async () => null }));
vi.mock("@/lib/face/client", async () => {
  const real = await vi.importActual<any>("@/lib/face/client");
  return { ...real, createFaceTemplate: async () => ((st.faceServiceCalls += 1), { faces_detected: 0, accepted: false, rejection_reasons: [] }) };
});
vi.mock("@/lib/gate/evidence", () => ({ readEvidence: async () => Buffer.from([0xff, 0xd8, 0xff]) }));
vi.mock("@/lib/supabaseClient", () => {
  const chain = (table: string) => {
    const c: any = {
      select: () => c, eq: () => c, neq: () => c, order: () => c, limit: () => c, insert: () => c,
      update: (values: any) => (st.updates.push({ table, values }), c),
      maybeSingle: async () => ({ data: null, error: null }),
      then: (r: any) => r({ data: [], error: null }),
    };
    return c;
  };
  return { supabaseAdmin: { from: chain, rpc: async () => ({ data: null, error: null }) }, db: { from: chain } };
});
import { POST as capturesPost } from "@/app/api/gate/captures/route";
import { POST as heartbeatPost } from "@/app/api/gate/heartbeat/route";
import { NOT_FACE_ID_BUS, processCapture } from "@/lib/gate/processor";
const capturesReq = () =>
  new NextRequest("http://localhost/api/gate/captures", {
    method: "POST",
    body: JSON.stringify({ captures: [{ idempotencyKey: "k-00000001", door: "IN", capturedAt: new Date().toISOString(), image: "x" }] }),
  });
beforeEach(() => {
  st.campusFaceId = true;
  st.pilotBuses = [9];
  st.ingested = 0;
  st.updates = [];
  st.faceServiceCalls = 0;
});
describe("gate cameras on a bus outside the Face ID pilot", () => {
  it("refuses captures with 403 METHOD_DISABLED and a bus message, storing nothing", async () => {
    const res = await capturesPost(capturesReq());
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toMatchObject({ code: "METHOD_DISABLED", method: "faceId" });
    expect(body.message).toMatch(/not on for this bus/);
    expect(st.ingested).toBe(0);
  });
  it("accepts captures from a pilot bus", async () => {
    st.pilotBuses = [7];
    const res = await capturesPost(capturesReq());
    expect(res.status).toBe(200);
    expect(st.ingested).toBe(1);
  });
  it("keeps the campus-off message when Face ID is off for the whole campus", async () => {
    st.campusFaceId = false;
    const body = await (await capturesPost(capturesReq())).json();
    expect(body.message).toMatch(/switched off by the transport office/);
  });
  it("heartbeat tells the device not to capture", async () => {
    const res = await heartbeatPost(new NextRequest("http://localhost/api/gate/heartbeat", { method: "POST", body: "{}" }));
    expect((await res.json()).config.captureEnabled).toBe(false);
    st.pilotBuses = [7];
    const on = await heartbeatPost(new NextRequest("http://localhost/api/gate/heartbeat", { method: "POST", body: "{}" }));
    expect((await on.json()).config.captureEnabled).toBe(true);
  });
  it("processor closes a queued capture without calling the face service", async () => {
    const r = await processCapture({
      id: "cap-1", device_id: "dev-1", bus_id: 7, trip_id: null, door: "IN", captured_at: new Date().toISOString(),
      latitude: null, longitude: null, gps_accuracy_m: null, evidence_blob_key: "k", attempts: 0,
    } as any);
    expect(r).toEqual({ id: "cap-1", status: "REJECTED", error: NOT_FACE_ID_BUS });
    expect(st.faceServiceCalls).toBe(0);
    expect(st.updates.find((u) => u.table === "gate_captures")?.values).toMatchObject({ status: "REJECTED", error: NOT_FACE_ID_BUS });
    expect(st.updates.some((u) => u.table === "bus_security_incidents")).toBe(false);
  });
});
