import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
/**
 * Static door posters and seat QR stickers are retired (docs/BOARDING_LAYERS.md). No source file outside tests
 * may build a BUS_QR / SEAT_QR payload or show "Door poster", "Print bus QR" or "Seat QR".
 * Comments are ignored (they may say what was retired); the RETIRED_CODE message "Door posters and seat stickers
 * are retired…" is allowed.
 */
const SRC = path.join(process.cwd(), "src");
const PATTERNS: [string, RegExp][] = [
  ["BUS_QR payload", /\bBUS_QR\b/],
  ["SEAT_QR payload", /\bSEAT_QR\b/],
  ["Door poster", /Door poster(?!s and seat stickers are retired)/],
  ["Print bus QR", /Print bus QR/i],
  ["Seat QR", /Seat QR/],
];
/** Files not scanned: tests and docs. */
const SKIP_DIRS = [path.join(SRC, "test")];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) return SKIP_DIRS.includes(p) ? [] : files(p);
    return /\.(tsx?|mjs|js)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("static bus / seat QR codes are retired", () => {
  it("no BUS_QR / SEAT_QR payloads or poster / seat sticker wording in src", () => {
    const hits: string[] = [];
    for (const f of files(SRC)) {
      const text = readFileSync(f, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
      for (const [label, re] of PATTERNS) if (re.test(text)) hits.push(`${path.relative(process.cwd(), f)}: ${label}`);
    }
    expect(hits).toEqual([]);
  });
});
