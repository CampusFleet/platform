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
  MapPin,
  Sparkles,
  SlidersHorizontal,
} from "lucide-react";
import type { TransitAttendanceMode, ValidationLocksConfig } from "@/lib/types";
import { DEFAULT_VALIDATION_LOCKS } from "@/lib/types";
import { activeMethodCount, normalizeLocks } from "./locks";

/**
 * Universal Feature & Page Activation Matrix based on Institutional Attendance Policy.
 */
export interface ModalityPageRules {
  mode: TransitAttendanceMode;
  locks: ValidationLocksConfig;
  modeLabel: string;
  modeDescription: string;

  // Student Portal
  /** The one switchable method that is on, else HYBRID. DYNAMIC_QR = ESP32 door display. */
  studentPassBadge: "GPS" | "FACE_ID" | "DYNAMIC_QR" | "RFID" | "HYBRID";
  isStudentDoorScannerActive: boolean; // /portal/qr/scan
  isStudentShowQrActive: boolean;      // /portal/qr/show
  studentQrConnectLabel: string;       // Bottom nav and portal hub label

  // Conductor Cockpit
  isConductorBusQrActive: boolean;     // /conductor/bus-qr (live check-in QR, always on)
  conductorScannerRole: "PRIMARY" | "BACKUP_EXCEPTION" | "HYBRID";
  conductorGateMirroringEnabled: boolean; // Manifest APC HUD

  // Driver Cockpit
  isDriverGateCameraActive: boolean;   // <DriverGateCameraConsole>
  driverCameraStandbyReason?: string;

  // Transport Admin Desk
  isRfidIssuancePrimary: boolean;      // /engineer/rfid
  isEsp32ProvisioningPrimary: boolean; // ESP32 hardware: RFID readers, door cameras, door display
}

/**
 * Resolves active validation locks, falling back to legacy single mode if needed.
 * `dynamicQr` is the ESP32 door display (rolling QR). The student's bus pass is not a method: staff always
 * scan it (/portal/qr/show → /api/boarding/scan). There is no static QR (docs/BOARDING_LAYERS.md).
 */
export function resolveValidationLocks(
  mode?: TransitAttendanceMode,
  locks?: Partial<ValidationLocksConfig> | null
): ValidationLocksConfig {
  return normalizeLocks(locks, mode);
}

/** Staff wording: the fallbacks that are always on and are not settings (docs/BOARDING_LAYERS.md). */
export const ALWAYS_ON_BACKUPS = "Always on as backup: conductor's QR, transport manager's QR, bus pass scan, bus card check.";

/** "a", "a and b", "a, b and c". */
function joinAnd(items: string[]): string {
  return items.length <= 1 ? items[0] || "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Evaluates the authoritative page activation rules for a given transit attendance mode and lock config.
 * Labels are staff wording built from the switchable methods that are on (GPS check-in, Face ID or its pilot,
 * ESP32 door display, RFID smart card); the always-on backups are never counted (docs/BOARDING_LAYERS.md).
 */
export function getModalityPageRules(
  mode: TransitAttendanceMode = "FACE_ID",
  customLocks?: Partial<ValidationLocksConfig> | null
): ModalityPageRules {
  const effectiveMode = mode || "FACE_ID";
  const locks = resolveValidationLocks(effectiveMode, customLocks);
  const activeCount = activeMethodCount(locks);
  const pilotBuses = locks.faceId ? locks.faceIdBusIds.length : 0;
  const rfidBuses = locks.rfid ? locks.rfidBusIds.length : 0;

  let badge: ModalityPageRules["studentPassBadge"] = "HYBRID";
  if (activeCount === 1) {
    if (locks.gps) badge = "GPS";
    else if (locks.faceId) badge = "FACE_ID";
    else if (locks.rfid) badge = "RFID";
    else if (locks.dynamicQr) badge = "DYNAMIC_QR";
  }

  // Same order as the student's Boarding screen: GPS first, then the bus door screen.
  let studentQrConnectLabel = "Bus Pass";
  if (locks.gps) studentQrConnectLabel = "Mark me on the bus";
  else if (locks.dynamicQr) studentQrConnectLabel = "Scan the bus door screen";
  else if (locks.rfid) studentQrConnectLabel = "Smart Card";

  // Other methods students use while the cabin camera is not used (staff wording).
  const otherWays = [locks.gps && "GPS check-in", locks.dynamicQr && "the ESP32 door display", locks.rfid && "RFID cards"].filter(Boolean) as string[];
  const driverCameraStandbyReason = locks.faceId
    ? undefined
    : otherWays.length
      ? `Face ID is off on your campus. Students board with ${joinWays(otherWays)}.`
      : "Face ID is off on your campus. The conductor checks students in.";

  const names = [
    locks.gps && "GPS check-in",
    locks.faceId && (pilotBuses ? "Face ID pilot" : "Face ID"),
    locks.dynamicQr && "ESP32 door display",
    locks.rfid && "RFID smart card",
  ].filter(Boolean) as string[];
  const label = activeCount === 4 ? "All boarding checks" : names.join(" + ") || "Backups only";
  const onNow = [
    locks.gps && "GPS check-in",
    locks.faceId && (pilotBuses ? `Face ID on ${pilotBuses} pilot ${pilotBuses === 1 ? "bus" : "buses"}` : "Face ID on every bus"),
    locks.dynamicQr && "ESP32 door display",
    locks.rfid && (rfidBuses ? `RFID smart card on ${rfidBuses} ${rfidBuses === 1 ? "bus" : "buses"}` : "RFID smart card"),
  ].filter(Boolean) as string[];
  const description = `${onNow.length ? `On: ${joinAnd(onNow)}. ` : ""}${ALWAYS_ON_BACKUPS}`;

  return {
    mode: effectiveMode,
    locks,
    modeLabel: label,
    modeDescription: description,
    studentPassBadge: badge,
    // The check-in scanner is an always-on fallback: it reads the conductor's and manager's rolling QR
    // (and the ESP32 door display when that is on). docs/BOARDING_LAYERS.md.
    isStudentDoorScannerActive: true,
    // The bus pass is always available to an active student (shown to staff).
    isStudentShowQrActive: true,
    studentQrConnectLabel,
    // The conductor's live check-in QR is an always-on fallback (own bus only).
    isConductorBusQrActive: true,
    // The conductor's pass scanner is always the backup tool.
    conductorScannerRole: "BACKUP_EXCEPTION",
    conductorGateMirroringEnabled: true,
    // Campus level. During a Face ID pilot the driver console also checks the trip's bus (faceIdOnForBus).
    isDriverGateCameraActive: locks.faceId,
    driverCameraStandbyReason,
    isRfidIssuancePrimary: locks.rfid,
    // ESP32 hardware: RFID readers, door cameras and the door display.
    isEsp32ProvisioningPrimary: locks.rfid || locks.faceId || locks.dynamicQr,
  };
}

/**
 * What a student can do at the bus to be marked on board, one phrase per method that is switched on.
 * Use this for every student-facing instruction so text never mentions a method that is off.
 */
export function boardingWays(locks: ValidationLocksConfig): string[] {
  const ways: string[] = [];
  if (locks.gps) ways.push("tap “Mark me on the bus” at your bus");
  if (locks.faceId) ways.push(locks.faceIdBusIds.length ? "look at the bus camera (Face ID buses only)" : "look at the bus camera");
  // Cached or broadcast locks from older code may not have the lists yet.
  if (locks.dynamicQr) ways.push(locks.dynamicQrBusIds?.length ? "scan the bus door screen (door display buses only)" : "scan the bus door screen");
  if (locks.rfid) ways.push(locks.rfidBusIds?.length ? "tap your RFID card (RFID buses only)" : "tap your RFID card");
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
          {locks.gps ? (
            <MapPin aria-hidden className="w-8 h-8 text-brand-500" />
          ) : locks.faceId ? (
            <ScanFace aria-hidden className="w-8 h-8 text-emerald-500" />
          ) : locks.dynamicQr ? (
            <QrCode aria-hidden className="w-8 h-8 text-brand-500" />
          ) : locks.rfid ? (
            <Radio aria-hidden className="w-8 h-8 text-brand-500" />
          ) : (
            <Layers aria-hidden className="w-8 h-8 text-amber-500" />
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
                ? `At the bus, ${joinWays(ways)}. If that does not work, scan the conductor's QR or show your bus pass.`
                : "At the bus, scan the conductor's QR or show your bus pass."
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
