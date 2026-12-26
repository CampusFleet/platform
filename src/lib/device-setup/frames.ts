/**
 * Line framing shared by the CampusFleet device setup protocols. One frame per line:
 *   "<prefix>" + base64url(type u8 | length u16 BE | payload | crc32 u32 BE) + "\n"
 * Each device kind has its own prefix (RFID reader "CFR1:"), so a board running another CampusFleet firmware never
 * mistakes a frame for its own. Lines without the prefix are boot or log text. Pure TypeScript.
 */
import { concatBytes, crc32, cursor, fromBase64Url, readU32, toBase64Url, u16, u32, u8 } from "./bytes";

export interface FrameCodec {
  prefix: string;
  maxPayload: number;
  maxLineChars: number;
}

export type FrameResult =
  | { ok: true; type: number; payload: Uint8Array }
  | { ok: false; type: number | null; reason: "base64" | "length" | "crc" | "too_long" };

/** One frame as a full line ("<prefix><base64url>\n"). */
export function encodeFrame(codec: FrameCodec, type: number, payload: Uint8Array): string {
  if (payload.length > codec.maxPayload) throw new RangeError("payload too long");
  const head = concatBytes(u8(type), u16(payload.length), payload);
  return codec.prefix + toBase64Url(concatBytes(head, u32(crc32(head)))) + "\n";
}

/** Parse one line (without "\n"). null when the line is not a frame of this codec (boot or log text). */
export function decodeFrameLine(codec: FrameCodec, rawLine: string): FrameResult | null {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (!line.startsWith(codec.prefix)) return null;
  if (line.length > codec.maxLineChars) return { ok: false, type: null, reason: "too_long" };
  const bytes = fromBase64Url(line.slice(codec.prefix.length));
  if (!bytes) return { ok: false, type: null, reason: "base64" };
  if (bytes.length < 7) return { ok: false, type: bytes.length ? bytes[0] : null, reason: "length" };
  const type = bytes[0];
  const len = (bytes[1] << 8) | bytes[2];
  if (len > codec.maxPayload || bytes.length !== 3 + len + 4) return { ok: false, type, reason: "length" };
  const c = cursor(bytes.subarray(3 + len));
  if (readU32(c) !== crc32(bytes.subarray(0, 3 + len))) return { ok: false, type, reason: "crc" };
  return { ok: true, type, payload: bytes.slice(3, 3 + len) };
}

/**
 * Turns serial chunks into lines. Lines longer than `maxLineChars` are dropped up to the next newline,
 * so a noisy port cannot grow memory.
 */
export function createLineSplitter(maxLineChars: number, onLine: (line: string) => void): (chunk: Uint8Array) => void {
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
        if (buf.length >= maxLineChars + 1) {
          dropping = true;
          buf = "";
        } else {
          buf += String.fromCharCode(b);
        }
      }
    }
  };
}
