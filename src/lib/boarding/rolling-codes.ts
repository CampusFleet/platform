import crypto from "crypto";
import { redis } from "@/lib/redis";
import { matchDisplayCode, recordDisplayScan } from "@/lib/bus-display/verify";

/**
 * Rolling check-in codes (server-only; spec docs/BOARDING_LAYERS.md "Rolling codes").
 *
 * | kind   | payload                              | key                                   | message                          |
 * | door   | cf://b/<busId>?t=<block>&k=<token>    | the bus's door display key (sealed)   | CFLEET:<busId>:<block>           |
 * | crew   | cf://b/<busId>?t=<block>&k=<token>&s=c | boarding key, salt CREW_SALT:<busId>  | CFLEET-CREW:<busId>:<block>      |
 * | campus | cf://c/<campusId>?t=<block>&k=<token> | boarding key, salt CAMPUS_SALT:<id>   | CFLEET-CAMPUS:<campusId>:<block> |
 *
 * Boarding key = BOARDING_QR_SECRET (32+ chars), else HMAC-SHA256(JWT_SECRET, "campusfleet-boarding-qr-v1").
 * Door codes are made only by an ESP32 door display installed in /developer/devices: each display has its own key
 * (src/lib/bus-display), and its window follows that display's measured clock. The old shared door key
 * (BUS_ROLLING_SECRET_KEY) is no longer accepted.
 * The kind is decided by which key verifies (the `s` parameter is ignored). 2 s step, ±3 steps.
 * Single use per student: Redis `replay:qr:<kind>:<id>:<block>:<studentId>` (NX, 120 s; fail closed in production).
 */

export type RollingCodeKind = "door" | "crew" | "campus";

export const CODE_STEP_SECONDS = 2;
export const CODE_TOLERANCE_STEPS = 3;
export const REPLAY_TTL_SEC = 120;

export interface MintedCode {
  qrPayloadString: string;
  token: string;
  timeBlock: number;
  stepSeconds: number;
  remainingInStepSec: number;
}

export type VerifyCodeResult =
  | { ok: true; kind: RollingCodeKind; busId?: string; campusId?: string; timeBlock: number }
  | { ok: false; code: "EXPIRED" | "INVALID_CODE" | "REPLAY" | "RETIRED_CODE" };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_RE = /^[0-9A-F]{16}$/;

const hmacHex = (key: string, msg: string) => crypto.createHmac("sha256", key).update(msg).digest("hex");

/** Key for conductor and campus codes. Never the old ESP32 key (a BOARDING_QR_SECRET equal to it is ignored). */
export function boardingQrKey(): string {
  const own = process.env.BOARDING_QR_SECRET;
  const door = process.env.BUS_ROLLING_SECRET_KEY;
  if (own && own.length >= 32 && own !== door && own.slice(0, 32) !== door?.slice(0, 32)) return own;
  const jwt = process.env.JWT_SECRET;
  if (!jwt) throw new Error("BOARDING_QR_SECRET (32+ characters) or JWT_SECRET must be set to issue check-in QR codes.");
  return hmacHex(jwt, "campusfleet-boarding-qr-v1");
}


function boardingKeyOrNull(): string | null {
  try {
    return boardingQrKey();
  } catch {
    return null;
  }
}

/** Token of a conductor or campus code for one id and time block (16 upper-case hex). Door codes: src/lib/bus-display. */
export function codeToken(kind: Exclude<RollingCodeKind, "door">, id: string, timeBlock: number, key: string): string {
  const salt = kind === "crew" ? `CREW_SALT:${id}` : `CAMPUS_SALT:${id}`;
  const message = kind === "crew" ? `CFLEET-CREW:${id}:${timeBlock}` : `CFLEET-CAMPUS:${id}:${timeBlock}`;
  const idKey = hmacHex(key, salt).slice(0, 32);
  return hmacHex(idKey, message).slice(0, 16).toUpperCase();
}

function payloadFor(kind: RollingCodeKind, id: string, block: number, token: string): string {
  if (kind === "campus") return `cf://c/${id}?t=${block}&k=${token}`;
  return `cf://b/${id}?t=${block}&k=${token}${kind === "crew" ? "&s=c" : ""}`;
}

/** Mints the current conductor or campus code. Throws when the key is not configured. Door codes come from the display. */
export function mintCode(kind: Exclude<RollingCodeKind, "door">, id: string | number, nowMs: number = Date.now()): MintedCode {
  if ((kind as RollingCodeKind) === "door") throw new Error("Door codes are made by the bus's door display, not the server.");
  const cleanId = String(id).trim();
  if (!ID_RE.test(cleanId)) throw new Error("Invalid id for a check-in code.");
  const key = boardingQrKey();
  const nowSec = Math.floor(nowMs / 1000);
  const timeBlock = Math.floor(nowSec / CODE_STEP_SECONDS);
  const token = codeToken(kind, cleanId, timeBlock, key);
  return {
    qrPayloadString: payloadFor(kind, cleanId, timeBlock, token),
    token,
    timeBlock,
    stepSeconds: CODE_STEP_SECONDS,
    remainingInStepSec: CODE_STEP_SECONDS - (nowSec % CODE_STEP_SECONDS),
  };
}

const sameToken = (a: string, b: string) => {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

type Parsed =
  | { shape: "bus" | "campus"; id: string; block: number; token: string }
  | { shape: "retired" }
  | { shape: "invalid" };

/** Classifies a scanned string (pure). Static door posters, seat stickers and bare bus numbers are "retired". */
export function parseScannedCode(raw: string): Parsed {
  const s = String(raw ?? "").trim();
  if (!s) return { shape: "invalid" };
  if (/^\d{1,6}$/.test(s) || /^bus[\s-]?\d{1,6}$/i.test(s)) return { shape: "retired" };
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s);
      return j && typeof j === "object" ? { shape: "retired" } : { shape: "invalid" };
    } catch {
      return { shape: "invalid" };
    }
  }
  const m = /^cf:\/\/([bc])\/([^/?#]+)\?(.*)$/i.exec(s);
  if (m) {
    const params = new URLSearchParams(m[3]);
    const id = decodeURIComponent(m[2]);
    const t = params.get("t") || "";
    const token = (params.get("k") || "").toUpperCase();
    if (!ID_RE.test(id) || !/^\d{1,12}$/.test(t) || !TOKEN_RE.test(token)) return { shape: "invalid" };
    return { shape: m[1].toLowerCase() === "c" ? "campus" : "bus", id, block: Number(t), token };
  }
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.searchParams.has("busId") || u.searchParams.has("seat") || u.searchParams.has("seatId")) return { shape: "retired" };
    } catch {
      /* not a URL */
    }
  }
  return { shape: "invalid" };
}

async function claimOnce(kind: RollingCodeKind, id: string, block: number, studentId: string): Promise<boolean> {
  const key = `replay:qr:${kind}:${id}:${block}:${studentId}`;
  if (!redis) return process.env.NODE_ENV !== "production";
  try {
    return (await redis.set(key, "1", { nx: true, ex: REPLAY_TTL_SEC })) === "OK";
  } catch (e) {
    console.error("[rolling-codes] replay check failed:", (e as Error).message);
    return false;
  }
}

/**
 * Verifies a scanned code for one student and consumes it (single use per student per code).
 * A Redis outage in production returns REPLAY (fail closed).
 */
export async function verifyCode(payload: string, studentId: string, nowMs: number = Date.now()): Promise<VerifyCodeResult> {
  const p = parseScannedCode(payload);
  if (p.shape === "retired") return { ok: false, code: "RETIRED_CODE" };
  if (p.shape === "invalid" || !studentId) return { ok: false, code: "INVALID_CODE" };

  // Conductor (bus path) or campus code: the boarding key, ±3 steps around the server clock.
  const kind: Exclude<RollingCodeKind, "door"> = p.shape === "campus" ? "campus" : "crew";
  const key = boardingKeyOrNull();
  if (key && sameToken(codeToken(kind, p.id, p.block, key), p.token)) {
    const current = Math.floor(Math.floor(nowMs / 1000) / CODE_STEP_SECONDS);
    if (Math.abs(current - p.block) > CODE_TOLERANCE_STEPS) return { ok: false, code: "EXPIRED" };
    if (!(await claimOnce(kind, p.id, p.block, studentId))) return { ok: false, code: "REPLAY" };
    return kind === "campus"
      ? { ok: true, kind, campusId: p.id, timeBlock: p.block }
      : { ok: true, kind, busId: p.id, timeBlock: p.block };
  }
  if (p.shape !== "bus") return { ok: false, code: "INVALID_CODE" };

  // ESP32 door display: the bus's active display key, ±2 steps (STUDENT_TOLERANCE_STEPS) around that display's measured clock.
  const door = await matchDisplayCode(p.id, p.block, p.token, nowMs);
  if (door.kind === "expired") return { ok: false, code: "EXPIRED" };
  if (door.kind !== "valid") return { ok: false, code: "INVALID_CODE" };
  if (!(await claimOnce("door", p.id, p.block, studentId))) return { ok: false, code: "REPLAY" };
  recordDisplayScan(door, nowMs);
  return { ok: true, kind: "door", busId: p.id, timeBlock: p.block };
}
