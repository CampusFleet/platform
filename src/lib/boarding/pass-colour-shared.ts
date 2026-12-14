/**
 * Bus pass colour check, the part both server and browser use (pure, client-safe; tests in
 * src/test/pass-colour.test.ts). Every second the bus pass background takes one of PASS_SHADES; every student
 * and the conductor's Scan button show the same shade in the same second. The sequence is made on the server
 * from a secret that changes daily (./pass-colour.ts); the browser only gets the next few minutes of it.
 * It is a quick visual check; the signed QR remains the real check.
 */

/** Clear, distinct light shades. Dark text (PASS_TEXT) reads on all of them (contrast at least 4.5:1). */
export const PASS_SHADES = [
  "#7dd3fc", // sky
  "#6ee7b7", // emerald
  "#fcd34d", // amber
  "#fda4af", // rose
  "#c4b5fd", // violet
  "#bef264", // lime
  "#fdba74", // orange
  "#67e8f9", // cyan
  "#f9a8d4", // pink
  "#5eead4", // teal
  "#fde047", // yellow
  "#a5b4fc", // indigo
] as const;
export const PASS_TEXT = "#111827";
/** Seconds of colours sent at once (the page fetches more before they run out). */
export const PASS_FEED_SECONDS = 180;

export interface PassColourFeed {
  /** Server clock when the feed was made (ms since epoch). */
  serverNow: number;
  /** Unix second of colours[0]. */
  from: number;
  colours: string[];
}

/** WCAG contrast ratio of two "#rrggbb" colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * Phone clock minus server clock (ms), from a feed received at `receivedAt` (phone clock). Half the request
 * time is assumed to be the way back.
 */
export function clockOffsetMs(serverNow: number, sentAt: number, receivedAt: number): number {
  const mid = sentAt + (receivedAt - sentAt) / 2;
  return mid - serverNow;
}

/** The colour for phone time `phoneNowMs`, or null when the feed does not cover that second. */
export function colourAt(feed: PassColourFeed | null, phoneNowMs: number, offsetMs: number): string | null {
  if (!feed) return null;
  const second = Math.floor((phoneNowMs - offsetMs) / 1000);
  const i = second - feed.from;
  return i >= 0 && i < feed.colours.length ? feed.colours[i] : null;
}
