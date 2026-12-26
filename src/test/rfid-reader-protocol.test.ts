import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deriveKeyPair, openBase, sealBase, x25519PublicKey } from "@/lib/device-setup/hpke";
import { fromBase64Url, toHex } from "@/lib/device-setup/bytes";
import { authenticateDevice } from "@/lib/gate/device-auth";
import {
  DOOR_DISPLAY_PREFIX,
  HPKE_INFO,
  MSG,
  bytesToUuid,
  decodeCard,
  decodeEnvelopeContent,
  decodeInfo,
  decodeReaderLine,
  decodeStatusReply,
  decodeWifiList,
  decodeWifiResult,
  encodeEnvelopeContent,
  encodeReaderFrame,
  encodeStatusReply,
  encodeWifiList,
  encodeWifiResult,
  normalizeCardUid,
  CARD_UID_RE,
  readerLineSplitter,
  uuidToBytes,
  wifiPasswordProblem,
} from "@/lib/rfid-reader/shared/protocol";
import { proofMatches, readerDeviceKey, setupProof } from "@/lib/rfid-reader/keys";
import { buildReaderVectors, VECTOR_INPUT } from "./helpers/rfid-reader-vectors";

const H = (s: string) => Buffer.from(s, "hex");
const FIXTURE = join(process.cwd(), "src/test/fixtures/rfid-reader-vectors.json");

describe("HPKE base mode (RFC 9180 A.1.1, DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-128-GCM)", () => {
  const ikmE = H("7268600d403fce431561aef583ee1613527cff655c1343f29812e66706df3234");
  const ikmR = H("6db9df30aa07dd42ee5e8181afdb977e538f5e1fec8a06223f33f7013e525037");
  const info = H("4f6465206f6e2061204772656369616e2055726e");
  const pt = H("4265617574792069732074727574682c20747275746820626561757479");
  const aad = H("436f756e742d30");

  it("derives the RFC key pairs", () => {
    expect(toHex(deriveKeyPair(ikmE).pk)).toBe("37fda3567bdbd628e88668c3c8d7e97d1d1253b6d4ea6d44c150f741f1bf4431");
    const r = deriveKeyPair(ikmR);
    expect(toHex(r.sk)).toBe("4612c550263fc8ad58375df3f557aac531d26850903e55a9f23f21d8534e8ac8");
    expect(toHex(r.pk)).toBe("3948cfe0ad1ddb695d780e59077195da6c56506b027329794ab02bca80815c4d");
  });

  it("seals to the RFC ciphertext and opens it again", () => {
    const r = deriveKeyPair(ikmR);
    const env = sealBase({ pkR: r.pk, info, aad, plaintext: pt, ikmE });
    expect(toHex(env.subarray(32))).toBe("f938558b5d72f1a23810b4be2ab4f84331acc02fc97babc53a52ae8218a355a96d8770ac83d07bea87e13c512a");
    expect(openBase({ envelope: env, skR: r.sk, info, aad })?.equals(pt)).toBe(true);
  });

  it("refuses a damaged envelope, the wrong key and the wrong info", () => {
    const r = deriveKeyPair(ikmR);
    const env = sealBase({ pkR: r.pk, info, plaintext: pt });
    const bad = Buffer.from(env);
    bad[bad.length - 1] ^= 1;
    expect(openBase({ envelope: bad, skR: r.sk, info })).toBeNull();
    expect(openBase({ envelope: env, skR: deriveKeyPair(ikmE).sk, info })).toBeNull();
    expect(openBase({ envelope: env, skR: r.sk, info: Buffer.from("other") })).toBeNull();
  });
});

describe("reader envelope", () => {
  it("only the board can open it, and it carries the bus, key and server", () => {
    const v = buildReaderVectors().envelope;
    const opened = openBase({ envelope: H(v.envelope), skR: H(v.deviceSecretKey), info: Buffer.from(HPKE_INFO) });
    const e = decodeEnvelopeContent(opened!)!;
    expect(bytesToUuid(e.setupId)).toBe(VECTOR_INPUT.setupId);
    expect(e).toMatchObject({ mac: "24:6F:28:AB:CD:EF", busId: 44, busNumber: "37", keyVersion: 3, apiBase: "https://campusfleet.vercel.app", serverTimeMs: VECTOR_INPUT.serverTimeMs });
    expect(toHex(e.deviceKey)).toBe(v.deviceKey);
    expect(toHex(e.deviceNonce)).toBe(v.deviceNonce);
  });

  it("the device key is the one the server's request check derives", () => {
    const key = readerDeviceKey("24-6f-28-ab-cd-ef", 3, VECTOR_INPUT.master);
    expect(toHex(key)).toBe(buildReaderVectors().envelope.deviceKey);
  });

  it("rejects bad fields", () => {
    const base = {
      setupId: uuidToBytes(VECTOR_INPUT.setupId),
      mac: VECTOR_INPUT.mac,
      deviceNonce: new Uint8Array(16),
      busId: 1,
      keyVersion: 1,
      deviceKey: new Uint8Array(32),
      serverTimeMs: 1,
      busNumber: "37",
      apiBase: "https://campusfleet.vercel.app",
    };
    expect(() => encodeEnvelopeContent({ ...base, apiBase: "http://campusfleet.vercel.app" })).toThrow();
    expect(() => encodeEnvelopeContent({ ...base, apiBase: "https://campusfleet.vercel.app/api" })).toThrow();
    expect(() => encodeEnvelopeContent({ ...base, busNumber: "" })).toThrow();
    expect(() => encodeEnvelopeContent({ ...base, keyVersion: 0 })).toThrow();
    const ok = encodeEnvelopeContent(base);
    expect(decodeEnvelopeContent(ok)).not.toBeNull();
    expect(decodeEnvelopeContent(ok.subarray(0, ok.length - 1))).toBeNull();
    const v2 = Uint8Array.from(ok);
    v2[0] = 2;
    expect(decodeEnvelopeContent(v2)).toBeNull();
  });

  it("checks the setup proof in constant time", () => {
    const v = buildReaderVectors().envelope;
    const expected = setupProof(H(v.deviceKey), v.setupId, v.busId, v.keyVersion);
    expect(toHex(expected)).toBe(v.proof);
    expect(proofMatches(expected, v.proof)).toBe(true);
    expect(proofMatches(expected, v.proof.replace(/^./, (c) => (c === "0" ? "1" : "0")))).toBe(false);
    expect(proofMatches(expected, "not-hex")).toBe(false);
  });
});

describe("signed reader requests", () => {
  it("the vector signature passes the server's device check", async () => {
    const s = buildReaderVectors().signature;
    const prev = process.env.GATE_DEVICE_MASTER_KEY;
    process.env.GATE_DEVICE_MASTER_KEY = VECTOR_INPUT.master;
    try {
      const headers = new Headers({ "x-cf-device": VECTOR_INPUT.mac, "x-cf-timestamp": s.timestamp, "x-cf-nonce": s.nonce, "x-cf-signature": s.signature });
      const { supabaseAdmin } = await import("@/lib/supabaseClient");
      const from = (supabaseAdmin as any).from;
      (supabaseAdmin as any).from = () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "d1", device_mac: VECTOR_INPUT.mac, kind: "ESP32_RFID", bus_id: 44, door: "BOTH", key_version: 3, revoked_at: null } }) }) }),
      });
      const r = await authenticateDevice(headers, "POST", s.path, Buffer.from(s.body), { now: Number(s.timestamp), checkNonce: async () => true });
      (supabaseAdmin as any).from = from;
      expect(r.ok).toBe(true);
    } finally {
      process.env.GATE_DEVICE_MASTER_KEY = prev;
    }
  });
});

describe("frames and messages", () => {
  it("round-trips the board's messages", () => {
    const f = buildReaderVectors().frames;
    const info = decodeReaderLine(f.info)!;
    expect(info.ok && info.type).toBe(MSG.INFO);
    const i = info.ok ? decodeInfo(info.payload)! : null;
    expect(i).toMatchObject({ chipName: "ESP32", mac: "24:6F:28:AB:CD:EF", setUp: true, readerOk: true, wifiSaved: true, wifiConnected: false, busId: 44, keyVersion: 3, queueDepth: 2, firmwareVersion: "1.0.0", busNumber: "37", ssid: "Bus37-WiFi" });
    const card = decodeReaderLine(f.card)!;
    expect(card.ok && decodeCard(card.payload)).toEqual({ uid: "2184F51D", sak: 8, atqa: 4 });
    const wr = decodeReaderLine(encodeWifiResult({ status: 2, saved: false, rssi: -70 }).trimEnd())!;
    expect(wr.ok && decodeWifiResult(wr.payload)).toEqual({ status: "WRONG_PASSWORD", saved: false, rssi: -70, ip: null });
    const wl = decodeReaderLine(encodeWifiList([{ ssid: "Bus 37", rssi: -50, secure: true }, { ssid: "Depot", rssi: -80, secure: false }]).trimEnd())!;
    expect(wl.ok && decodeWifiList(wl.payload)).toEqual([{ ssid: "Bus 37", rssi: -50, secure: true }, { ssid: "Depot", rssi: -80, secure: false }]);
    const st = decodeReaderLine(
      encodeStatusReply({ hostNonce: new Uint8Array(16), flags: 0x3f, busId: 44, keyVersion: 3, queueDepth: 0, rssi: -55, lastServerCode: 200, lastServerAgeS: null, uptimeS: 90, timeMs: 1798260000000 }).trimEnd()
    )!;
    expect(st.ok && decodeStatusReply(st.payload)).toMatchObject({ serverOk: true, lastServerAgeS: null, rssi: -55, lastServerCode: 200 });
  });

  it("ignores log lines and the door display's frames, and reports damage", () => {
    expect(decodeReaderLine("I (325) wifi: connected")).toBeNull();
    expect(decodeReaderLine(`${DOOR_DISPLAY_PREFIX}AQAQ`)).toBeNull();
    const line = encodeReaderFrame(MSG.HELLO, new Uint8Array(16)).trimEnd();
    const flipped = line.slice(0, -2) + (line.at(-2) === "A" ? "B" : "A") + line.at(-1);
    expect(decodeReaderLine(flipped)).toMatchObject({ ok: false });
    expect(decodeReaderLine("CFR1:!!")).toMatchObject({ ok: false, reason: "base64" });
  });

  it("splits serial chunks into lines and drops runaway lines", () => {
    const lines: string[] = [];
    const feed = readerLineSplitter((l) => lines.push(l));
    feed(new TextEncoder().encode("boot\nCFR1:abc"));
    feed(new TextEncoder().encode("def\n" + "x".repeat(700) + "\nok\n"));
    expect(lines).toEqual(["boot", "CFR1:abcdef", "ok"]);
  });

  it("validates card numbers and Wi-Fi passwords like the firmware", () => {
    expect(CARD_UID_RE.test(normalizeCardUid("21 84 f5 1d"))).toBe(true);
    expect(CARD_UID_RE.test(normalizeCardUid("04:A2:2B:1A:5C:3E:80"))).toBe(true);
    expect(CARD_UID_RE.test("2184F5")).toBe(false);
    expect(wifiPasswordProblem("")).toBeNull();
    expect(wifiPasswordProblem("short")).toMatch(/at least 8/);
    expect(wifiPasswordProblem("long enough")).toBeNull();
  });

  it("public key of the vector board matches its secret", () => {
    const v = buildReaderVectors().envelope;
    expect(toHex(x25519PublicKey(H(v.deviceSecretKey)))).toBe(v.devicePublicKey);
    expect(fromBase64Url("")).toEqual(new Uint8Array(0));
  });
});

describe("firmware test vectors", () => {
  it("match the committed fixture (UPDATE_RFID_VECTORS=1 rewrites it)", () => {
    const now = JSON.stringify(buildReaderVectors(), null, 2) + "\n";
    if (process.env.UPDATE_RFID_VECTORS === "1" || !existsSync(FIXTURE)) writeFileSync(FIXTURE, now);
    expect(readFileSync(FIXTURE, "utf8")).toBe(now);
  });
});
