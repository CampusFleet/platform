import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import crypto from "crypto";

const claimed = new Set<string>();
const redisSet = vi.fn(async (key: string) => {
  if (claimed.has(key)) return null;
  claimed.add(key);
  return "OK";
});
vi.mock("@/lib/redis", () => ({ redis: { set: (k: string) => redisSet(k) } }));

/** Door displays in this test: bus id → its display key (hex) and clock offset. The real matcher is tested in bus-display-verify.test.ts. */
const displays = new Map<string, { keyHex: string; offsetMs: number }>();
const doorToken = (keyHex: string, busId: string, block: number) =>
  crypto.createHmac("sha256", keyHex).update(`CFLEET:${busId}:${block}`).digest().subarray(0, 8).toString("hex").toUpperCase();
vi.mock("@/lib/bus-display/verify", () => ({
  matchDisplayCode: async (busId: string, block: number, token: string, nowMs: number) => {
    const d = displays.get(busId);
    if (!d || doorToken(d.keyHex, busId, block) !== token) return { kind: "none" };
    if (Math.abs(block - Math.floor((nowMs + d.offsetMs) / 2000)) > 3) return { kind: "expired", deltaSec: 8 };
    return { kind: "valid", busId, block, display: { id: "d1", keyVersion: 1, offsetMs: d.offsetMs, anchorOffsetMs: 0, anchorAtMs: null } };
  },
  recordDisplayScan: vi.fn(),
}));

import { mintCode, verifyCode, codeToken, parseScannedCode, boardingQrKey } from "@/lib/boarding/rolling-codes";
import { computeRollingToken, getRollingMasterSecret } from "@/lib/rolling-bus-crypto";

const NOW = 1_800_000_000_000;
const DOOR_KEY = process.env.BUS_ROLLING_SECRET_KEY;

/** A code as the door display of `busId` shows it at `nowMs`. */
const doorCode = (busId: string, nowMs: number, keyHex = displays.get(busId)!.keyHex) => {
  const block = Math.floor(nowMs / 2000);
  return { qrPayloadString: `cf://b/${busId}?t=${block}&k=${doorToken(keyHex, busId, block)}`, timeBlock: block, token: doorToken(keyHex, busId, block) };
};

beforeEach(() => {
  displays.clear();
  displays.set("37", { keyHex: "0123456789abcdef0123456789abcdef", offsetMs: 0 });
  claimed.clear();
  redisSet.mockClear();
  delete process.env.BOARDING_QR_SECRET;
  process.env.BUS_ROLLING_SECRET_KEY = DOOR_KEY;
});
afterEach(() => {
  process.env.BUS_ROLLING_SECRET_KEY = DOOR_KEY;
});

describe("mint + verify round trip", () => {
  it("a door display code keeps the firmware format and verifies as door against that display's key", async () => {
    const c = doorCode("37", NOW);
    expect(c.qrPayloadString).toBe(`cf://b/37?t=${c.timeBlock}&k=${c.token}`);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: true, kind: "door", busId: "37", timeBlock: c.timeBlock });
    expect(() => mintCode("door" as any, 37, NOW)).toThrow();
  });

  it("the old shared door key (BUS_ROLLING_SECRET_KEY) is no longer accepted", async () => {
    const block = Math.floor(NOW / 2000);
    const old = computeRollingToken("37", block, getRollingMasterSecret());
    expect(await verifyCode(`cf://b/37?t=${block}&k=${old}`, "stu-1", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("a door code follows the display's clock offset", async () => {
    displays.set("37", { keyHex: "0123456789abcdef0123456789abcdef", offsetMs: 20_000 });
    const ahead = doorCode("37", NOW + 20_000);
    expect(await verifyCode(ahead.qrPayloadString, "stu-1", NOW)).toMatchObject({ ok: true, kind: "door" });
    expect(await verifyCode(doorCode("37", NOW - 20_000).qrPayloadString, "stu-2", NOW)).toEqual({ ok: false, code: "EXPIRED" });
  });

  it("crew code carries s=c and verifies as crew", async () => {
    const c = mintCode("crew", "37", NOW);
    expect(c.qrPayloadString).toBe(`cf://b/37?t=${c.timeBlock}&k=${c.token}&s=c`);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: true, kind: "crew", busId: "37", timeBlock: c.timeBlock });
  });

  it("campus code verifies as campus", async () => {
    const c = mintCode("campus", "camp-1", NOW);
    expect(c.qrPayloadString).toBe(`cf://c/camp-1?t=${c.timeBlock}&k=${c.token}`);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: true, kind: "campus", campusId: "camp-1", timeBlock: c.timeBlock });
  });

  it("uses BOARDING_QR_SECRET when it is 32+ chars", async () => {
    process.env.BOARDING_QR_SECRET = "vitest-boarding-qr-secret-0000000000";
    expect(boardingQrKey()).toBe(process.env.BOARDING_QR_SECRET);
    const c = mintCode("crew", "37", NOW);
    expect(c.token).toBe(codeToken("crew", "37", c.timeBlock, process.env.BOARDING_QR_SECRET!));
    expect((await verifyCode(c.qrPayloadString, "stu-1", NOW)).ok).toBe(true);
  });
});

describe("kinds never cross-verify", () => {
  it("the kind comes from the key, not from s=c", async () => {
    const door = doorCode("37", NOW);
    const asCrew = `${door.qrPayloadString}&s=c`;
    expect(await verifyCode(asCrew, "stu-1", NOW)).toMatchObject({ ok: true, kind: "door" });
    const crew = mintCode("crew", "37", NOW);
    const noS = crew.qrPayloadString.replace("&s=c", "");
    expect(await verifyCode(noS, "stu-2", NOW)).toMatchObject({ ok: true, kind: "crew" });
  });

  it("a door or crew token on a campus path is invalid, and a campus token on a bus path is invalid", async () => {
    const door = doorCode("37", NOW);
    const crew = mintCode("crew", "37", NOW);
    const campus = mintCode("campus", "37", NOW);
    expect(await verifyCode(`cf://c/37?t=${door.timeBlock}&k=${door.token}`, "s", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect(await verifyCode(`cf://c/37?t=${crew.timeBlock}&k=${crew.token}`, "s", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect(await verifyCode(`cf://b/37?t=${campus.timeBlock}&k=${campus.token}`, "s", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("tokens differ per kind and per bus", () => {
    const door = doorCode("37", NOW).token;
    const crew = mintCode("crew", "37", NOW).token;
    const campus = mintCode("campus", "37", NOW).token;
    expect(new Set([door, crew, campus]).size).toBe(3);
    expect(mintCode("crew", "38", NOW).token).not.toBe(crew);
  });

  it("the old ESP32 key cannot mint crew or campus codes", async () => {
    const block = Math.floor(NOW / 2000);
    const forgedCrew = codeToken("crew", "37", block, getRollingMasterSecret());
    const forgedCampus = codeToken("campus", "c1", block, getRollingMasterSecret());
    // Only valid as crew/campus if signed with the boarding key.
    expect(forgedCrew).not.toBe(codeToken("crew", "37", block, boardingQrKey()));
    expect(await verifyCode(`cf://c/c1?t=${block}&k=${forgedCampus}`, "s", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    const r = await verifyCode(`cf://b/37?t=${block}&k=${forgedCrew}&s=c`, "s", NOW);
    expect(r).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("a BOARDING_QR_SECRET equal to the old ESP32 key is ignored", () => {
    process.env.BOARDING_QR_SECRET = DOOR_KEY;
    expect(boardingQrKey()).not.toBe(DOOR_KEY);
  });
});

describe("expiry, replay, retired codes", () => {
  it("accepts ±3 steps and rejects older codes as EXPIRED", async () => {
    const c = mintCode("crew", "37", NOW);
    expect((await verifyCode(c.qrPayloadString, "a", NOW + 6_000)).ok).toBe(true);
    expect(await verifyCode(c.qrPayloadString, "b", NOW + 8_100)).toEqual({ ok: false, code: "EXPIRED" });
  });

  it("a forged expired code is INVALID_CODE, not EXPIRED", async () => {
    expect(await verifyCode("cf://b/37?t=1&k=0123456789ABCDEF", "a", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
  });

  it("the same student cannot use the same code twice; another student can", async () => {
    const c = mintCode("campus", "camp-1", NOW);
    expect((await verifyCode(c.qrPayloadString, "stu-1", NOW)).ok).toBe(true);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: false, code: "REPLAY" });
    expect((await verifyCode(c.qrPayloadString, "stu-2", NOW)).ok).toBe(true);
    expect(redisSet).toHaveBeenCalledWith(`replay:qr:campus:camp-1:${c.timeBlock}:stu-1`);
  });

  it("fails closed when Redis errors", async () => {
    redisSet.mockRejectedValueOnce(new Error("down"));
    const c = mintCode("crew", "37", NOW);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: false, code: "REPLAY" });
  });

  it.each([
    JSON.stringify({ type: "BUS_QR", busId: 37 }),
    JSON.stringify({ type: "SEAT_QR", busId: 37, seat: "14" }),
    "https://campusfleet.app/portal/qr/scan?busId=37",
    "https://campusfleet.app/board?busId=37&seat=A1",
    "37",
    "Bus 37",
  ])("retired static payload %s → RETIRED_CODE", async (p) => {
    expect(await verifyCode(p, "stu-1", NOW)).toEqual({ ok: false, code: "RETIRED_CODE" });
    expect(redisSet).not.toHaveBeenCalled();
  });

  it.each(["hello", "https://example.com", "cf://b/37?t=abc&k=XYZ", "cf://x/37?t=1&k=0123456789ABCDEF", "cf://b/a;b?t=1&k=0123456789ABCDEF"])(
    "garbage %s → INVALID_CODE",
    async (p) => {
      expect(await verifyCode(p, "stu-1", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    }
  );

  it("parseScannedCode reads both shapes", () => {
    expect(parseScannedCode("cf://c/c1?t=5&k=0123456789abcdef")).toEqual({ shape: "campus", id: "c1", block: 5, token: "0123456789ABCDEF" });
    expect(parseScannedCode("CF://B/7?t=5&k=0123456789ABCDEF&s=c")).toMatchObject({ shape: "bus", id: "7" });
  });
});

describe("door displays", () => {
  it("a bus without an active display has no valid door codes; crew and campus still work", async () => {
    const c = doorCode("37", NOW);
    displays.clear();
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect(await verifyCode(mintCode("crew", "37", NOW).qrPayloadString, "stu-1", NOW)).toMatchObject({ ok: true, kind: "crew" });
    expect(await verifyCode(mintCode("campus", "c1", NOW).qrPayloadString, "stu-1", NOW)).toMatchObject({ ok: true, kind: "campus" });
  });

  it("a replaced display's old key stops working", async () => {
    const old = doorCode("37", NOW);
    displays.set("37", { keyHex: "fedcba9876543210fedcba9876543210", offsetMs: 0 });
    expect(await verifyCode(old.qrPayloadString, "stu-1", NOW)).toEqual({ ok: false, code: "INVALID_CODE" });
    expect(await verifyCode(doorCode("37", NOW).qrPayloadString, "stu-1", NOW)).toMatchObject({ ok: true, kind: "door" });
  });

  it("door codes are single use per student", async () => {
    const c = doorCode("37", NOW);
    expect((await verifyCode(c.qrPayloadString, "stu-1", NOW)).ok).toBe(true);
    expect(await verifyCode(c.qrPayloadString, "stu-1", NOW)).toEqual({ ok: false, code: "REPLAY" });
    expect(redisSet).toHaveBeenCalledWith(`replay:qr:door:37:${c.timeBlock}:stu-1`);
  });
});
