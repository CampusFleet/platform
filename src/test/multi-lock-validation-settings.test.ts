import { describe, it, expect } from "vitest";
import { resolveValidationLocks, getModalityPageRules } from "@/lib/attendance/policy";
import { DEFAULT_VALIDATION_LOCKS, type ValidationLocksConfig } from "@/lib/types";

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

describe("Institutional Multi-Lock Gate Validation Policy", () => {
  it("resolves the default ALL mode to GPS, Face ID, RFID and the ESP32 door display", () => {
    expect(resolveValidationLocks("ALL")).toEqual(DEFAULT_VALIDATION_LOCKS);
    expect(DEFAULT_VALIDATION_LOCKS).toEqual({ gps: true, gpsRadiusM: 100, faceId: true, faceIdBusIds: [], rfid: true, rfidBusIds: [], dynamicQr: true, dynamicQrBusIds: [] });
  });

  it("resolves a single lock from a legacy transit mode (GPS stays on)", () => {
    expect(resolveValidationLocks("RFID")).toMatchObject({ gps: true, rfid: true, faceId: false, dynamicQr: false });
    expect(resolveValidationLocks("FACE_ID")).toMatchObject({ gps: true, faceId: true, rfid: false, dynamicQr: false });
  });

  it("handles RFID + ESP32 door display without Face ID", () => {
    const rules = getModalityPageRules("ALL", locks({ rfid: true, dynamicQr: true }));
    expect(rules.isStudentShowQrActive).toBe(true);
    expect(rules.isRfidIssuancePrimary).toBe(true);
    expect(rules.isStudentDoorScannerActive).toBe(true);
    expect(rules.isDriverGateCameraActive).toBe(false);
    expect(rules.studentPassBadge).toBe("HYBRID");
    expect(rules.modeLabel).toBe("ESP32 door display + RFID smart card");
    expect(rules.driverCameraStandbyReason).toBe("Face ID is off on your campus. Students board with the ESP32 door display or RFID cards.");
  });

  it("handles Face ID only", () => {
    const rules = getModalityPageRules("FACE_ID", locks({ faceId: true }));
    expect(rules.isDriverGateCameraActive).toBe(true);
    expect(rules.isRfidIssuancePrimary).toBe(false);
    expect(rules.studentPassBadge).toBe("FACE_ID");
    expect(rules.driverCameraStandbyReason).toBeUndefined();
  });

  it("handles GPS + Face ID pilot", () => {
    const rules = getModalityPageRules("ALL", locks({ gps: true, faceId: true, faceIdBusIds: [12] }));
    expect(rules.modeLabel).toBe("GPS check-in + Face ID pilot");
    expect(rules.modeDescription).toContain("Face ID on 1 pilot bus");
    expect(rules.isDriverGateCameraActive).toBe(true);
  });

  it("handles every switchable lock at once", () => {
    const rules = getModalityPageRules("ALL", DEFAULT_VALIDATION_LOCKS);
    expect(rules.isDriverGateCameraActive).toBe(true);
    expect(rules.isRfidIssuancePrimary).toBe(true);
    expect(rules.isConductorBusQrActive).toBe(true);
    expect(rules.conductorScannerRole).toBe("BACKUP_EXCEPTION");
    expect(rules.studentPassBadge).toBe("HYBRID");
    expect(rules.modeLabel).toBe("All boarding checks");
    expect(rules.modeDescription).toContain("Always on as backup");
  });
});
