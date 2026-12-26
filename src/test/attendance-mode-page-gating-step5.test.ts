import { describe, it, expect } from "vitest";
import { getModalityPageRules } from "@/lib/attendance/policy";
import type { ValidationLocksConfig } from "@/lib/types";

/** Page activation matrix (docs/BOARDING_LAYERS.md). Legacy modes keep GPS on (missing = on). */
const only = (on: Partial<ValidationLocksConfig>): ValidationLocksConfig => ({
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

describe("Step 5: Attendance Mode Feature & Page Activation Matrix", () => {
  describe("Always-on fallbacks (every mode and lock set)", () => {
    const sets = [undefined, only({ gps: true }), only({ faceId: true }), only({ rfid: true }), only({ dynamicQr: true })];
    it.each(["FACE_ID", "DYNAMIC_QR", "RFID", "ALL"] as const)("mode %s keeps the scanner, pass, conductor QR and backup scanner", (mode) => {
      for (const locks of sets) {
        const rules = getModalityPageRules(mode, locks);
        expect(rules.isStudentDoorScannerActive).toBe(true);
        expect(rules.isStudentShowQrActive).toBe(true);
        expect(rules.isConductorBusQrActive).toBe(true);
        expect(rules.conductorScannerRole).toBe("BACKUP_EXCEPTION");
      }
    });
  });

  describe("Legacy mode FACE_ID (GPS defaults on)", () => {
    const rules = getModalityPageRules("FACE_ID");
    it("turns on Face ID and GPS check-in only", () => {
      expect(rules.locks).toMatchObject({ gps: true, faceId: true, rfid: false, dynamicQr: false });
      expect(rules.studentPassBadge).toBe("HYBRID");
      expect(rules.studentQrConnectLabel).toBe("Mark me on the bus");
    });
    it("runs the driver gate camera; RFID issuance is secondary", () => {
      expect(rules.isDriverGateCameraActive).toBe(true);
      expect(rules.isRfidIssuancePrimary).toBe(false);
    });
  });

  describe("Single method on", () => {
    it("Face ID only → FACE_ID badge, Bus Pass label", () => {
      const rules = getModalityPageRules("FACE_ID", only({ faceId: true }));
      expect(rules.studentPassBadge).toBe("FACE_ID");
      expect(rules.studentQrConnectLabel).toBe("Bus Pass");
      expect(rules.isDriverGateCameraActive).toBe(true);
    });
    it("GPS only → GPS badge", () => {
      const rules = getModalityPageRules("ALL", only({ gps: true }));
      expect(rules.studentPassBadge).toBe("GPS");
      expect(rules.modeLabel).toBe("GPS check-in");
      expect(rules.isDriverGateCameraActive).toBe(false);
    });
    it("RFID only → RFID badge, Smart Card label, issuance primary, camera standby", () => {
      const rules = getModalityPageRules("RFID", only({ rfid: true }));
      expect(rules.studentPassBadge).toBe("RFID");
      expect(rules.studentQrConnectLabel).toBe("Smart Card");
      expect(rules.isRfidIssuancePrimary).toBe(true);
      expect(rules.isDriverGateCameraActive).toBe(false);
      expect(rules.driverCameraStandbyReason).toContain("RFID");
    });
    it("ESP32 door display only → DYNAMIC_QR badge, camera standby names the door display", () => {
      const rules = getModalityPageRules("DYNAMIC_QR", only({ dynamicQr: true }));
      expect(rules.studentPassBadge).toBe("DYNAMIC_QR");
      expect(rules.studentQrConnectLabel).toBe("Scan the bus door screen");
      expect(rules.isDriverGateCameraActive).toBe(false);
      expect(rules.driverCameraStandbyReason).toContain("ESP32 door display");
      expect(rules.isEsp32ProvisioningPrimary).toBe(true);
    });
  });

  describe("Mode: ALL", () => {
    const rules = getModalityPageRules("ALL");
    it("turns every switchable method on", () => {
      expect(rules.studentPassBadge).toBe("HYBRID");
      expect(rules.modeLabel).toBe("All boarding checks");
      expect(rules.isDriverGateCameraActive).toBe(true);
      expect(rules.isRfidIssuancePrimary).toBe(true);
    });
  });

  describe("Face ID pilot", () => {
    it("names the pilot buses in the staff description", () => {
      const rules = getModalityPageRules("ALL", only({ faceId: true, faceIdBusIds: [3, 7] }));
      expect(rules.modeLabel).toBe("Face ID pilot");
      expect(rules.modeDescription).toContain("Face ID on 2 pilot buses");
    });
  });

  describe("Fallback Behavior & Graceful Degradation", () => {
    it("falls back to FACE_ID safely when mode is undefined", () => {
      const rules = getModalityPageRules(undefined as any);
      expect(rules.mode).toBe("FACE_ID");
      expect(rules.isDriverGateCameraActive).toBe(true);
    });
  });

  describe("Transport Admin & Manager Hub Card Pruning", () => {
    it("prunes the RFID desk in FACE_ID and DYNAMIC_QR modes", () => {
      expect(getModalityPageRules("FACE_ID").isRfidIssuancePrimary).toBe(false);
      expect(getModalityPageRules("DYNAMIC_QR").isRfidIssuancePrimary).toBe(false);
    });
    it("includes the RFID desk in RFID and ALL modes", () => {
      expect(getModalityPageRules("RFID").isRfidIssuancePrimary).toBe(true);
      expect(getModalityPageRules("ALL").isRfidIssuancePrimary).toBe(true);
    });
  });
});
