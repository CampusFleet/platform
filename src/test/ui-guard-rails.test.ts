import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Design guard rails (PLAN R7, design.md): no blocking browser dialogs, no text under 12 px, no MongoDB.
 * Fails the test run when a screen brings them back.
 */
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(tsx?|jsx?)$/.test(name)) out.push(p);
  }
  return out;
}
const ROOT = join(process.cwd(), "src");
const SOURCES = files(ROOT).filter((f) => !f.includes(`${join("src", "test")}`));
const rel = (f: string) => relative(process.cwd(), f);

// The feedback provider's own fallback (outside the provider only) is the one allowed window.confirm.
const ALLOWED_DIALOG = new Set([join("src", "components", "ui", "Feedback.tsx")]);

describe("UI guard rails", () => {
  it("no alert(), confirm() or prompt() (use useToast / useConfirm)", () => {
    const bad: string[] = [];
    for (const f of SOURCES) {
      if (ALLOWED_DIALOG.has(rel(f))) continue;
      const lines = readFileSync(f, "utf8").split("\n");
      lines.forEach((line, i) => {
        if (/^\s*(\*|\/\/|\/\*)/.test(line)) return; // comments
        const code = line.replace(/\/\/.*$/, "");
        if (/(^|[^.\w])(window\.)?(alert|prompt)\s*\(/.test(code) || /window\.confirm\s*\(/.test(code)) bad.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });

  it("no text smaller than 12 px (text-[8px] … text-[11px])", () => {
    const bad = SOURCES.filter((f) => /text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/.test(readFileSync(f, "utf8"))).map(rel);
    expect(bad).toEqual([]);
  });

  it("no MongoDB (chat and live location moved to Postgres / Redis)", () => {
    const bad = SOURCES.filter((f) => /from ["']mongodb["']|getMongoDb\(/.test(readFileSync(f, "utf8"))).map(rel);
    expect(bad).toEqual([]);
  });
});
