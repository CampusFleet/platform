import crypto from "crypto";
import { PASS_FEED_SECONDS, PASS_SHADES, type PassColourFeed } from "./pass-colour-shared";

/**
 * Bus pass colour sequence (server-only; never import from a "use client" file).
 * colour(second) = PASS_SHADES[HMAC(dailySecret, second) mod N], with dailySecret = HMAC(pass secret,
 * "CF-PASS-COLOUR:" + IST date). Nobody without the server secret can tell the next colours, and
 * tomorrow's differ.
 */

function passSecret(): string {
  const s = process.env.STUDENT_PASS_SECRET || process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("STUDENT_PASS_SECRET (or JWT_SECRET) must be set to at least 32 characters.");
  return s;
}

/** IST calendar date of a unix second. */
const istDate = (second: number) => new Date(second * 1000 + 5.5 * 3600_000).toISOString().slice(0, 10);

export function dailySecret(baseSecret: string, date: string): Buffer {
  return crypto.createHmac("sha256", baseSecret).update(`CF-PASS-COLOUR:${date}`).digest();
}

/**
 * Shade index for one unix second (pure given the base secret). Even seconds use the first half of the
 * shades and odd seconds the second half, so two seconds in a row never show the same shade.
 */
export function colourIndexFor(baseSecret: string, second: number): number {
  const half = Math.floor(PASS_SHADES.length / 2);
  const h = crypto.createHmac("sha256", dailySecret(baseSecret, istDate(second))).update(String(second)).digest().readUInt32BE(0) % half;
  return (second % 2 === 0 ? 0 : half) + h;
}

export function coloursFrom(baseSecret: string, fromSecond: number, count: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < count; i++) out.push(PASS_SHADES[colourIndexFor(baseSecret, fromSecond + i)]);
  return out;
}

/** The next PASS_FEED_SECONDS colours, starting at the current second. */
export function passColourFeed(nowMs = Date.now(), baseSecret = passSecret()): PassColourFeed {
  const from = Math.floor(nowMs / 1000);
  return { serverNow: nowMs, from, colours: coloursFrom(baseSecret, from, PASS_FEED_SECONDS) };
}
