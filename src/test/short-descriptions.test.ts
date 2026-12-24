import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

/**
 * Guard for design.md 7b ("Popup tips"): the visible line under a heading is at most one short line
 * (about 8 words, ≤ 90 characters). Longer explanations go behind an ⓘ button: `info={{ text, href }}` on
 * PageHeader, CardHeader, SettingRow or PageHead, with "Learn more" → guideHref(role).
 *
 * Scans every .tsx under src/components and src/app for string-literal `description` / `subtitle` props:
 * `description="…"`, `description='…'`, `description={"…"}`, `description={`…`}` (each `${…}` in a
 * template counts as 4 characters). Props built from variables are not checked.
 * Form hints (Field `hint`), Alerts, EmptyState text and data subtitles ("Bus 4 · Seat 12") are not
 * description props and must stay visible.
 *
 * ALLOW_LIST holds the files that broke the rule when the guard was added. Shorten a file's text, then
 * delete its line here; the test also fails while a listed file no longer breaks the rule.
 */
const MAX = 90;

/** Student and teacher screens: components/portal, components/teacher, app/portal, app/teacher. */
const RIDER_ALLOW_LIST: string[] = [
  "src/components/portal/ShiftPreferencesSettings.tsx",
  "src/components/teacher/TeacherGatePassesView.tsx",
  "src/components/teacher/TeacherScheduleShiftView.tsx",
];

/** Every other screen (crew, managers, admins, shared). */
const OFFICE_ALLOW_LIST: string[] = [
  "src/components/common/DownloadAppView.tsx",
  "src/components/common/settings/DangerZoneSection.tsx",
  "src/components/developer/ErrorInboxView.tsx",
  "src/components/engineer/EngineerCamerasView.tsx",
  "src/components/super-admin/SuperAdminInterCampusTripsView.tsx",
  "src/components/super-admin/SuperAdminTermsView.tsx",
  "src/components/transport-admin/BusDataSourcesView.tsx",
  "src/components/transport-admin/StaffBillingView.tsx",
  "src/components/transport-admin/StaffTransportSettingsView.tsx",
  "src/components/transport-admin/billing/BillingFares.tsx",
  "src/components/transport-admin/routes/locations/CampusLocationsManager.tsx",
  "src/components/transport-manager/FaceIdMetricsView.tsx",
  "src/components/transport-manager/SecurityIncidentsCenterView.tsx",
  "src/components/transport-manager/TransportManagerMergesView.tsx",
  "src/components/transport-manager/fleet-plan/BusRoutesView.tsx",
];

const ALLOW_LIST = new Set<string>(RIDER_ALLOW_LIST.concat(OFFICE_ALLOW_LIST));

const ROOT = path.resolve(__dirname, "../..");
const PROP =
  /(?<![\w-])(description|subtitle)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*"((?:[^"\\]|\\.)*)"\s*\}|\{\s*'((?:[^'\\]|\\.)*)'\s*\}|\{\s*`((?:[^`\\]|\\.)*)`\s*\})/g;

/** Text as a reader sees it: template expressions count as 4 characters. */
const visibleText = (raw: string) => raw.replace(/\$\{[^}]*\}/g, "0000");

function tsxFiles(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) return tsxFiles(rel);
    return e.name.endsWith(".tsx") ? [rel] : [];
  });
}

type Hit = { file: string; line: number; prop: string; length: number };
function longDescriptions(): Hit[] {
  const hits: Hit[] = [];
  for (const file of [...tsxFiles("src/components"), ...tsxFiles("src/app")]) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const m of Array.from(src.matchAll(PROP))) {
      const raw = m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? "";
      const length = visibleText(raw).length;
      if (length > MAX) hits.push({ file, line: src.slice(0, m.index).split("\n").length, prop: m[1], length });
    }
  }
  return hits;
}

describe("short descriptions under headings (design.md 7b)", () => {
  const hits = longDescriptions();

  it(`no description/subtitle literal over ${MAX} characters outside the allow list`, () => {
    const bad = hits.filter((h) => !ALLOW_LIST.has(h.file)).map((h) => `${h.file}:${h.line} ${h.prop} (${h.length} chars)`);
    expect(bad, `Move the explanation into info={{ text, href: guideHref(role) }} and keep one short line:\n${bad.join("\n")}`).toEqual([]);
  });

  it("allow list has no stale entries (remove a file once it is fixed)", () => {
    const offending = new Set(hits.map((h) => h.file));
    const stale = Array.from(ALLOW_LIST).filter((f) => !offending.has(f));
    expect(stale, `Delete from ALLOW_LIST:\n${stale.join("\n")}`).toEqual([]);
  });

  it("the scanner catches every literal form", () => {
    const long = "x".repeat(MAX + 1);
    const forms = [`description="${long}"`, `subtitle='${long}'`, `description={"${long}"}`, `subtitle={\`${long}\`}`];
    for (const f of forms) expect(Array.from(f.matchAll(PROP)).length, f).toBe(1);
    expect(visibleText("Bus ${bus.number} · Seat ${seat}")).toBe("Bus 0000 · Seat 0000");
    expect(Array.from('aria-description="x"'.matchAll(PROP))).toHaveLength(0);
  });
});
