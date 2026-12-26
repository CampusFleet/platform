import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES } from "@/lib/guides";
import { HELP_HREF } from "@/lib/guides/help-href";
import { resolveText, stepsFor, visible, type GuideContext } from "@/lib/guides/types";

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

// Every on/off combination of the switchable methods (dynamicQr = ESP32 door display), with Face ID on every
// bus and as a pilot on some buses (docs/BOARDING_LAYERS.md).
const lockCombos: GuideContext[] = Array.from({ length: 16 }, (_, n) => n).flatMap((n) =>
  [[], [4, 9]].map((faceIdBusIds) => ({
    locks: { gps: !!(n & 1), gpsRadiusM: 100, faceId: !!(n & 2), faceIdBusIds, rfid: !!(n & 4), rfidBusIds: [], dynamicQr: !!(n & 8), dynamicQrBusIds: [] },
  }))
);

describe.each(Object.values(GUIDES))("guide $role", (guide) => {
  it("has its help page and correct helpHref", () => {
    expect(guide.helpHref).toBe(HELP_HREF[guide.role]);
    expect(routeExists(guide.helpHref)).toBe(true);
  });
  it("links only to real screens and existing practice scenarios", () => {
    for (const t of guide.tasks) {
      if (t.tryHref) expect(routeExists(t.tryHref), `${t.id} → ${t.tryHref}`).toBe(true);
    }
    for (const c of guide.welcome) if (c.href) expect(routeExists(c.href), c.href).toBe(true);
  });
  it("keeps steps short and non-empty under every boarding setting", () => {
    for (const ctx of lockCombos) {
      for (const t of visible(guide.tasks, ctx)) {
        const steps = stepsFor(t, ctx);
        expect(steps.length, t.id).toBeGreaterThan(0);
        for (const step of steps) expect(step.length, `${t.id}: ${step}`).toBeLessThanOrEqual(120);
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
import { readdirSync, readFileSync, statSync } from "node:fs";

/** Every data-tour value used anywhere in src (string literals only). */
function allAnchors(): Set<string> {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = path.join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(tsx|ts)$/.test(f)) Array.from(readFileSync(p, "utf8").matchAll(/(?:data-tour|tour)=["{`]+([a-z0-9-]+)["}`]/g)).forEach((m) => found.add(m[1]));
    }
  };
  walk(path.join(process.cwd(), "src"));
  return found;
}

describe("coach-mark tours", () => {
  const tourDir = path.join(process.cwd(), "src/lib/tours");
  const anchors = allAnchors();
  const files = readdirSync(tourDir).filter((f) => f.endsWith(".ts"));
  it.each(files)("%s: every step anchor exists on a real element", (f) => {
    const src = readFileSync(path.join(tourDir, f), "utf8");
    const used = Array.from(src.matchAll(/anchor:\s*"([a-z0-9-]+)"/g)).map((m) => m[1]);
    expect(used.length).toBeGreaterThan(0);
    for (const a of used) expect(anchors.has(a), `missing data-tour="${a}"`).toBe(true);
  });
  it("guide tasks with a tour point at a real page", () => {
    for (const g of Object.values(GUIDES)) for (const t of g.tasks) if (t.tourId) expect(t.tryHref, `${g.role}/${t.id} needs tryHref`).toBeTruthy();
  });
});
