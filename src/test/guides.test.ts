import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES } from "@/lib/guides";
import { HELP_HREF } from "@/lib/guides/help-href";
import { resolveText, stepsFor, visible, type GuideContext } from "@/lib/guides/types";
import { PRACTICE } from "@/components/guide/practice/registry";

const APP = path.join(process.cwd(), "src/app");
/** /portal/qr?x=1 → src/app/portal/qr/page.tsx exists (dynamic [segments] allowed). */
function routeExists(href: string): boolean {
  const clean = href.split(/[?#]/)[0].replace(/\/$/, "") || "/";
  const parts = clean.split("/").filter(Boolean);
  const walk = (dir: string, i: number): boolean => {
    if (i === parts.length) return existsSync(path.join(dir, "page.tsx"));
    if (existsSync(path.join(dir, parts[i]))) return walk(path.join(dir, parts[i]), i + 1);
    const fs = require("node:fs") as typeof import("node:fs");
    return fs.readdirSync(dir).some((d) => /^\[.+\]$/.test(d) && walk(path.join(dir, d), i + 1));
  };
  return walk(APP, 0);
}

const lockCombos: GuideContext[] = Array.from({ length: 16 }, (_, n) => ({
  locks: { faceId: !!(n & 1), dynamicQr: !!(n & 2), staticQr: !!(n & 4), rfid: !!(n & 8) },
}));

describe.each(Object.values(GUIDES))("guide $role", (guide) => {
  it("has its help page and correct helpHref", () => {
    expect(guide.helpHref).toBe(HELP_HREF[guide.role]);
    expect(routeExists(guide.helpHref)).toBe(true);
  });
  it("links only to real screens and existing practice scenarios", () => {
    for (const t of guide.tasks) {
      if (t.tryHref) expect(routeExists(t.tryHref), `${t.id} → ${t.tryHref}`).toBe(true);
      if (t.practiceId) expect(PRACTICE[t.practiceId], `${t.id} → ${t.practiceId}`).toBeDefined();
    }
    for (const c of guide.welcome) if (c.href) expect(routeExists(c.href), c.href).toBe(true);
  });
  it("keeps steps short and non-empty under every boarding setting", () => {
    for (const ctx of lockCombos) {
      for (const t of visible(guide.tasks, ctx)) {
        const steps = stepsFor(t, ctx);
        expect(steps.length, t.id).toBeGreaterThan(0);
        for (const s of steps) expect(s.length, `${t.id}: ${s}`).toBeLessThanOrEqual(120);
      }
      for (const f of visible(guide.faqs, ctx)) expect(resolveText(f.a, ctx).length).toBeGreaterThan(0);
    }
  });
  it("never shows trip ids or codes to students and teachers", () => {
    if (guide.role !== "student" && guide.role !== "teacher") return;
    const text = JSON.stringify(guide) + lockCombos.flatMap((ctx) => guide.tasks.map((t) => stepsFor(t, ctx).join(" "))).join(" ");
    expect(text).not.toMatch(/trip[ _-]?(id|code)/i);
  });
});

describe("practice scenarios", () => {
  it.each(Object.values(PRACTICE).map((s) => [s.id, s] as const))("%s has steps under every setting and a real finish link", (_id, s) => {
    for (const ctx of lockCombos) expect(s.steps(ctx).length).toBeGreaterThan(0);
    if (s.realHref) expect(routeExists(s.realHref), s.realHref).toBe(true);
  });
});
