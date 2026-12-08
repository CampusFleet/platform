import { describe, it, expect } from "vitest";
import {
  resolveValidationLocks,
  getModalityPageRules,
} from "@/lib/attendance/policy";
import { DEFAULT_VALIDATION_LOCKS, type ValidationLocksConfig } from "@/lib/types";

describe("Institutional Multi-Lock Gate Validation Policy", () => {
  it("resolves the default ALL mode to Face ID, RFID and bus QR (the QR pass is a backup, not a lock)", () => {
    const locks = resolveValidationLocks("ALL");
    expect(locks.faceId).toBe(true);
    expect(locks.dynamicQr).toBe(false);
    expect(locks.rfid).toBe(true);
    expect(locks.staticQr).toBe(true);
  });

  it("resolves specific single lock from legacy transit mode", () => {
    const rfidOnly = resolveValidationLocks("RFID");
    expect(rfidOnly.rfid).toBe(true);
    expect(rfidOnly.faceId).toBe(false);

    const faceOnly = resolveValidationLocks("FACE_ID");
    expect(faceOnly.faceId).toBe(true);
    expect(faceOnly.dynamicQr).toBe(false);
  });

  it("handles custom partial lock combinations (e.g. RFID + bus QR without Face ID)", () => {
    const custom: ValidationLocksConfig = {
      faceId: false,
      dynamicQr: false,
      rfid: true,
      staticQr: true,
    };

    const rules = getModalityPageRules("ALL", custom);

    // Backup pass always available; RFID + door scanner on
    expect(rules.isStudentShowQrActive).toBe(true);
    expect(rules.isRfidIssuancePrimary).toBe(true);
    expect(rules.isStudentDoorScannerActive).toBe(true);
    expect(rules.locks.rfid).toBe(true);
    expect(rules.locks.staticQr).toBe(true);

    // Face ID off
    expect(rules.isDriverGateCameraActive).toBe(false);
    expect(rules.locks.faceId).toBe(false);

    expect(rules.studentPassBadge).toBe("HYBRID");
    expect(rules.driverCameraStandbyReason).toContain("Face ID Biometric lock is currently disabled");
  });

  it("handles Face ID only configuration without other locks", () => {
    const custom: ValidationLocksConfig = {
      faceId: true,
      dynamicQr: false,
      rfid: false,
      staticQr: false,
    };

    const rules = getModalityPageRules("FACE_ID", custom);

    expect(rules.isDriverGateCameraActive).toBe(true);
    expect(rules.isStudentShowQrActive).toBe(true);
    expect(rules.isStudentDoorScannerActive).toBe(false);
    expect(rules.isRfidIssuancePrimary).toBe(false);
    expect(rules.studentPassBadge).toBe("FACE_ID");
    expect(rules.driverCameraStandbyReason).toBeUndefined();
  });

  it("handles every switchable lock active at once (Universal Gate Mode)", () => {
    const rules = getModalityPageRules("ALL", DEFAULT_VALIDATION_LOCKS);

    expect(rules.isDriverGateCameraActive).toBe(true);
    expect(rules.isStudentShowQrActive).toBe(true);
    expect(rules.isStudentDoorScannerActive).toBe(true);
    expect(rules.isRfidIssuancePrimary).toBe(true);
    expect(rules.isConductorBusQrActive).toBe(true);
    expect(rules.conductorScannerRole).toBe("BACKUP_EXCEPTION");
    expect(rules.studentPassBadge).toBe("HYBRID");
    expect(rules.modeLabel).toContain("Universal Parallel Gate");
  });
});
