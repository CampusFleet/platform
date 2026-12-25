import { describe, expect, it } from "vitest";
import { crc32, fromBase64Url, toBase64Url } from "@/lib/bus-display/shared/bytes";
import {
  FLAG,
  MAX_LINE_CHARS,
  MSG,
  createLineSplitter,
  decodeDeviceError,
  decodeEnvelopeContent,
  decodeFrameLine,
  decodeInfo,
  decodeProvisioned,
  decodeStatusReply,
  encodeFrame,
  encodeInfo,
  encodeStatusReply,
  parseDisplayCode,
} from "@/lib/bus-display/shared/protocol";
import vectors from "./fixtures/bus-display-vectors.json";

const frame = (line: string) => {
  const f = decodeFrameLine(line.trimEnd());
  if (!f || !f.ok) throw new Error("not a frame");
  return f;
};

describe("bytes", () => {
  it("crc32 check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
  });

  it("base64url round trip and strict decoding", () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
      expect(Array.from(fromBase64Url(toBase64Url(b))!)).toEqual(Array.from(b));
    }
    for (const bad of vectors.base64url_invalid) expect(fromBase64Url(bad)).toBeNull();
    for (const v of vectors.base64url) expect(Buffer.from(fromBase64Url(v.text)!).toString("hex")).toBe(v.hex);
  });
});

describe("frames", () => {
  it("round trip and reject damage", () => {
    const line = encodeFrame(MSG.HELLO, new Uint8Array(16).fill(5));
    expect(line.endsWith("\n")).toBe(true);
    const f = frame(line);
    expect(f.type).toBe(MSG.HELLO);
    expect(decodeFrameLine("I (123) boot: hello")).toBeNull();
    const body = line.trimEnd();
    const broken = body.slice(0, -3) + (body.at(-3) === "A" ? "B" : "A") + body.slice(-2);
    expect(decodeFrameLine(broken)).toMatchObject({ ok: false });
    expect(decodeFrameLine("CF1:" + "A".repeat(MAX_LINE_CHARS))).toMatchObject({ ok: false, reason: "too_long" });
    expect(decodeFrameLine("CF1:!!")).toMatchObject({ ok: false, reason: "base64" });
    expect(decodeFrameLine(body + "\r")).toMatchObject({ ok: true });
  });

  it("splits serial chunks into lines and drops huge lines", () => {
    const lines: string[] = [];
    const push = createLineSplitter((l) => lines.push(l));
    const enc = new TextEncoder();
    push(enc.encode("boot text\nCF1:AB"));
    push(enc.encode("CD\n" + "x".repeat(2000) + "\nend\n"));
    expect(lines).toEqual(["boot text", "CF1:ABCD", "end"]);
  });
});

describe("messages (checked against the shared vectors)", () => {
  it("INFO", () => {
    const info = decodeInfo(frame(vectors.frames.info_not_set_up).payload)!;
    expect(info).toMatchObject({ protocol: 1, chip: 1, chipName: "ESP32", chipRevision: 301, mac: "24:6F:28:AA:BB:CC", setUp: false, clockFound: true, screenStarted: true, firmwareVersion: "1.0.0", busNumber: "" });
    expect(Buffer.from(info.publicKey).toString("hex")).toBe(vectors.keys.board_pk);
    expect(encodeInfo(info)).toBe(vectors.frames.info_not_set_up);
  });

  it("PROVISIONED, STATUS_REPLY, ERROR", () => {
    const p = decodeProvisioned(frame(vectors.frames.provisioned).payload)!;
    expect(p.busId).toBe(37);
    expect(Buffer.from(p.proof).toString("hex")).toBe(vectors.provision.proof);
    const s = decodeStatusReply(frame(vectors.frames.status_reply).payload)!;
    expect(s.code).toBe(vectors.tokens[0].code);
    expect(s.temperatureC).toBe(24.5);
    expect(s.flags & FLAG.SET_UP).toBe(FLAG.SET_UP);
    expect(encodeStatusReply(s)).toBe(vectors.frames.status_reply);
    expect(decodeDeviceError(frame(vectors.frames.error_seal_invalid).payload)).toMatchObject({ requestType: MSG.PROVISION, name: "SEAL_INVALID" });
  });

  it("rejects wrong lengths and bad text", () => {
    const info = frame(vectors.frames.info_not_set_up).payload;
    expect(decodeInfo(info.slice(0, -1))).toBeNull();
    expect(decodeInfo(Uint8Array.from(Array.from(info).concat(0)))).toBeNull();
    const badText = Uint8Array.from(info);
    badText[92] = 0x01; // control character inside the firmware version
    expect(decodeInfo(badText)).toBeNull();
    expect(decodeProvisioned(new Uint8Array(64))).toBeNull();
    expect(decodeStatusReply(new Uint8Array(10))).toBeNull();
    expect(decodeEnvelopeContent(Buffer.from(vectors.provision.plaintext, "hex").subarray(1))).toBeNull();
  });

  it("decodes random bytes without throwing", () => {
    let seed = 42;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) & 0xff;
    for (let i = 0; i < 3000; i++) {
      const b = Uint8Array.from({ length: rnd() % 140 }, rnd);
      expect(() => {
        decodeInfo(b);
        decodeProvisioned(b);
        decodeStatusReply(b);
        decodeDeviceError(b);
        decodeEnvelopeContent(b);
        decodeFrameLine("CF1:" + toBase64Url(b));
      }).not.toThrow();
    }
  });
});

describe("QR text", () => {
  it("parses only the display's shape", () => {
    expect(parseDisplayCode("cf://b/37?t=897500001&k=abcdef0123456789")).toEqual({ busId: "37", block: 897500001, token: "ABCDEF0123456789" });
    expect(parseDisplayCode("cf://b/37?t=897500001&k=ABCDEF0123456789&s=c")).toBeNull();
    expect(parseDisplayCode("cf://b/abc?t=1&k=ABCDEF0123456789")).toBeNull();
    expect(parseDisplayCode("https://x/?cf://b/37?t=1&k=ABCDEF0123456789")).toBeNull();
    expect(parseDisplayCode("cf://b/37?t=0&k=ABCDEF0123456789")).toBeNull();
  });
});
