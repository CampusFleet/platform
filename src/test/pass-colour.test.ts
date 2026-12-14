import { describe, expect, it } from "vitest";
import { coloursFrom, passColourFeed } from "@/lib/boarding/pass-colour";
import { PASS_FEED_SECONDS, PASS_SHADES, PASS_TEXT, clockOffsetMs, colourAt, contrastRatio } from "@/lib/boarding/pass-colour-shared";

const secret = "x".repeat(40);
const noonIst = Date.UTC(2026, 11, 12, 6, 30) / 1000; // 12:00 IST

describe("pass colours", () => {
  it("are the same for everyone in the same second", () => {
    expect(coloursFrom(secret, noonIst, 30)).toEqual(coloursFrom(secret, noonIst, 30));
    expect(passColourFeed(noonIst * 1000, secret).colours.slice(0, 10)).toEqual(coloursFrom(secret, noonIst, 10));
  });
  it("change every second", () => {
    const c = coloursFrom(secret, noonIst, 600);
    for (let i = 1; i < c.length; i++) expect(c[i]).not.toBe(c[i - 1]);
  });
  it("differ between days and secrets", () => {
    const day = 24 * 3600;
    expect(coloursFrom(secret, noonIst + day, 20)).not.toEqual(coloursFrom(secret, noonIst, 20));
    expect(coloursFrom("y".repeat(40), noonIst, 20)).not.toEqual(coloursFrom(secret, noonIst, 20));
  });
  it("keep dark text readable on every shade", () => {
    for (const s of PASS_SHADES) expect(contrastRatio(s, PASS_TEXT)).toBeGreaterThanOrEqual(4.5);
  });
  it("feed covers 180 seconds", () => {
    expect(passColourFeed(noonIst * 1000, secret).colours).toHaveLength(PASS_FEED_SECONDS);
  });
});

describe("clock offset", () => {
  it("corrects a phone that is 5 s fast", () => {
    // Phone sent at 1000, received at 1200 (phone clock); server answered at its 1100 - 5000.
    expect(clockOffsetMs(1100 - 5000, 1000, 1200)).toBe(5000);
  });
  it("picks the colour of the server's second, and null outside the feed", () => {
    const feed = { serverNow: 0, from: 100, colours: ["#a", "#b", "#c"] };
    expect(colourAt(feed, 101_500 + 5000, 5000)).toBe("#b");
    expect(colourAt(feed, 103_000, 0)).toBeNull();
    expect(colourAt(null, 0, 0)).toBeNull();
  });
});
