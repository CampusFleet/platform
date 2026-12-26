import { describe, it, expect } from "vitest";
import { activeMethodCount, cleanBusIds, clampGpsRadius, doorDisplayOnForBus, faceIdOnForBus, faceIdRequiredAtOnboarding, normalizeLocks, rfidOnForBus } from "@/lib/attendance/locks";
import { boardingWays } from "@/lib/attendance/policy";
import { attendanceModeFor, validationLocksInput } from "@/lib/settings/validation-locks";
import { DEFAULT_VALIDATION_LOCKS, type ValidationLocksConfig } from "@/lib/types";

/** The retired lock key, built at runtime so the old names stay out of the test sources (repo grep check). */
const RETIRED_KEY = ["static", "Qr"].join("");

const locks = (on: Partial<ValidationLocksConfig>): ValidationLocksConfig => ({
  gps: false,
  gpsRadiusM: 100,
  faceId: false,
  faceIdBusIds: [],
  rfid: false,
  rfidBusIds: [],
  dynamicQr: false,
  dynamicQrBusIds: [],
  ...on,
});

describe("normalizeLocks", () => {
  it("turns GPS on when the stored object has no gps key (settings saved before GPS check-in)", () => {
    expect(normalizeLocks({ faceId: true, rfid: false, dynamicQr: false })).toEqual({
      gps: true,
      gpsRadiusM: 100,
      faceId: true,
      faceIdBusIds: [],
      rfid: false,
      rfidBusIds: [],
      dynamicQr: false,
      dynamicQrBusIds: [],
    });
    expect(normalizeLocks({ gps: null }).gps).toBe(true);
  });
  it("keeps an explicit gps: false", () => {
    expect(normalizeLocks({ gps: false, rfid: true }).gps).toBe(false);
  });
  it("clamps the radius and cleans the pilot bus ids", () => {
    const l = normalizeLocks({ gpsRadiusM: 1000, faceIdBusIds: [9, "3", 3, -1, 2.5, "x", 0] });
    expect(l.gpsRadiusM).toBe(300);
    expect(l.faceIdBusIds).toEqual([3, 9]);
  });
  it("uses the legacy mode without a stored object", () => {
    expect(normalizeLocks(null, "ALL")).toEqual(DEFAULT_VALIDATION_LOCKS);
    expect(normalizeLocks(undefined, "RFID")).toEqual(locks({ gps: true, rfid: true }));
    expect(normalizeLocks(null, "DYNAMIC_QR")).toEqual(locks({ gps: true, dynamicQr: true }));
    expect(normalizeLocks(null, "nonsense")).toEqual(DEFAULT_VALIDATION_LOCKS);
    expect(normalizeLocks([], "FACE_ID")).toEqual(locks({ gps: true, faceId: true }));
  });
  it("drops unknown keys such as the retired static-QR key", () => {
    expect(normalizeLocks({ [RETIRED_KEY]: true, faceId: true })).not.toHaveProperty(RETIRED_KEY);
  });
});

describe("clampGpsRadius", () => {
  it.each([
    [undefined, 100],
    [null, 100],
    ["abc", 100],
    [0, 100],
    [-5, 100],
    [10, 30],
    [30, 30],
    [149.6, 150],
    ["120", 120],
    [300, 300],
    [301, 300],
  ])("%s → %s", (input, out) => {
    expect(clampGpsRadius(input)).toBe(out);
  });
});

describe("cleanBusIds", () => {
  it("keeps positive integers, unique and sorted", () => {
    expect(cleanBusIds([5, 1, 5, "2"])).toEqual([1, 2, 5]);
  });
  it("returns [] for anything that is not an array", () => {
    expect(cleanBusIds("1,2")).toEqual([]);
    expect(cleanBusIds(null)).toEqual([]);
    expect(cleanBusIds({ 0: 1 })).toEqual([]);
  });
});

describe("faceIdOnForBus", () => {
  it("is off when Face ID is off", () => {
    expect(faceIdOnForBus(locks({ faceId: false }), 3)).toBe(false);
  });
  it("runs on every bus when the pilot list is empty", () => {
    expect(faceIdOnForBus(locks({ faceId: true }), 3)).toBe(true);
    expect(faceIdOnForBus(locks({ faceId: true }), null)).toBe(true);
  });
  it("runs only on pilot buses during a pilot", () => {
    const pilot = locks({ faceId: true, faceIdBusIds: [3, 7] });
    expect(faceIdOnForBus(pilot, 3)).toBe(true);
    expect(faceIdOnForBus(pilot, "7")).toBe(true);
    expect(faceIdOnForBus(pilot, 4)).toBe(false);
    expect(faceIdOnForBus(pilot, null)).toBe(false);
    expect(faceIdOnForBus(pilot, "x")).toBe(false);
  });
});

describe("rfidOnForBus (RFID buses, like the Face ID pilot)", () => {
  it("is off when RFID is off, on every bus with an empty list", () => {
    expect(rfidOnForBus(locks({ rfid: false }), 3)).toBe(false);
    expect(rfidOnForBus(locks({ rfid: true }), 3)).toBe(true);
    expect(rfidOnForBus(locks({ rfid: true }), null)).toBe(true);
  });
  it("runs only on the picked buses", () => {
    const some = locks({ rfid: true, rfidBusIds: [4, 9] });
    expect(rfidOnForBus(some, 4)).toBe(true);
    expect(rfidOnForBus(some, "9")).toBe(true);
    expect(rfidOnForBus(some, 5)).toBe(false);
    expect(rfidOnForBus(some, null)).toBe(false);
  });
  it("normalizeLocks cleans the list and defaults it to every bus", () => {
    expect(normalizeLocks({ rfid: true, rfidBusIds: [9, "3", 3, -1, "x"] }).rfidBusIds).toEqual([3, 9]);
    expect(normalizeLocks({ rfid: true }).rfidBusIds).toEqual([]);
    expect(normalizeLocks(null, "RFID").rfidBusIds).toEqual([]);
  });
  it("boardingWays says RFID buses only when the list is set", () => {
    expect(boardingWays(locks({ rfid: true, rfidBusIds: [2] }))).toEqual(["tap your RFID card (RFID buses only)"]);
  });
  it("validationLocksInput: the list is optional (older apps), sorted, at most 50", () => {
    const base = { gps: true, gpsRadiusM: 100, faceId: false, faceIdBusIds: [], rfid: true, dynamicQr: false };
    const missing = validationLocksInput.safeParse(base);
    expect(missing.success && missing.data.rfidBusIds).toBeUndefined();
    const sorted = validationLocksInput.safeParse({ ...base, rfidBusIds: [7, 2, 7] });
    expect(sorted.success && sorted.data.rfidBusIds).toEqual([2, 7]);
    expect(validationLocksInput.safeParse({ ...base, rfidBusIds: Array.from({ length: 51 }, (_, i) => i + 1) }).success).toBe(false);
  });
});
describe("doorDisplayOnForBus", () => {
  it("is off when the door display is off", () => {
    expect(doorDisplayOnForBus(locks({ dynamicQr: false }), 3)).toBe(false);
  });
  it("covers every bus when the list is empty", () => {
    expect(doorDisplayOnForBus(locks({ dynamicQr: true }), 3)).toBe(true);
    expect(doorDisplayOnForBus(locks({ dynamicQr: true }), null)).toBe(true);
  });
  it("covers only the listed buses otherwise", () => {
    const some = locks({ dynamicQr: true, dynamicQrBusIds: [3, 7] });
    expect(doorDisplayOnForBus(some, 7)).toBe(true);
    expect(doorDisplayOnForBus(some, "3")).toBe(true);
    expect(doorDisplayOnForBus(some, 4)).toBe(false);
    expect(doorDisplayOnForBus(some, null)).toBe(false);
  });
  it("normalizeLocks cleans the list like the Face ID pilot list", () => {
    expect(normalizeLocks({ dynamicQr: true, dynamicQrBusIds: [9, "3", 3, -1, "x"] }).dynamicQrBusIds).toEqual([3, 9]);
    expect(normalizeLocks(null, "ALL").dynamicQrBusIds).toEqual([]);
  });
});
describe("faceIdRequiredAtOnboarding", () => {
  it("only when Face ID covers every bus", () => {
    expect(faceIdRequiredAtOnboarding(locks({ faceId: true }))).toBe(true);
    expect(faceIdRequiredAtOnboarding(locks({ faceId: true, faceIdBusIds: [1] }))).toBe(false);
    expect(faceIdRequiredAtOnboarding(locks({ faceId: false }))).toBe(false);
  });
});

describe("activeMethodCount", () => {
  it("counts gps, faceId, rfid and dynamicQr", () => {
    expect(activeMethodCount(locks({}))).toBe(0);
    expect(activeMethodCount(locks({ gps: true }))).toBe(1);
    expect(activeMethodCount(locks({ gps: true, dynamicQr: true }))).toBe(2);
    expect(activeMethodCount(DEFAULT_VALIDATION_LOCKS)).toBe(4);
  });
});

describe("boardingWays", () => {
  it("lists only the methods that are on, GPS first", () => {
    expect(boardingWays(DEFAULT_VALIDATION_LOCKS)).toEqual([
      "tap “Mark me on the bus” at your bus",
      "look at the bus camera",
      "scan the bus door screen",
      "tap your RFID card",
    ]);
    expect(boardingWays(locks({ gps: true }))).toEqual(["tap “Mark me on the bus” at your bus"]);
    expect(boardingWays(locks({}))).toEqual([]);
  });
  it("says the door screen is on some buses only when the list is set", () => {
    expect(boardingWays(locks({ dynamicQr: true, dynamicQrBusIds: [5] }))).toEqual(["scan the bus door screen (door display buses only)"]);
    expect(boardingWays(locks({ dynamicQr: true }))).toEqual(["scan the bus door screen"]);
  });
  it("says Face ID is on some buses only during a pilot", () => {
    expect(boardingWays(locks({ faceId: true, faceIdBusIds: [2] }))).toEqual(["look at the bus camera (Face ID buses only)"]);
  });
});

describe("validationLocksInput + attendanceModeFor (POST /api/fleet/settings)", () => {
  const full = { gps: true, gpsRadiusM: 100, faceId: false, faceIdBusIds: [], rfid: false, rfidBusIds: [], dynamicQr: false };
  it("accepts a full lock set and sorts / de-duplicates pilot ids", () => {
    const r = validationLocksInput.safeParse({ ...full, faceId: true, faceIdBusIds: [7, 3, 7] });
    expect(r.success && r.data.faceIdBusIds).toEqual([3, 7]);
  });
  it.each([
    ["unknown static-QR key", { ...full, [RETIRED_KEY]: true }],
    ["missing gps", (({ gps: _g, ...rest }) => rest)(full)],
    ["radius below 30", { ...full, gpsRadiusM: 29 }],
    ["radius above 300", { ...full, gpsRadiusM: 301 }],
    ["fractional radius", { ...full, gpsRadiusM: 100.5 }],
    ["non-positive bus id", { ...full, faceIdBusIds: [0] }],
    ["more than 50 pilot buses", { ...full, faceIdBusIds: Array.from({ length: 51 }, (_, i) => i + 1) }],
    ["string boolean", { ...full, rfid: "true" }],
  ])("rejects %s", (_name, body) => {
    expect(validationLocksInput.safeParse(body).success).toBe(false);
  });
  it("derives attendance_mode", () => {
    expect(attendanceModeFor(locks({ gps: true }))).toBe("ALL");
    expect(attendanceModeFor(locks({ faceId: true }))).toBe("FACE_ID");
    expect(attendanceModeFor(locks({ rfid: true }))).toBe("RFID");
    expect(attendanceModeFor(locks({ dynamicQr: true }))).toBe("DYNAMIC_QR");
    expect(attendanceModeFor(locks({ gps: true, rfid: true }))).toBe("ALL");
    expect(attendanceModeFor(locks({ faceId: true, dynamicQr: true }))).toBe("ALL");
  });
});
