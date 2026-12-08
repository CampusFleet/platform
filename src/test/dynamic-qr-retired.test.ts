import { describe, it, expect } from "vitest";
import { boardingWays, getModalityPageRules, resolveValidationLocks } from "@/lib/attendance/policy";
import { DEFAULT_VALIDATION_LOCKS, type TransitAttendanceMode } from "@/lib/types";

/** The rotating QR pass is a permanent staff-scanned backup: dynamicQr is never on. */
describe("dynamicQr retirement", () => {
  const modes: (TransitAttendanceMode | undefined)[] = ["ALL", "DYNAMIC_QR", "FACE_ID", "RFID", "STATIC_QR", undefined];

  it.each(modes)("legacy mode %s never turns dynamicQr on", (mode) => {
    expect(resolveValidationLocks(mode).dynamicQr).toBe(false);
  });

  it("ignores a stored dynamicQr: true", () => {
    const locks = resolveValidationLocks("ALL", { faceId: false, dynamicQr: true, rfid: true, staticQr: false });
    expect(locks).toEqual({ faceId: false, dynamicQr: false, rfid: true, staticQr: false });
  });

  it("legacy DYNAMIC_QR mode leaves no switchable method on", () => {
    expect(resolveValidationLocks("DYNAMIC_QR")).toEqual({ faceId: false, dynamicQr: false, rfid: false, staticQr: false });
  });

  it("keeps the ValidationLocksConfig shape and defaults dynamicQr to false", () => {
    expect(Object.keys(resolveValidationLocks("ALL")).sort()).toEqual(["dynamicQr", "faceId", "rfid", "staticQr"]);
    expect(DEFAULT_VALIDATION_LOCKS.dynamicQr).toBe(false);
  });

  it("never lists the QR pass as a boarding way", () => {
    const all = { faceId: true, dynamicQr: true, rfid: true, staticQr: true };
    expect(boardingWays(all).join(" ")).not.toMatch(/QR pass/i);
    expect(boardingWays(resolveValidationLocks("ALL", all))).toEqual(["look at the door camera", "scan the bus QR", "tap your RFID card"]);
  });

  it("always offers the backup pass page and keeps the conductor scanner as backup", () => {
    for (const mode of modes) {
      const rules = getModalityPageRules(mode as TransitAttendanceMode, { faceId: false, dynamicQr: true, rfid: false, staticQr: false });
      expect(rules.isStudentShowQrActive).toBe(true);
      expect(rules.conductorScannerRole).toBe("BACKUP_EXCEPTION");
      expect(rules.studentPassBadge).not.toBe("DYNAMIC_QR");
    }
  });
});
