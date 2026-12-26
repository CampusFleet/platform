/**
 * JSON contract of the RFID reader routes. Shared by the website and the Staff app (which validates responses with its
 * own zod schemas built from these shapes). Never contains trip ids or keys.
 *   /api/engineer/rfid-readers/*  (transport engineers only)
 *   /api/telematics/rfid          (the readers themselves, signed)
 */

export interface ReaderHealth {
  rssi: number | null;
  queueDepth: number | null;
  readerOk: boolean | null;
  uptimeS: number | null;
  reportedAt: string | null;
}

export interface ReaderInfoRow {
  /** gate_devices.id */
  id: string;
  /** The board's MAC (X-CF-Device). */
  deviceId: string;
  keyVersion: number;
  firmwareVersion: string | null;
  setUpAt: string | null;
  setUpBy: string | null;
  lastSeenAt: string | null;
  online: boolean;
  health: ReaderHealth;
}

export interface ReaderBusRow {
  busId: number;
  busNumber: number;
  registrationNo: string | null;
  /** RFID boarding on for this bus (Transit settings: on, and all buses or this bus picked). */
  rfidOn: boolean;
  /** The bus has an RFID reader (gate_devices ESP32_RFID, not revoked). */
  installed: boolean;
  /** The engineer's setting covers this bus (same as rfidOn, but false when the setting cannot be read). Live = installed && on. */
  on: boolean;
  reader: ReaderInfoRow | null;
}

/** PATCH /api/engineer/devices/switch (docs/DEVICE_SETUP_SPLIT.md). */
export interface DeviceSwitchRequest {
  kind: "rfid" | "door";
  busId?: number;
  all?: boolean;
  on: boolean;
}
export interface DeviceSwitchResponse {
  rfid: { on: boolean; busIds: number[] };
  door: { on: boolean; busIds: number[] };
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

export interface SetupVideo {
  url: string;
  posterUrl: string | null;
  durationSec: number;
  title: string;
}

export interface UnknownCard {
  rfidCardId: string;
  busNumber: string | null;
  scannedAt: string;
}

/** GET /api/engineer/rfid-readers */
export interface ReadersResponse {
  success: true;
  /** Campus transit setting: RFID switched on, and on every bus (true) or only the picked buses (false). */
  rfid: { on: boolean; allBuses: boolean };
  buses: ReaderBusRow[];
  firmware: FirmwareRelease | null;
  video: SetupVideo | null;
  unknownCards: UnknownCard[];
  /** False until the database has the reader functions (migration 20270203_rfid_reader_setup.sql). */
  ready: boolean;
}

/** POST /api/developer/devices/rfid-readers/provision */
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
  setupId: string;
  envelope: string; // base64url
  busNumber: number;
  keyVersion: number;
  serverTimeMs: number;
}

/** POST /api/developer/devices/rfid-readers/confirm */
export interface ConfirmRequest {
  setupId: string;
  proof: string; // 32 hex characters
}

export interface ConfirmResponse {
  success: true;
  busNumber: number;
  keyVersion: number;
  /** MAC of the bus's previous reader, which stopped working now. */
  replacedReader: string | null;
  /** Bus number this board was on before (it moved here). */
  movedFromBus: number | null;
}

/** Error body of every route (HTTP 4xx/5xx). */
export interface ApiErrorBody {
  success: false;
  code?: string;
  error: string;
}

// ── Reader reports (POST /api/telematics/rfid, signed by the reader) ─────────

export interface ReaderTap {
  seq: number;
  /** Card UID, uppercase hex (4, 7 or 10 bytes). */
  uid: string;
  /** Unix ms of the tap on the reader's clock. */
  at: number;
}

export interface ReaderReport {
  firmware?: string;
  uptimeS?: number;
  rssi?: number;
  queueDepth?: number;
  readerOk?: boolean;
  taps: ReaderTap[];
}

/**
 * One answer per tap. Final answers remove the tap from the reader; ERROR keeps it for a retry.
 *   BOARDED / ALREADY: marked on this bus. WRONG_BUS: booked on another bus now. NO_RIDE: no booking now.
 *   UNKNOWN_CARD: no student has this card. SUSPENDED: transport access suspended. OFF: RFID is off for this bus.
 *   STALE: older than 12 hours or from the future.
 */
export type TapOutcome = "BOARDED" | "ALREADY" | "WRONG_BUS" | "NO_RIDE" | "UNKNOWN_CARD" | "SUSPENDED" | "OFF" | "STALE" | "ERROR";

export interface ReaderReportResponse {
  success: true;
  serverTime: number;
  busNumber: string | null;
  results: { seq: number; outcome: TapOutcome }[];
}
