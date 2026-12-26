/**
 * JSON contract of /api/developer/devices/bus-displays/* (setup: developer only; the GET list /api/engineer/bus-displays: transport engineer). Shared by the website and the Staff app;
 * the Staff app validates responses with its own zod schemas built from these shapes.
 */

export type DisplayStatus = "PENDING" | "ACTIVE";

export interface BusDisplayInfo {
  id: string;
  status: DisplayStatus;
  keyVersion: number;
  deviceId: string;
  firmwareVersion: string;
  setUpAt: string | null;
  setUpBy: string | null;
  lastCheckedAt: string | null;
  lastScanAt: string | null;
  clockOffsetMs: number;
}

export interface BusDisplayRow {
  busId: number;
  busNumber: number;
  registrationNo: string | null;
  display: BusDisplayInfo | null;
  /** The bus has an ACTIVE door display. Optional only for older callers; GET /api/engineer/bus-displays always sends it. */
  installed?: boolean;
  /** The engineer's setting covers this bus (doorDisplayOnForBus; false when the setting cannot be read). Live = installed && on. */
  on?: boolean;
}

export interface FirmwareFile {
  name: string;
  offset: number;
  size: number;
  sha256: string;
  /** Same-origin download path (the server checks the SHA-256 before it sends the file). */
  url: string;
}

export interface FirmwareRelease {
  version: string;
  chip: "ESP32";
  files: FirmwareFile[];
  notesUrl: string;
}

export interface WiringVideo {
  url: string;
  posterUrl: string | null;
  durationSec: number;
}

/** GET /api/engineer/bus-displays */
export interface BusDisplaysResponse {
  success: true;
  /** false until the server has BUS_DISPLAY_SECRET and the bus_displays table: setup is not possible yet. */
  configured: boolean;
  buses: BusDisplayRow[];
  firmware: FirmwareRelease | null;
  video: WiringVideo | null;
  /** Days without a clock check after which a display shows "Check the clock". */
  checkAfterDays: number;
  /** Campus door display setting: on, and on every bus (true) or only the picked buses (false). */
  door?: { on: boolean; allBuses: boolean };
}

/** POST /api/developer/devices/bus-displays/provision */
export interface ProvisionRequest {
  busId: number;
  device: {
    protocol: number;
    chip: string;
    mac: string;
    publicKey: string; // base64url, 32 bytes
    nonce: string; // base64url, 16 bytes
    firmwareVersion: string;
  };
}

export interface ProvisionResponse {
  success: true;
  provisionId: string;
  envelope: string; // base64url
  busNumber: number;
  keyVersion: number;
  serverTimeMs: number;
}

/** POST /api/developer/devices/bus-displays/:id/confirm */
export interface ConfirmRequest {
  proof: string; // 32 hex characters
  deviceTimeMs: number;
}

export interface ConfirmResponse {
  success: true;
  display: BusDisplayInfo;
  busNumber: number;
  replacedOldDisplay: boolean;
}

/** POST /api/developer/devices/bus-displays/check */
export interface CheckRequest {
  code: string;
  source: "usb" | "camera";
  /** usb only: the board's clock when it answered, and how long ago that was. */
  deviceTimeMs?: number;
  ageMs?: number;
}

export type CheckFailureCode = "INVALID_CODE" | "NO_DISPLAY" | "WRONG_KEY" | "CLOCK_OFF";

export type CheckResponse =
  | { success: true; busNumber: number; clockOffsetMs: number; display: BusDisplayInfo }
  | { success: false; code: CheckFailureCode; message: string; busNumber?: number; clockOffsetMs?: number };

export const NOT_CONFIGURED_TEXT = "Door displays are not ready on the server yet. Ask the developer to finish the server setup.";

/** Error body of every route (HTTP 4xx/5xx). */
export interface ApiErrorBody {
  success: false;
  code?: string;
  error: string;
}
