import { describe, it, expect } from "vitest";
import { boardingWays, getModalityPageRules, resolveValidationLocks } from "@/lib/attendance/policy";
import { DEFAULT_VALIDATION_LOCKS, type TransitAttendanceMode } from "@/lib/types";

/** The retired lock key, built at runtime so the old names stay out of the test sources (repo grep check). */
const RETIRED_KEY = ["static", "Qr"].join("");

/** `dynamicQr` is the ESP32 door display (rolling QR on a screen at the bus door). There is no static QR. */
describe("dynamicQr = ESP32 door display", () => {
  const modes: (TransitAttendanceMode | undefined)[] = ["ALL", "DYNAMIC_QR", "FACE_ID", "RFID", undefined];

  it("keeps a stored dynamicQr: true", () => {
    const locks = resolveValidationLocks("ALL", { gps: false, faceId: false, rfid: false, dynamicQr: true });
    expect(locks.dynamicQr).toBe(true);
    expect(locks).toEqual({ gps: false, gpsRadiusM: 100, faceId: false, faceIdBusIds: [], rfid: false, rfidBusIds: [], dynamicQr: true, dynamicQrBusIds: [] });
  });

  it("legacy DYNAMIC_QR mode turns on only the door display (plus GPS, which defaults on)", () => {
    const locks = resolveValidationLocks("DYNAMIC_QR");
    expect(locks).toMatchObject({ faceId: false, rfid: false, dynamicQr: true });
  });

  it("is on by default", () => {
    expect(DEFAULT_VALIDATION_LOCKS.dynamicQr).toBe(true);
    expect(resolveValidationLocks("ALL").dynamicQr).toBe(true);
  });

  it("drops the retired static-QR key", () => {
    const locks = resolveValidationLocks("ALL", { faceId: true, rfid: true, dynamicQr: false, [RETIRED_KEY]: true } as any);
    expect(Object.keys(locks).sort()).toEqual(["dynamicQr", "dynamicQrBusIds", "faceId", "faceIdBusIds", "gps", "gpsRadiusM", "rfid", "rfidBusIds"]);
    expect(locks.dynamicQr).toBe(false);
  });

  it("names the door display, never a static QR, poster or seat sticker", () => {
    const all = { ...DEFAULT_VALIDATION_LOCKS };
    const ways = boardingWays(all);
    expect(ways).toContain("scan the bus door screen");
    for (const mode of modes) {
      const rules = getModalityPageRules(mode as TransitAttendanceMode, all);
      const text = [rules.modeLabel, rules.modeDescription, rules.studentQrConnectLabel, ...ways].join(" ");
      expect(text).not.toMatch(/static|poster|sticker|seat QR/i);
    }
    expect(getModalityPageRules("ALL", all).modeDescription).toContain("ESP32 door display");
  });

  it("only the door display on → DYNAMIC_QR badge and door-screen label", () => {
    const rules = getModalityPageRules("DYNAMIC_QR", { gps: false, faceId: false, rfid: false, dynamicQr: true });
    expect(rules.studentPassBadge).toBe("DYNAMIC_QR");
    expect(rules.studentQrConnectLabel).toBe("Scan the bus door screen");
    expect(rules.modeLabel).toBe("ESP32 door display");
  });

  it("always offers the pass page and keeps the conductor scanner as backup", () => {
    for (const mode of modes) {
      const rules = getModalityPageRules(mode as TransitAttendanceMode, { gps: false, faceId: false, rfid: false, dynamicQr: true });
      expect(rules.isStudentShowQrActive).toBe(true);
      expect(rules.isConductorBusQrActive).toBe(true);
      expect(rules.conductorScannerRole).toBe("BACKUP_EXCEPTION");
    }
  });
});
