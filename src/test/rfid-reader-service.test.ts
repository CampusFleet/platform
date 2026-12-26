import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";
import { openBase, x25519PublicKey } from "@/lib/device-setup/hpke";
import { HPKE_INFO, bytesToUuid, decodeEnvelopeContent } from "@/lib/rfid-reader/shared/protocol";

/** Engineer setup service (src/lib/rfid-reader/service.ts) with the database, Redis and campus scope faked. */

const MASTER = "test-gate-device-master-key-0123456789abcdef";
const store = new Map<string, unknown>();
const st = {
  existing: null as null | { id: string; kind: string; key_version: number },
  rpc: [] as { fn: string; args: any }[],
  rpcResult: { data: [{ device_id: "dev-9", replaced_macs: "11:22:33:44:55:66", moved_from_bus: null }], error: null } as { data: any; error: any },
  audits: [] as any[],
  inScope: new Set<number>([44]),
};

vi.mock("@/lib/redis", () => ({
  redis: { incr: async () => 1, expire: async () => 1 },
  cacheGet: async (k: string) => (store.has(k) ? store.get(k) : null),
  cacheSet: async (k: string, v: unknown) => (store.set(k, v), true),
  cacheDel: async (k: string) => store.delete(k),
}));
vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (table: string) => ({
      select: () => ({
        eq: (col: string, val: unknown) => ({
          maybeSingle: async () => {
            if (table === "buses") return { data: st.inScope.has(Number(val)) ? { id: Number(val), bus_number: 37, registration_no: "UK07PA1234", campus_id: "c1" } : null };
            if (table === "gate_devices") return { data: st.existing };
            return { data: null };
          },
        }),
      }),
    }),
    rpc: async (fn: string, args: any) => {
      st.rpc.push({ fn, args });
      return st.rpcResult;
    },
  },
}));
vi.mock("@/lib/security/campus-scope", () => ({
  getCampusFleet: async () => ({ all: false, busOk: (id: number) => st.inScope.has(id), routeOk: () => true }),
  getCampusScope: async () => ({ all: false, campusIds: ["c1"] }),
}));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async (_a: unknown, e: unknown) => (st.audits.push(e), true)), actorFromSession: () => ({}) }));
vi.mock("@/lib/attendance/server-policy", () => ({ getAttendancePolicy: async () => null }));
vi.mock("@/lib/rfid-reader/cards", () => ({ unknownCardsFor: async () => [] }));

import { beginReaderSetup, confirmReaderSetup, readerApiBase } from "@/lib/rfid-reader/service";
import { readerDeviceKey, setupProof } from "@/lib/rfid-reader/keys";

const session = { userId: "eng-1", role: "transport_engineer" };
const boardSk = crypto.randomBytes(32);
const device = (over: Record<string, unknown> = {}) => ({
  protocol: 1,
  chip: "ESP32",
  mac: "24:6f:28:ab:cd:ef",
  publicKey: x25519PublicKey(boardSk).toString("base64url"),
  nonce: Buffer.alloc(16, 7).toString("base64url"),
  firmwareVersion: "1.0.0",
  ...over,
});

let prev: Record<string, string | undefined>;
beforeEach(() => {
  prev = { m: process.env.GATE_DEVICE_MASTER_KEY, u: process.env.NEXT_PUBLIC_APP_URL };
  process.env.GATE_DEVICE_MASTER_KEY = MASTER;
  process.env.NEXT_PUBLIC_APP_URL = "https://campusfleet.vercel.app";
  store.clear();
  st.existing = null;
  st.rpc = [];
  st.audits = [];
  st.inScope = new Set([44]);
  st.rpcResult = { data: [{ device_id: "dev-9", replaced_macs: "11:22:33:44:55:66", moved_from_bus: null }], error: null };
});
afterEach(() => {
  process.env.GATE_DEVICE_MASTER_KEY = prev.m;
  process.env.NEXT_PUBLIC_APP_URL = prev.u;
});

describe("beginReaderSetup", () => {
  it("seals the next key version to the board; only the board can open it", async () => {
    st.existing = { id: "dev-9", kind: "ESP32_RFID", key_version: 3 };
    const r = await beginReaderSetup(session, { busId: 44, device: device() });
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ busNumber: 37, keyVersion: 4 });
    const pt = openBase({ envelope: Buffer.from(r.envelope, "base64url"), skR: boardSk, info: Buffer.from(HPKE_INFO) })!;
    const e = decodeEnvelopeContent(pt)!;
    expect(bytesToUuid(e.setupId)).toBe(r.setupId);
    expect(e).toMatchObject({ mac: "24:6F:28:AB:CD:EF", busId: 44, busNumber: "37", keyVersion: 4, apiBase: "https://campusfleet.vercel.app" });
    expect(Buffer.from(e.deviceKey).equals(readerDeviceKey("24:6F:28:AB:CD:EF", 4, MASTER))).toBe(true);
    // The response itself carries no key.
    expect(JSON.stringify(r)).not.toContain(Buffer.from(e.deviceKey).toString("hex"));
    expect(store.get(`rfid-reader:setup:${r.setupId}`)).toMatchObject({ busId: 44, mac: "24:6F:28:AB:CD:EF", keyVersion: 4, createdBy: "eng-1" });
  });

  it("refuses a bus of another campus, a bad board key, a non-ESP32 and a MAC paired as a camera", async () => {
    expect(await beginReaderSetup(session, { busId: 45, device: device() })).toMatchObject({ ok: false, status: 404 });
    expect(await beginReaderSetup(session, { busId: 44, device: device({ publicKey: "AAAA" }) })).toMatchObject({ ok: false, code: "BAD_DEVICE" });
    expect(await beginReaderSetup(session, { busId: 44, device: device({ chip: "ESP32-S3" }) })).toMatchObject({ ok: false, code: "WRONG_CHIP" });
    st.existing = { id: "cam-1", kind: "PI_GATE", key_version: 1 };
    expect(await beginReaderSetup(session, { busId: 44, device: device() })).toMatchObject({ ok: false, status: 409, code: "MAC_IN_USE" });
  });

  it("gives the board no key while the database cannot activate readers", async () => {
    st.rpcResult = { data: null, error: { code: "PGRST202", message: "Could not find the function public.remove_rfid_reader" } };
    expect(await beginReaderSetup(session, { busId: 44, device: device() })).toMatchObject({ ok: false, status: 503, code: "NOT_READY" });
    expect(Array.from(store.keys()).some((k) => k.startsWith("rfid-reader:setup:"))).toBe(false);
  });
});

describe("confirmReaderSetup", () => {
  async function started() {
    const r = await beginReaderSetup(session, { busId: 44, device: device() });
    if (!r.ok) throw new Error(r.error);
    const proof = setupProof(readerDeviceKey("24:6F:28:AB:CD:EF", r.keyVersion, MASTER), r.setupId, 44, r.keyVersion).toString("hex");
    return { setupId: r.setupId, proof, keyVersion: r.keyVersion };
  }

  it("activates the reader once the board's proof matches", async () => {
    const s = await started();
    const r = await confirmReaderSetup(session, { setupId: s.setupId, proof: s.proof });
    expect(r).toMatchObject({ ok: true, busNumber: 37, keyVersion: 1, replacedReader: "11:22:33:44:55:66", movedFromBus: null });
    expect(st.rpc.filter((c) => c.fn === "activate_rfid_reader")).toEqual([
      { fn: "activate_rfid_reader", args: { p_bus_id: 44, p_mac: "24:6F:28:AB:CD:EF", p_key_version: 1, p_actor: "eng-1", p_firmware: "1.0.0" } },
    ]);
    expect(st.audits.at(-1)).toMatchObject({ action: "RFID_READER_SET_UP" });
    // A finished setup cannot be confirmed twice.
    expect(await confirmReaderSetup(session, { setupId: s.setupId, proof: s.proof })).toMatchObject({ ok: false, status: 410 });
  });

  it("refuses a wrong proof, another engineer's setup and a stale setup", async () => {
    const s = await started();
    expect(await confirmReaderSetup(session, { setupId: s.setupId, proof: "0".repeat(32) })).toMatchObject({ ok: false, code: "BAD_PROOF" });
    expect(st.audits.at(-1)).toMatchObject({ action: "RFID_READER_SETUP_REJECTED" });
    expect(await confirmReaderSetup({ userId: "eng-2", role: "transport_engineer" }, { setupId: s.setupId, proof: s.proof })).toMatchObject({ ok: false, status: 410 });
    st.rpcResult = { data: null, error: { message: "RFID_READER_STALE_SETUP" } };
    expect(await confirmReaderSetup(session, { setupId: s.setupId, proof: s.proof })).toMatchObject({ ok: false, code: "STALE_SETUP" });
  });

  it("says so plainly when the database does not have the reader functions yet", async () => {
    const s = await started();
    st.rpcResult = { data: null, error: { code: "PGRST202", message: "Could not find the function public.activate_rfid_reader" } };
    expect(await confirmReaderSetup(session, { setupId: s.setupId, proof: s.proof })).toMatchObject({ ok: false, status: 503, code: "NOT_READY" });
  });
});

describe("readerApiBase", () => {
  it("is this deployment's https origin, never a path or plain http", () => {
    expect(readerApiBase()).toBe("https://campusfleet.vercel.app");
    process.env.NEXT_PUBLIC_APP_URL = "https://fleet.gehu.ac.in/";
    expect(readerApiBase()).toBe("https://fleet.gehu.ac.in");
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    expect(readerApiBase()).toBe("https://campusfleet.vercel.app");
    process.env.NEXT_PUBLIC_APP_URL = "https://example.com/app";
    expect(readerApiBase()).toBe("https://campusfleet.vercel.app");
  });
});
