/**
 * RFID reader setup protocol v1: serial frames, messages and the sealed envelope's plaintext layout.
 * Normative spec: CampusFleet/campusfleet-rfid-reader docs/PROTOCOL.md (the firmware's components/cf_setup implements
 * the same layouts; both test against docs/test-vectors/reader-v1.json). Pure TypeScript, shared with the Staff app.
 */
import {
  asciiBytes,
  bytesToAscii,
  concatBytes,
  cursor,
  fullyRead,
  readU16,
  readU32,
  readU64,
  readU8,
  take,
  toHex,
  u16,
  u32,
  u64,
  u8,
  type Cursor,
} from "@/lib/device-setup/bytes";
import { createLineSplitter, decodeFrameLine, encodeFrame, type FrameCodec, type FrameResult } from "@/lib/device-setup/frames";

export const PROTOCOL_VERSION = 1;
export const SERIAL_BAUD = 115200;
export const NONCE_BYTES = 16;
export const KEY_BYTES = 32;
export const HPKE_INFO = "campusfleet/rfid-reader/provision/v1";
export const ENVELOPE_FORMAT = 1;
/** Seconds a setup session lasts after the last frame from the screen (card taps go to the screen, not the server). */
export const SESSION_SECONDS = 30;

export const READER_CODEC: FrameCodec = { prefix: "CFR1:", maxPayload: 400, maxLineChars: 600 };
/** The door display's frames: a board that prints these runs the door display firmware, not the reader's. */
export const DOOR_DISPLAY_PREFIX = "CF1:";

export const MSG = {
  HELLO: 0x01,
  INFO: 0x81,
  PROVISION: 0x02,
  PROVISIONED: 0x82,
  WIFI_SET: 0x03,
  WIFI_RESULT: 0x83,
  WIFI_SCAN: 0x04,
  WIFI_LIST: 0x84,
  STATUS: 0x05,
  STATUS_REPLY: 0x85,
  FORGET: 0x06,
  FORGOTTEN: 0x86,
  CARD: 0x90,
  ERROR: 0x7f,
} as const;

export const DEVICE_ERROR = {
  BAD_FRAME: 1,
  UNSUPPORTED: 2,
  BAD_PAYLOAD: 3,
  SEAL_INVALID: 4,
  NONCE_MISMATCH: 5,
  STORAGE: 6,
  WRONG_DEVICE: 7,
  BUSY: 8,
} as const;
export type DeviceErrorName = keyof typeof DEVICE_ERROR;

export const FLAG = { SET_UP: 1, READER_OK: 2, WIFI_SAVED: 4, WIFI_CONNECTED: 8, CLOCK_VALID: 16, SERVER_OK: 32 } as const;

export const WIFI_MODE = { TEST: 0, SAVE_ONLY: 1 } as const;
export const WIFI_STATUS = { CONNECTED: 0, NOT_FOUND: 1, WRONG_PASSWORD: 2, FAILED: 3, TIMEOUT: 4, SAVED_NOT_TESTED: 5 } as const;
export type WifiStatusName = keyof typeof WIFI_STATUS;

/** `esp_chip_model_t` values the INFO message can carry. */
export const CHIP_NAMES: Record<number, string> = { 1: "ESP32", 2: "ESP32-S2", 9: "ESP32-S3", 5: "ESP32-C3", 12: "ESP32-C2", 13: "ESP32-C6", 16: "ESP32-H2", 18: "ESP32-P4" };
export const SUPPORTED_CHIP = 1;

/** Bus number and firmware text: ASCII letters, digits, space, dot and dash. */
const LABEL_RE = /^[0-9A-Za-z .-]*$/;
const UUID_HEX_RE = /^[0-9a-fA-F]{32}$/;

export const encodeReaderFrame = (type: number, payload: Uint8Array) => encodeFrame(READER_CODEC, type, payload);
export const decodeReaderLine = (line: string): FrameResult | null => decodeFrameLine(READER_CODEC, line);
export const readerLineSplitter = (onLine: (line: string) => void) => createLineSplitter(READER_CODEC.maxLineChars, onLine);

// ─── Field helpers ─────────────────────────────────────────────────────────

const macText = (b: Uint8Array) => Array.from(b, (x) => (x < 16 ? "0" : "") + x.toString(16).toUpperCase()).join(":");

export function macBytes(mac: string): Uint8Array {
  const parts = mac.split(":");
  if (parts.length !== 6 || parts.some((p) => !/^[0-9A-Fa-f]{2}$/.test(p))) throw new RangeError("bad MAC");
  return Uint8Array.from(parts.map((p) => parseInt(p, 16)));
}

function fixed(bytes: Uint8Array, size: number): Uint8Array {
  if (bytes.length !== size) throw new RangeError(`expected ${size} bytes`);
  return bytes;
}

function label(text: string, max: number, min = 0): Uint8Array {
  const b = asciiBytes(text);
  if (!b || b.length > max || b.length < min || !LABEL_RE.test(text)) throw new RangeError("bad text field");
  return concatBytes(u8(b.length), b);
}

/** 1-byte length + raw bytes (SSIDs and passwords may hold any byte except NUL). */
function raw8(bytes: Uint8Array, max: number, min = 0): Uint8Array {
  if (bytes.length > max || bytes.length < min || bytes.includes(0)) throw new RangeError("bad field");
  return concatBytes(u8(bytes.length), bytes);
}

function readLabel(c: Cursor, min: number, max: number): string | null {
  const n = readU8(c);
  if (!c.ok || n < min || n > max) return null;
  const t = bytesToAscii(take(c, n));
  return c.ok && LABEL_RE.test(t) ? t : null;
}

function readRaw8(c: Cursor, min: number, max: number): Uint8Array | null {
  const n = readU8(c);
  if (!c.ok || n < min || n > max) return null;
  const b = take(c, n);
  return c.ok ? b : null;
}

const utf8 = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: false }).decode(b);
const utf8Bytes = (s: string) => new TextEncoder().encode(s);
const readI8 = (c: Cursor) => {
  const v = readU8(c);
  return v >= 0x80 ? v - 0x100 : v;
};

// ─── Messages ──────────────────────────────────────────────────────────────

export interface ReaderInfo {
  protocol: number;
  chip: number;
  chipName: string;
  chipRevision: number;
  mac: string;
  publicKey: Uint8Array;
  deviceNonce: Uint8Array;
  hostNonce: Uint8Array;
  flags: number;
  setUp: boolean;
  readerOk: boolean;
  wifiSaved: boolean;
  wifiConnected: boolean;
  clockValid: boolean;
  serverOk: boolean;
  busId: number;
  keyVersion: number;
  queueDepth: number;
  firmwareVersion: string;
  busNumber: string;
  ssid: string;
}

export interface Provisioned {
  setupId: Uint8Array;
  busId: number;
  keyVersion: number;
  proof: Uint8Array;
  deviceNonce: Uint8Array;
}

export interface WifiResult {
  status: WifiStatusName;
  saved: boolean;
  rssi: number;
  ip: string | null;
}

export interface WifiNetwork {
  ssid: string;
  rssi: number;
  secure: boolean;
}

export interface ReaderStatus {
  hostNonce: Uint8Array;
  flags: number;
  setUp: boolean;
  readerOk: boolean;
  wifiSaved: boolean;
  wifiConnected: boolean;
  clockValid: boolean;
  serverOk: boolean;
  busId: number;
  keyVersion: number;
  queueDepth: number;
  rssi: number;
  lastServerCode: number;
  /** null = no report yet since boot. */
  lastServerAgeS: number | null;
  uptimeS: number;
  timeMs: number;
}

export interface CardRead {
  uid: string;
  sak: number;
  atqa: number;
}

export interface DeviceErrorReply {
  requestType: number;
  code: number;
  name: DeviceErrorName | "UNKNOWN";
  message: string;
}

export const flagInfo = (flags: number) => ({
  setUp: (flags & FLAG.SET_UP) !== 0,
  readerOk: (flags & FLAG.READER_OK) !== 0,
  wifiSaved: (flags & FLAG.WIFI_SAVED) !== 0,
  wifiConnected: (flags & FLAG.WIFI_CONNECTED) !== 0,
  clockValid: (flags & FLAG.CLOCK_VALID) !== 0,
  serverOk: (flags & FLAG.SERVER_OK) !== 0,
});

export const encodeHello = (hostNonce: Uint8Array) => encodeReaderFrame(MSG.HELLO, fixed(hostNonce, NONCE_BYTES));
export const encodeStatus = (hostNonce: Uint8Array) => encodeReaderFrame(MSG.STATUS, fixed(hostNonce, NONCE_BYTES));
export const encodeForget = (hostNonce: Uint8Array) => encodeReaderFrame(MSG.FORGET, fixed(hostNonce, NONCE_BYTES));
export const encodeWifiScan = () => encodeReaderFrame(MSG.WIFI_SCAN, new Uint8Array(0));

export function encodeProvision(elapsedMs: number, envelope: Uint8Array): string {
  const elapsed = Math.max(0, Math.min(0xffff, Math.round(elapsedMs)));
  return encodeReaderFrame(MSG.PROVISION, concatBytes(u16(elapsed), u16(envelope.length), envelope));
}

/** Password: empty (open network) or 8–64 characters (WPA2/WPA3). */
export function wifiPasswordProblem(password: string): string | null {
  const n = utf8Bytes(password).length;
  if (n === 0) return null;
  if (n < 8) return "A Wi-Fi password has at least 8 characters. Leave it empty for an open network.";
  if (n > 64) return "A Wi-Fi password has at most 64 characters.";
  return null;
}

export function encodeWifiSet(mode: number, ssid: string, password: string): string {
  return encodeReaderFrame(MSG.WIFI_SET, concatBytes(u8(mode), raw8(utf8Bytes(ssid), 32, 1), raw8(utf8Bytes(password), 64)));
}

export function decodeInfo(payload: Uint8Array): ReaderInfo | null {
  const c = cursor(payload);
  const protocol = readU8(c);
  const chip = readU8(c);
  const chipRevision = readU16(c);
  const mac = take(c, 6);
  const publicKey = take(c, KEY_BYTES);
  const deviceNonce = take(c, NONCE_BYTES);
  const hostNonce = take(c, NONCE_BYTES);
  const flags = readU8(c);
  const busId = readU32(c);
  const keyVersion = readU32(c);
  const queueDepth = readU16(c);
  const firmwareVersion = readLabel(c, 1, 31);
  const busNumber = readLabel(c, 0, 15);
  const ssid = readRaw8(c, 0, 32);
  if (!fullyRead(c) || firmwareVersion === null || busNumber === null || ssid === null) return null;
  return {
    protocol,
    chip,
    chipName: CHIP_NAMES[chip] ?? `chip ${chip}`,
    chipRevision,
    mac: macText(mac),
    publicKey,
    deviceNonce,
    hostNonce,
    flags,
    ...flagInfo(flags),
    busId,
    keyVersion,
    queueDepth,
    firmwareVersion,
    busNumber,
    ssid: utf8(ssid),
  };
}

export function decodeProvisioned(payload: Uint8Array): Provisioned | null {
  const c = cursor(payload);
  const out: Provisioned = { setupId: take(c, 16), busId: readU32(c), keyVersion: readU32(c), proof: take(c, 16), deviceNonce: take(c, NONCE_BYTES) };
  return fullyRead(c) ? out : null;
}

const WIFI_NAMES = Object.keys(WIFI_STATUS) as WifiStatusName[];

export function decodeWifiResult(payload: Uint8Array): WifiResult | null {
  const c = cursor(payload);
  const status = readU8(c);
  const saved = readU8(c);
  const rssi = readI8(c);
  const ip = take(c, 4);
  const name = WIFI_NAMES.find((k) => WIFI_STATUS[k] === status);
  if (!fullyRead(c) || !name || saved > 1) return null;
  return { status: name, saved: saved === 1, rssi, ip: ip.some((b) => b !== 0) ? Array.from(ip).join(".") : null };
}

export function decodeWifiList(payload: Uint8Array): WifiNetwork[] | null {
  const c = cursor(payload);
  const n = readU8(c);
  if (!c.ok || n > 10) return null;
  const out: WifiNetwork[] = [];
  for (let i = 0; i < n; i++) {
    const rssi = readI8(c);
    const secure = readU8(c);
    const ssid = readRaw8(c, 1, 32);
    if (!c.ok || ssid === null || secure > 1) return null;
    out.push({ ssid: utf8(ssid), rssi, secure: secure === 1 });
  }
  return fullyRead(c) ? out : null;
}

export function decodeStatusReply(payload: Uint8Array): ReaderStatus | null {
  const c = cursor(payload);
  const hostNonce = take(c, NONCE_BYTES);
  const flags = readU8(c);
  const busId = readU32(c);
  const keyVersion = readU32(c);
  const queueDepth = readU16(c);
  const rssi = readI8(c);
  const lastServerCode = readU16(c);
  const age = readU32(c);
  const uptimeS = readU32(c);
  const timeMs = readU64(c);
  if (!fullyRead(c)) return null;
  return { hostNonce, flags, ...flagInfo(flags), busId, keyVersion, queueDepth, rssi, lastServerCode, lastServerAgeS: age === 0xffffffff ? null : age, uptimeS, timeMs };
}

export function decodeCard(payload: Uint8Array): CardRead | null {
  const c = cursor(payload);
  const n = readU8(c);
  if (!c.ok || n < 4 || n > 10) return null;
  const uid = take(c, n);
  const sak = readU8(c);
  const atqa = readU16(c);
  if (!fullyRead(c)) return null;
  return { uid: toHex(uid).toUpperCase(), sak, atqa };
}

export function decodeDeviceError(payload: Uint8Array): DeviceErrorReply | null {
  const c = cursor(payload);
  const requestType = readU8(c);
  const code = readU8(c);
  const n = readU8(c);
  if (!c.ok || n > 80) return null;
  const message = bytesToAscii(take(c, n));
  if (!fullyRead(c)) return null;
  const name = (Object.keys(DEVICE_ERROR) as DeviceErrorName[]).find((k) => DEVICE_ERROR[k] === code) ?? "UNKNOWN";
  return { requestType, code, name, message: message.replace(/[^\x20-\x7e]/g, "?") };
}

// Board-side encoders: the simulated reader in tests and the firmware test vectors use them.

export function encodeInfo(i: Omit<ReaderInfo, "chipName" | keyof ReturnType<typeof flagInfo>>): string {
  return encodeReaderFrame(
    MSG.INFO,
    concatBytes(
      u8(i.protocol),
      u8(i.chip),
      u16(i.chipRevision),
      macBytes(i.mac),
      fixed(i.publicKey, KEY_BYTES),
      fixed(i.deviceNonce, NONCE_BYTES),
      fixed(i.hostNonce, NONCE_BYTES),
      u8(i.flags),
      u32(i.busId),
      u32(i.keyVersion),
      u16(i.queueDepth),
      label(i.firmwareVersion, 31, 1),
      label(i.busNumber, 15),
      raw8(utf8Bytes(i.ssid), 32)
    )
  );
}

export function encodeProvisioned(p: Provisioned): string {
  return encodeReaderFrame(MSG.PROVISIONED, concatBytes(fixed(p.setupId, 16), u32(p.busId), u32(p.keyVersion), fixed(p.proof, 16), fixed(p.deviceNonce, NONCE_BYTES)));
}

export function encodeWifiResult(r: { status: number; saved: boolean; rssi: number; ip?: number[] }): string {
  const ip = Uint8Array.from(r.ip ?? [0, 0, 0, 0]);
  return encodeReaderFrame(MSG.WIFI_RESULT, concatBytes(u8(r.status), u8(r.saved ? 1 : 0), u8(r.rssi & 0xff), fixed(ip, 4)));
}

export function encodeWifiList(list: WifiNetwork[]): string {
  return encodeReaderFrame(MSG.WIFI_LIST, concatBytes(u8(list.length), ...list.map((n) => concatBytes(u8(n.rssi & 0xff), u8(n.secure ? 1 : 0), raw8(utf8Bytes(n.ssid), 32, 1)))));
}

export function encodeStatusReply(s: Omit<ReaderStatus, keyof ReturnType<typeof flagInfo>>): string {
  return encodeReaderFrame(
    MSG.STATUS_REPLY,
    concatBytes(
      fixed(s.hostNonce, NONCE_BYTES),
      u8(s.flags),
      u32(s.busId),
      u32(s.keyVersion),
      u16(s.queueDepth),
      u8(s.rssi & 0xff),
      u16(s.lastServerCode),
      u32(s.lastServerAgeS === null ? 0xffffffff : s.lastServerAgeS),
      u32(s.uptimeS),
      u64(s.timeMs)
    )
  );
}

export function encodeCard(uidHex: string, sak = 0x08, atqa = 0x0004): string {
  const uid = Uint8Array.from(uidHex.match(/../g)!.map((h) => parseInt(h, 16)));
  return encodeReaderFrame(MSG.CARD, concatBytes(u8(uid.length), uid, u8(sak), u16(atqa)));
}

export function encodeDeviceError(requestType: number, code: number, message: string): string {
  const m = asciiBytes(message.slice(0, 80)) ?? new Uint8Array(0);
  return encodeReaderFrame(MSG.ERROR, concatBytes(u8(requestType), u8(code), u8(m.length), m));
}

// ─── Envelope plaintext (sealed by the server, opened only by the board) ───

export interface EnvelopeContent {
  setupId: Uint8Array;
  mac: string;
  deviceNonce: Uint8Array;
  busId: number;
  keyVersion: number;
  deviceKey: Uint8Array;
  serverTimeMs: number;
  busNumber: string;
  /** "https://campusfleet.vercel.app": the reader appends /api/telematics/rfid. */
  apiBase: string;
}

const API_BASE_RE = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?$/;

export function encodeEnvelopeContent(e: EnvelopeContent): Uint8Array {
  if (!e.busNumber) throw new RangeError("bus number required");
  if (!(e.keyVersion >= 1) || !(e.busId >= 1)) throw new RangeError("bus id and key version must be ≥ 1");
  if (!API_BASE_RE.test(e.apiBase) || e.apiBase.length > 96) throw new RangeError("api base must be https://host");
  return concatBytes(
    u8(ENVELOPE_FORMAT),
    fixed(e.setupId, 16),
    macBytes(e.mac),
    fixed(e.deviceNonce, NONCE_BYTES),
    u32(e.busId),
    u32(e.keyVersion),
    fixed(e.deviceKey, KEY_BYTES),
    u64(e.serverTimeMs),
    label(e.busNumber, 15, 1),
    concatBytes(u8(e.apiBase.length), asciiBytes(e.apiBase)!)
  );
}

export function decodeEnvelopeContent(bytes: Uint8Array): EnvelopeContent | null {
  const c = cursor(bytes);
  if (readU8(c) !== ENVELOPE_FORMAT) return null;
  const setupId = take(c, 16);
  const mac = macText(take(c, 6));
  const deviceNonce = take(c, NONCE_BYTES);
  const busId = readU32(c);
  const keyVersion = readU32(c);
  const deviceKey = take(c, KEY_BYTES);
  const serverTimeMs = readU64(c);
  const busNumber = readLabel(c, 1, 15);
  const apiRaw = readRaw8(c, 8, 96);
  if (!fullyRead(c) || busNumber === null || apiRaw === null || keyVersion < 1 || busId < 1) return null;
  const apiBase = bytesToAscii(apiRaw);
  if (!API_BASE_RE.test(apiBase)) return null;
  return { setupId, mac, deviceNonce, busId, keyVersion, deviceKey, serverTimeMs, busNumber, apiBase };
}

/** UUID string ↔ 16 bytes (setup ids travel as bytes inside the envelope). */
export function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  if (!UUID_HEX_RE.test(hex)) throw new RangeError("bad uuid");
  return Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
}

export function bytesToUuid(b: Uint8Array): string {
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Card numbers as stored (students.rfid_card_id): uppercase hex of a 4, 7 or 10 byte UID. */
export const CARD_UID_RE = /^(?:[0-9A-F]{8}|[0-9A-F]{14}|[0-9A-F]{20})$/;
export const normalizeCardUid = (raw: string) => raw.replace(/[\s:-]/g, "").toUpperCase();
