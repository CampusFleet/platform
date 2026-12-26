/**
 * Pure helpers for the door display screens (list badge, meta lines, check results, error text).
 * No DOM and no server imports; tests in src/test/bus-display-view.test.ts.
 */
import { needsClockCheck } from "@/lib/bus-display/clock";
import { SETUP_ERROR_TEXT, type SetupErrorCode } from "@/lib/bus-display/shared/setup-flow";
import type { BusDisplayInfo, CheckResponse } from "@/lib/bus-display/shared/api-types";

export type DisplayBadgeLabel = "Not set up" | "Ready" | "Check the clock" | "Finishing setup";
export interface DisplayBadge {
  label: DisplayBadgeLabel;
  tone: "neutral" | "green" | "amber";
}

/** No display → "Not set up"; setup not confirmed yet → "Finishing setup"; no clock check for 30 days → "Check the clock". */
export function displayBadge(display: BusDisplayInfo | null, nowMs: number): DisplayBadge {
  if (!display) return { label: "Not set up", tone: "neutral" };
  if (display.status === "PENDING") return { label: "Finishing setup", tone: "amber" };
  if (needsClockCheck(display.lastCheckedAt, display.setUpAt, nowMs)) return { label: "Check the clock", tone: "amber" };
  return { label: "Ready", tone: "green" };
}

export type EngineerDisplayLabel = "No display" | "Being set up" | "Installed" | "Clock check due";

/** Engineer list status: no ACTIVE display → "No display" (or "Being set up"); else "Installed" or "Clock check due". */
export function engineerDisplayBadge(display: BusDisplayInfo | null, nowMs: number): { label: EngineerDisplayLabel; tone: DisplayBadge["tone"] } {
  if (!display) return { label: "No display", tone: "neutral" };
  if (display.status === "PENDING") return { label: "Being set up", tone: "neutral" };
  if (needsClockCheck(display.lastCheckedAt, display.setUpAt, nowMs)) return { label: "Clock check due", tone: "amber" };
  return { label: "Installed", tone: "green" };
}

export const busLabel = (busNumber: number | string) => `Bus ${busNumber}`;

const DAY_MS = 86_400_000;

/** "just now", "5 min ago", "3 h ago", "yesterday", "12 days ago", "3 months ago"; null when the time is missing or invalid. */
export function timeAgo(iso: string | null | undefined, nowMs: number): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor((nowMs - t) / DAY_MS);
  if (days <= 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  return `${Math.round(days / 30)} months ago`;
}

/** "0.4 s off": how far the display's clock is from the server's, either way, to a tenth of a second. */
export function clockOffText(offsetMs: number): string {
  return `${(Math.round(Math.abs(offsetMs) / 100) / 10).toFixed(1)} s off`;
}

const DAY_FORMAT = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });

/** "3 Jan 2027" (IST); null when the time is missing or invalid. */
export function formatDay(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : DAY_FORMAT.format(new Date(t));
}

/** "Set up 3 Jan 2027 by Ravi Kumar · key v2" (a setup still running: "Setup started by Ravi Kumar · key v2"). */
export function setUpLine(d: BusDisplayInfo): string {
  const by = d.setUpBy ? ` by ${d.setUpBy}` : "";
  const day = formatDay(d.setUpAt);
  const head = d.status === "PENDING" || !day ? `Setup started${by}` : `Set up ${day}${by}`;
  return `${head} · key v${d.keyVersion}`;
}

/** "Last checked 3 days ago · clock 0.4 s off", or "Not checked yet". */
export function checkedLine(d: BusDisplayInfo, nowMs: number): string {
  const ago = timeAgo(d.lastCheckedAt, nowMs);
  return ago ? `Last checked ${ago} · clock ${clockOffText(d.clockOffsetMs)}` : "Not checked yet";
}

export interface CheckOutcome {
  ok: boolean;
  text: string;
  /** Set when the code came from another bus's display than the one being checked. */
  note?: string;
}

/** Result line of a check from the list: "Display works · clock 0.4 s off", else the server's message. */
export function checkOutcome(r: CheckResponse, expectedBusNumber: number): CheckOutcome {
  if (!r.success) return { ok: false, text: r.message || SETUP_ERROR_TEXT.CHECK_FAILED };
  const note = r.busNumber !== expectedBusNumber ? `This code is from ${busLabel(r.busNumber)}'s display.` : undefined;
  return { ok: true, text: `Display works · clock ${clockOffText(r.clockOffsetMs)}`, note };
}

export const PORT_BUSY_TEXT = "Could not open the board's port. Close other apps that use it, such as a serial monitor, then choose the board again.";

/** Text for anything a setup or USB check throws: SetupError messages as they are, Web Serial port errors in plain words. */
export function setupFailureText(e: unknown): string {
  const err = (e && typeof e === "object" ? e : {}) as { code?: unknown; message?: unknown; name?: unknown };
  if (typeof err.code === "string" && err.code in SETUP_ERROR_TEXT) {
    return typeof err.message === "string" && err.message ? err.message : SETUP_ERROR_TEXT[err.code as SetupErrorCode];
  }
  if (err.name === "InvalidStateError" || err.name === "NetworkError") return PORT_BUSY_TEXT;
  return SETUP_ERROR_TEXT.NO_ANSWER;
}
