/**
 * Door display setup protocol v1: serial frames, messages and the sealed envelope's plaintext layout.
 * Normative spec: campusfleet-bus-display/docs/PROTOCOL.md. Pure TypeScript, shared with the Staff app.
 */
import {
  asciiBytes,
  bytesToAscii,
  concatBytes,
  crc32,
  cursor,
  fromBase64Url,
  fullyRead,
  readI16,
  readU16,
  readU32,
  readU64,
  readU8,
  take,
  toBase64Url,
  toHex,
  u16,
  u32,
  u64,
  u8,
} from "./bytes";

export const PROTOCOL_VERSION = 1;
export const FRAME_PREFIX = "CF1:";
export const MAX_LINE_CHARS = 512;
export const MAX_PAYLOAD = 300;
export const SERIAL_BAUD = 115200;
export const STEP_SECONDS = 2;
export const NONCE_BYTES = 16;
export const KEY_BYTES = 32;

export const MSG = {
  HELLO: 0x01,
  INFO: 0x81,
  PROVISION: 0x02,
  PROVISIONED: 0x82,
  STATUS: 0x03,
  STATUS_REPLY: 0x83,
  ERROR: 0x7f,
} as const;

export const DEVICE_ERROR = {
  BAD_FRAME: 1,
  UNSUPPORTED: 2,
  BAD_PAYLOAD: 3,
  SEAL_INVALID: 4,
  NONCE_MISMATCH: 5,
  STORAGE: 6,
  CLOCK: 7,
  BUSY: 8,
} as const;
export type DeviceErrorName = keyof typeof DEVICE_ERROR;

export const FLAG = { SET_UP: 1, CLOCK_FOUND: 2, CLOCK_VALID: 4, SCREEN: 8 } as const;

/** `esp_chip_model_t` values the INFO message can carry. */
export const CHIP_NAMES: Record<number, string> = {
  1: "ESP32",
  2: "ESP32-S2",
  9: "ESP32-S3",
  5: "ESP32-C3",
  12: "ESP32-C2",
  13: "ESP32-C6",
  16: "ESP32-H2",
  18: "ESP32-P4",
};
export const SUPPORTED_CHIP = 1;

/** Bus number and firmware text: ASCII letters, digits, space, dot and dash. */
const LABEL_RE = /^[0-9A-Za-z .-]*$/;

// ─── Frames ────────────────────────────────────────────────────────────────

/** One frame as a full line ("CF1:<base64url>\n"). */
export function encodeFrame(type: number, payload: Uint8Array): string {
  if (payload.length > MAX_PAYLOAD) throw new RangeError("payload too long");
  const head = concatBytes(u8(type), u16(payload.length), payload);
  return FRAME_PREFIX + toBase64Url(concatBytes(head, u32(crc32(head)))) + "\n";
}

export type FrameResult =
  | { ok: true; type: number; payload: Uint8Array }
  | { ok: false; type: number | null; reason: "base64" | "length" | "crc" | "too_long" };

/** Parse one line. null when the line is not a frame (boot or log text). */
export function decodeFrameLine(rawLine: string): FrameResult | null {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (!line.startsWith(FRAME_PREFIX)) return null;
  if (line.length > MAX_LINE_CHARS) return { ok: false, type: null, reason: "too_long" };
  const bytes = fromBase64Url(line.slice(FRAME_PREFIX.length));
  if (!bytes) return { ok: false, type: null, reason: "base64" };
  if (bytes.length < 7) return { ok: false, type: bytes.length ? bytes[0] : null, reason: "length" };
  const type = bytes[0];
  const len = (bytes[1] << 8) | bytes[2];
  if (len > MAX_PAYLOAD || bytes.length !== 3 + len + 4) return { ok: false, type, reason: "length" };
  const c = cursor(bytes.subarray(3 + len));
  const crc = readU32(c);
  if (crc !== crc32(bytes.subarray(0, 3 + len))) return { ok: false, type, reason: "crc" };
  return { ok: true, type, payload: bytes.slice(3, 3 + len) };
}

/**
 * Turns serial chunks into lines. Lines longer than MAX_LINE_CHARS are dropped up to the next newline,
 * so a stuck or noisy port cannot grow memory.
 */
export function createLineSplitter(onLine: (line: string) => void): (chunk: Uint8Array) => void {
  let buf = "";
  let dropping = false;
  return (chunk) => {
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (b === 0x0a) {
        if (!dropping) onLine(buf);
        buf = "";
        dropping = false;
      } else if (!dropping) {
        if (buf.length >= MAX_LINE_CHARS + 1) {
          dropping = true;
          buf = "";
        } else {
          buf += String.fromCharCode(b);
        }
      }
    }
  };
}

// ─── Messages ──────────────────────────────────────────────────────────────

export interface DeviceInfo {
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
  clockFound: boolean;
  clockValid: boolean;
  screenStarted: boolean;
  busId: number;
  keyVersion: number;
  timeMs: number;
  firmwareVersion: string;
  busNumber: string;
}

export interface Provisioned {
  provisionId: Uint8Array;
  busId: number;
  keyVersion: number;
  proof: Uint8Array;
  timeMs: number;
  flags: number;
  deviceNonce: Uint8Array;
}

export interface StatusReply {
  hostNonce: Uint8Array;
  flags: number;
  busId: number;
  keyVersion: number;
  timeMs: number;
  temperatureC: number | null;
  code: string;
}

export interface DeviceErrorReply {
  requestType: number;
  code: number;
  name: DeviceErrorName | "UNKNOWN";
  message: string;
}

const macText = (b: Uint8Array) => Array.from(b, (x) => (x < 16 ? "0" : "") + x.toString(16).toUpperCase()).join(":");

function macBytes(mac: string): Uint8Array {
  const parts = mac.split(":");
  if (parts.length !== 6 || parts.some((p) => !/^[0-9A-Fa-f]{2}$/.test(p))) throw new RangeError("bad MAC");
  return Uint8Array.from(parts.map((p) => parseInt(p, 16)));
}

function shortText(text: string, max: number): Uint8Array {
  const b = asciiBytes(text);
  if (!b || b.length > max || !LABEL_RE.test(text)) throw new RangeError("bad text field");
  return concatBytes(u8(b.length), b);
}

function readShortText(c: ReturnType<typeof cursor>, min: number, max: number): string | null {
  const n = readU8(c);
  if (!c.ok || n < min || n > max) return null;
  const text = bytesToAscii(take(c, n));
  return c.ok && LABEL_RE.test(text) ? text : null;
}

function fixed(bytes: Uint8Array, size: number): Uint8Array {
  if (bytes.length !== size) throw new RangeError(`expected ${size} bytes`);
  return bytes;
}

const flagInfo = (flags: number) => ({
  setUp: (flags & FLAG.SET_UP) !== 0,
  clockFound: (flags & FLAG.CLOCK_FOUND) !== 0,
  clockValid: (flags & FLAG.CLOCK_VALID) !== 0,
  screenStarted: (flags & FLAG.SCREEN) !== 0,
});

export const encodeHello = (hostNonce: Uint8Array) => encodeFrame(MSG.HELLO, fixed(hostNonce, NONCE_BYTES));
export const encodeStatus = (hostNonce: Uint8Array) => encodeFrame(MSG.STATUS, fixed(hostNonce, NONCE_BYTES));

export function encodeProvision(elapsedMs: number, envelope: Uint8Array): string {
  const elapsed = Math.max(0, Math.min(0xffff, Math.round(elapsedMs)));
  return encodeFrame(MSG.PROVISION, concatBytes(u16(elapsed), u16(envelope.length), envelope));
}

export function decodeInfo(payload: Uint8Array): DeviceInfo | null {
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
  const timeMs = readU64(c);
  const firmwareVersion = readShortText(c, 1, 31);
  const busNumber = readShortText(c, 0, 15);
  if (!fullyRead(c) || firmwareVersion === null || busNumber === null) return null;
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
    timeMs,
    firmwareVersion,
    busNumber,
  };
}

export function decodeProvisioned(payload: Uint8Array): Provisioned | null {
  const c = cursor(payload);
  const out: Provisioned = {
    provisionId: take(c, 16),
    busId: readU32(c),
    keyVersion: readU32(c),
    proof: take(c, 16),
    timeMs: readU64(c),
    flags: readU8(c),
    deviceNonce: take(c, NONCE_BYTES),
  };
  return fullyRead(c) ? out : null;
}

export function decodeStatusReply(payload: Uint8Array): StatusReply | null {
  const c = cursor(payload);
  const hostNonce = take(c, NONCE_BYTES);
  const flags = readU8(c);
  const busId = readU32(c);
  const keyVersion = readU32(c);
  const timeMs = readU64(c);
  const t = readI16(c);
  const n = readU8(c);
  if (!c.ok || n > 96) return null;
  const code = bytesToAscii(take(c, n));
  if (!fullyRead(c) || !/^[\x20-\x7e]*$/.test(code)) return null;
  return { hostNonce, flags, busId, keyVersion, timeMs, temperatureC: t === -0x8000 ? null : t / 100, code };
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

// Board-side encoders: used by the simulated board in tests and to produce firmware test vectors.

export function encodeInfo(i: Omit<DeviceInfo, "chipName" | "setUp" | "clockFound" | "clockValid" | "screenStarted">): string {
  return encodeFrame(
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
      u64(i.timeMs),
      shortText(i.firmwareVersion, 31),
      shortText(i.busNumber, 15)
    )
  );
}

export function encodeProvisioned(p: Provisioned): string {
  return encodeFrame(
    MSG.PROVISIONED,
    concatBytes(fixed(p.provisionId, 16), u32(p.busId), u32(p.keyVersion), fixed(p.proof, 16), u64(p.timeMs), u8(p.flags), fixed(p.deviceNonce, NONCE_BYTES))
  );
}

export function encodeStatusReply(s: StatusReply): string {
  const code = asciiBytes(s.code);
  if (!code || code.length > 96) throw new RangeError("bad code");
  const t = s.temperatureC === null ? 0x8000 : Math.round(s.temperatureC * 100) & 0xffff;
  return encodeFrame(
    MSG.STATUS_REPLY,
    concatBytes(fixed(s.hostNonce, NONCE_BYTES), u8(s.flags), u32(s.busId), u32(s.keyVersion), u64(s.timeMs), u16(t), u8(code.length), code)
  );
}

export function encodeDeviceError(requestType: number, code: number, message: string): string {
  const m = asciiBytes(message.slice(0, 80)) ?? new Uint8Array(0);
  return encodeFrame(MSG.ERROR, concatBytes(u8(requestType), u8(code), u8(m.length), m));
}

// ─── Envelope plaintext (sealed by the server, opened only by the board) ───

export interface EnvelopeContent {
  provisionId: Uint8Array;
  deviceNonce: Uint8Array;
  busId: number;
  keyVersion: number;
  busKey: Uint8Array;
  serverTimeMs: number;
  stepSeconds: number;
  busNumber: string;
}

export const ENVELOPE_FORMAT = 1;
export const HPKE_INFO = "campusfleet/bus-display/provision/v1";

export function encodeEnvelopeContent(e: EnvelopeContent): Uint8Array {
  if (!e.busNumber) throw new RangeError("bus number required");
  if (!(e.keyVersion >= 1)) throw new RangeError("key version must be ≥ 1");
  return concatBytes(
    u8(ENVELOPE_FORMAT),
    fixed(e.provisionId, 16),
    fixed(e.deviceNonce, NONCE_BYTES),
    u32(e.busId),
    u32(e.keyVersion),
    fixed(e.busKey, 16),
    u64(e.serverTimeMs),
    u8(e.stepSeconds),
    shortText(e.busNumber, 15)
  );
}

export function decodeEnvelopeContent(bytes: Uint8Array): EnvelopeContent | null {
  const c = cursor(bytes);
  if (readU8(c) !== ENVELOPE_FORMAT) return null;
  const out = {
    provisionId: take(c, 16),
    deviceNonce: take(c, NONCE_BYTES),
    busId: readU32(c),
    keyVersion: readU32(c),
    busKey: take(c, 16),
    serverTimeMs: readU64(c),
    stepSeconds: readU8(c),
  };
  const busNumber = readShortText(c, 1, 15);
  if (!fullyRead(c) || busNumber === null || out.keyVersion < 1) return null;
  return { ...out, busNumber };
}

// ─── QR code text ──────────────────────────────────────────────────────────

export interface DisplayCode {
  busId: string;
  block: number;
  token: string;
}

/** `cf://b/<busId>?t=<block>&k=<16 hex>` → parts, or null. Strict: the only shape the display shows. */
export function parseDisplayCode(text: string): DisplayCode | null {
  const m = /^cf:\/\/b\/([0-9]{1,12})\?t=([0-9]{1,15})&k=([0-9A-Fa-f]{16})$/.exec(text.trim());
  if (!m) return null;
  const block = Number(m[2]);
  if (!Number.isSafeInteger(block) || block <= 0) return null;
  return { busId: m[1], block, token: m[3].toUpperCase() };
}

export const displayCodeText = (busId: number | string, block: number, token: string) => `cf://b/${busId}?t=${block}&k=${token}`;

/** UUID string ↔ 16 bytes (provision ids travel as bytes inside the envelope). */
export function uuidToBytes(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new RangeError("bad uuid");
  return Uint8Array.from(hex.match(/../g)!.map((h) => parseInt(h, 16)));
}

export function bytesToUuid(b: Uint8Array): string {
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
