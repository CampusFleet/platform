"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import Link from "next/link";
import {
  ScanFace,
  QrCode,
  Radio,
  ScanLine,
  Layers,
  ArrowRight,
  ShieldAlert,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import type { TransitAttendanceMode, ValidationLocksConfig } from "@/lib/types";
import { DEFAULT_VALIDATION_LOCKS } from "@/lib/types";

/**
 * Universal Feature & Page Activation Matrix based on Institutional Attendance Policy.
 */
export interface ModalityPageRules {
  mode: TransitAttendanceMode;
  locks: ValidationLocksConfig;
  modeLabel: string;
  modeDescription: string;

  // Student Portal
  studentPassBadge: "FACE_ID" | "DYNAMIC_QR" | "RFID" | "STATIC_QR" | "HYBRID";
  isStudentDoorScannerActive: boolean; // /portal/qr/scan
  isStudentShowQrActive: boolean;      // /portal/qr/show
  studentQrConnectLabel: string;       // Bottom nav and portal hub label

  // Conductor Cockpit
  isConductorBusQrActive: boolean;     // /conductor/bus-qr (print static/rolling bus door poster)
  conductorScannerRole: "PRIMARY" | "BACKUP_EXCEPTION" | "HYBRID";
  conductorGateMirroringEnabled: boolean; // Manifest APC HUD

  // Driver Cockpit
  isDriverGateCameraActive: boolean;   // <DriverGateCameraConsole>
  driverCameraStandbyReason?: string;

  // Transport Admin Desk
  isRfidIssuancePrimary: boolean;      // /transport-admin/rfid
  isEsp32ProvisioningPrimary: boolean; // /transport-admin/esp32
}

/**
 * Resolves active validation locks, falling back to legacy single mode if needed.
 * The rotating QR pass is no longer a boarding method: it is a permanent backup that staff scan
 * (/portal/qr/show → /api/boarding/scan). `dynamicQr` stays in the shape for compatibility but is
 * always false; stored values and the legacy "ALL" / "DYNAMIC_QR" modes never turn it on.
 */
export function resolveValidationLocks(
  mode?: TransitAttendanceMode,
  locks?: Partial<ValidationLocksConfig> | null
): ValidationLocksConfig {
  if (locks && typeof locks === "object") {
    return {
      faceId: Boolean(locks.faceId),
      dynamicQr: false,
      rfid: Boolean(locks.rfid),
      staticQr: Boolean(locks.staticQr),
    };
  }

  switch (mode) {
    case "DYNAMIC_QR":
      return { faceId: false, dynamicQr: false, rfid: false, staticQr: false };
    case "RFID":
      return { faceId: false, dynamicQr: false, rfid: true, staticQr: false };
    case "STATIC_QR":
      return { faceId: false, dynamicQr: false, rfid: false, staticQr: true };
    case "FACE_ID":
      return { faceId: true, dynamicQr: false, rfid: false, staticQr: false };
    case "ALL":
    default:
      return { faceId: true, dynamicQr: false, rfid: true, staticQr: true };
  }
}

/**
 * Evaluates the authoritative page activation rules for a given transit attendance mode and lock config.
 */
export function getModalityPageRules(
  mode: TransitAttendanceMode = "FACE_ID",
  customLocks?: ValidationLocksConfig
): ModalityPageRules {
  const effectiveMode = mode || "FACE_ID";
  const locks = resolveValidationLocks(effectiveMode, customLocks);
  const activeCount = [locks.faceId, locks.dynamicQr, locks.rfid, locks.staticQr].filter(Boolean).length;

  let badge: "FACE_ID" | "DYNAMIC_QR" | "RFID" | "STATIC_QR" | "HYBRID" = "HYBRID";
  if (activeCount === 1) {
    if (locks.faceId) badge = "FACE_ID";
    else if (locks.dynamicQr) badge = "DYNAMIC_QR";
    else if (locks.rfid) badge = "RFID";
    else if (locks.staticQr) badge = "STATIC_QR";
  }

  let studentQrConnectLabel = "Bus Pass";
  if (locks.dynamicQr && locks.staticQr) {
    studentQrConnectLabel = "QR & Passes";
  } else if (locks.dynamicQr) {
    studentQrConnectLabel = "QR Pass";
  } else if (locks.staticQr) {
    studentQrConnectLabel = "Scan Bus QR";
  } else if (locks.rfid) {
    studentQrConnectLabel = "Smart Card";
  }

  let driverCameraStandbyReason: string | undefined = undefined;
  if (!locks.faceId) {
    if (locks.dynamicQr && activeCount === 1) {
      driverCameraStandbyReason = "Institutional attendance policy is set to Dynamic QR Pass. Conductor handles boarding scans.";
    } else if (locks.rfid && activeCount === 1) {
      driverCameraStandbyReason = "Institutional attendance policy is set to RFID Smart Cards. Door reader handles tap-ins.";
    } else if (locks.staticQr && activeCount === 1) {
      driverCameraStandbyReason = "Institutional attendance policy is set to Bus Door QR. Students scan via phone within geofence.";
    } else {
      driverCameraStandbyReason = "Face ID Biometric lock is currently disabled in Transport Settings.";
    }
  }

  let label = "Multi-Modal Parallel Gate";
  let description = "Multiple gate validation locks active simultaneously across fleet vehicles.";
  if (locks.faceId && locks.rfid && locks.staticQr) {
    label = "Universal Parallel Gate (All Checks Active)";
    description = "Autonomous Face ID, RFID Smart Cards, and Bus QR active simultaneously. The QR pass stays a staff-scanned backup.";
  } else if (activeCount === 1) {
    if (locks.faceId) {
      label = "Autonomous Face ID";
      description = "Ceiling-mounted dual-gate AI cameras autonomously log boardings and alightings.";
    } else if (locks.dynamicQr) {
      label = "Dynamic Rotating QR";
      description = "Students present rolling time-synced QR tokens on their phones; conductors scan at bus doors.";
    } else if (locks.rfid) {
      label = "RFID Smart Card";
      description = "Students tap physical Mifare/NFC smart cards on vehicle door readers.";
    } else if (locks.staticQr) {
      label = "Physical Bus & Seat QR";
      description = "Physical QR posters on bus doors and seats scanned by student phones within geofence.";
    }
  }

  return {
    mode: effectiveMode,
    locks,
    modeLabel: label,
    modeDescription: description,
    studentPassBadge: badge,
    isStudentDoorScannerActive: locks.staticQr,
    // The bus pass is always available to an active student (shown to staff).
    isStudentShowQrActive: true,
    studentQrConnectLabel,
    isConductorBusQrActive: locks.staticQr,
    conductorScannerRole: locks.dynamicQr ? (activeCount > 1 ? "HYBRID" : "PRIMARY") : "BACKUP_EXCEPTION",
    conductorGateMirroringEnabled: true,
    isDriverGateCameraActive: locks.faceId,
    driverCameraStandbyReason,
    isRfidIssuancePrimary: locks.rfid,
    isEsp32ProvisioningPrimary: locks.rfid || locks.faceId,
  };
}

/**
 * What a student can do at the bus to be marked on board, one phrase per method that is switched on.
 * Use this for every student-facing instruction so text never mentions a method that is off.
 */
export function boardingWays(locks: ValidationLocksConfig): string[] {
  const ways: string[] = [];
  if (locks.faceId) ways.push("look at the door camera");
  if (locks.staticQr) ways.push("scan the bus QR");
  if (locks.rfid) ways.push("tap your RFID card");
  return ways;
}

/** "a", "a or b", "a, b or c". */
export function joinWays(ways: string[]): string {
  if (ways.length <= 1) return ways[0] || "";
  return `${ways.slice(0, -1).join(", ")} or ${ways[ways.length - 1]}`;
}

const CHANNEL_NAME = "campusfleet_attendance_policy";

type PolicyValue = { mode: TransitAttendanceMode; locks: ValidationLocksConfig };
const PolicyContext = createContext<PolicyValue | null>(null);

/**
 * Root-layout provider: the policy is read on the server (src/lib/attendance/server-policy.ts),
 * so every screen starts with the real methods instead of a stale browser copy or an "all on" guess.
 */
export function AttendancePolicyProvider({ initial, children }: { initial: PolicyValue | null; children: React.ReactNode }) {
  return <PolicyContext.Provider value={initial}>{children}</PolicyContext.Provider>;
}

/**
 * Active boarding methods. Starts from the server-rendered value, refreshes on mount / focus and
 * on admin changes in another tab. A failed refresh keeps the last known value.
 */
export function useAttendancePolicy() {
  const initial = useContext(PolicyContext);
  const [mode, setMode] = useState<TransitAttendanceMode>(initial?.mode || "ALL");
  const [locks, setLocks] = useState<ValidationLocksConfig>(initial?.locks || DEFAULT_VALIDATION_LOCKS);
  const [loading, setLoading] = useState(!initial);

  useEffect(() => {
    let alive = true;
    const sync = async () => {
      try {
        const res = await fetch("/api/fleet/settings", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (alive && data.success && data.settings) {
          const m = (data.settings.attendanceMode || "ALL") as TransitAttendanceMode;
          setMode(m);
          setLocks(resolveValidationLocks(m, data.settings.validationLocks));
        }
      } catch {
      } finally {
        if (alive) setLoading(false);
      }
    };
    sync();
    const onFocus = () => document.visibilityState === "visible" && sync();
    document.addEventListener("visibilitychange", onFocus);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (e) => {
        if (!alive || !e?.data) return;
        if (e.data.mode) setMode(e.data.mode);
        if (e.data.locks) setLocks(resolveValidationLocks(e.data.mode, e.data.locks));
      };
    } catch {}

    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onFocus);
      channel?.close();
    };
  }, []);

  const rules = getModalityPageRules(mode, locks);
  return { mode, locks, rules, loading };
}

/**
 * Dispatches a policy change broadcast across all browser tabs.
 */
export function broadcastAttendanceModeChange(
  mode: TransitAttendanceMode,
  locks?: ValidationLocksConfig
) {
  try {
    if (typeof window !== "undefined") {
      const cleanLocks = resolveValidationLocks(mode, locks);
      if ("BroadcastChannel" in window) {
        const channel = new BroadcastChannel(CHANNEL_NAME);
        channel.postMessage({ mode, locks: cleanLocks });
        channel.close();
      }
    }
  } catch {}
}

interface PolicyStandbyScreenProps {
  pageTitle: string;
  pageFeature: string;
  requiredModeDescription: string;
  /** Legacy single mode; ignored. The screen reads the live locks itself. */
  activeMode?: TransitAttendanceMode;
  returnHref?: string;
  returnLabel?: string;
}

/**
 * Shown when a page's boarding method is switched off. Lists only the methods that are on, so a
 * student is never told to use a method that is also off. The settings link is shown to staff pages only.
 */
export function PolicyStandbyScreen({
  pageTitle,
  pageFeature,
  requiredModeDescription,
  returnHref = "/conductor",
  returnLabel = "Return to Dashboard",
}: PolicyStandbyScreenProps) {
  const { locks, rules } = useAttendancePolicy();
  const ways = boardingWays(locks);
  const isStudentPage = returnHref.startsWith("/portal");

  return (
    <div className="min-h-[60dvh] w-full flex items-center justify-center p-4 animate-in fade-in duration-200">
      <div className="max-w-md w-full bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-5">
        <div className="w-16 h-16 rounded-2xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 flex items-center justify-center mx-auto">
          {locks.faceId ? (
            <ScanFace className="w-8 h-8 text-emerald-500" />
          ) : locks.dynamicQr || locks.staticQr ? (
            <QrCode className="w-8 h-8 text-brand-500" />
          ) : locks.rfid ? (
            <Radio className="w-8 h-8 text-brand-500" />
          ) : (
            <Layers className="w-8 h-8 text-amber-500" />
          )}
        </div>

        <div className="space-y-1.5">
          <h2 className="text-xl font-black text-zinc-900 dark:text-white">{pageTitle} is off</h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-sm mx-auto">
            {pageFeature} is switched off by the transport office. {requiredModeDescription}
          </p>
        </div>

        <div className="p-3.5 rounded-2xl bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-left text-xs space-y-1">
          <div className="font-bold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            <span>{isStudentPage ? "How to board now" : `Active: ${rules.modeLabel}`}</span>
          </div>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {isStudentPage
              ? ways.length
                ? `At the bus, ${joinWays(ways)}. The conductor can also check you in.`
                : "The conductor checks you in at the bus."
              : rules.modeDescription}
          </p>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row gap-2">
          <Link
            href={returnHref}
            className="flex-1 py-3 px-4 rounded-xl bg-brand-600 hover:bg-brand-500 active:scale-95 text-white font-black text-xs shadow-md transition-all flex items-center justify-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{returnLabel}</span>
          </Link>
          {returnHref.startsWith("/engineer") && (
            <Link
              href="/engineer/transit"
              className="py-3 px-3 rounded-xl bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 font-bold text-xs border border-zinc-200 dark:border-zinc-800 transition-all flex items-center justify-center gap-1"
              title="Transport settings"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Settings</span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
