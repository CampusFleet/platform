import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/redis", () => ({ redis: null, cacheGet: vi.fn(async () => null), cacheSet: vi.fn(async () => true), cacheDel: vi.fn(async () => true) }));

import { ContactedForm, TrustStudentDetail, TrustStudentList, type TrustFlagItem } from "@/components/trust/StudentTrustView";
import { TrustSettingsFields, parseTrustForm, toForm } from "@/components/trust/TrustSettingsCard";
import {
  CLIENT_DEFAULT_TRUST_SETTINGS,
  CLIENT_TRUST_KINDS,
  CLIENT_TRUST_LIMITS,
  KIND_LABELS,
  clock,
  detailsText,
  filterTrustRows,
  telHref,
} from "@/components/trust/trust-labels";
import { DEFAULT_TRUST_SETTINGS, TRUST_KINDS, TRUST_LIMITS } from "@/lib/trust/settings";
import type { TrustStudentRow } from "@/lib/trust/score";

/** Student trust screens (docs/STUDENT_TRUST.md "Screens"): static markup of the parts, plus the pure helpers. */

const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");
const noop = () => {};

const row = (over: Partial<TrustStudentRow>): TrustStudentRow => ({
  studentId: "s-1",
  fullName: "Asha Rao",
  studentIdCode: "CSE001",
  phone: "+91 98765 43210",
  photoUrl: null,
  busNumber: "37",
  score: 40,
  band: "contact",
  openCount: 2,
  lastIncidentAt: "2027-02-10T02:14:00Z",
  ...over,
});

describe("browser copies of the settings stay equal to src/lib/trust/settings.ts", () => {
  it("kinds, defaults and limits", () => {
    expect([...CLIENT_TRUST_KINDS]).toEqual([...TRUST_KINDS]);
    expect(CLIENT_DEFAULT_TRUST_SETTINGS).toEqual(DEFAULT_TRUST_SETTINGS);
    expect(CLIENT_TRUST_LIMITS).toEqual(TRUST_LIMITS);
    for (const k of TRUST_KINDS) expect(KIND_LABELS[k]).toMatch(/\w/);
  });
});

describe("labels", () => {
  it("details in plain words", () => {
    // 02:12Z / 02:14Z = 7:42 / 7:44 IST
    expect(detailsText({ firstTapAt: "2027-02-10T02:12:00Z", tapAt: "2027-02-10T02:14:00Z" })).toBe("First tap 7:42 · Again 7:44");
    expect(detailsText({ distanceM: 2100 })).toBe("Scanned 2.1 km from the bus");
    expect(detailsText({ distanceM: 350 })).toBe("Scanned 350 m from the bus");
    expect(detailsText({})).toBe("");
    expect(clock("bad")).toBe("");
  });
  it("tel links and filters", () => {
    expect(telHref("+91 98765 43210")).toBe("tel:+919876543210");
    expect(telHref("n/a")).toBeNull();
    const rows = [row({ studentId: "a" }), row({ studentId: "b", band: "good", fullName: "Bala", studentIdCode: "ME2", phone: null })];
    expect(filterTrustRows(rows, "good", "").map((r) => r.studentId)).toEqual(["b"]);
    expect(filterTrustRows(rows, "all", "me2").map((r) => r.studentId)).toEqual(["b"]);
    expect(filterTrustRows(rows, "all", "98765").map((r) => r.studentId)).toEqual(["a"]);
  });
});

describe("StudentTrustView parts", () => {
  it("list rows show the band in words, the score, and a Call link", () => {
    const html = render(<TrustStudentList rows={[row({}), row({ studentId: "s-2", fullName: "Bala", band: "watch", score: 70, phone: null, openCount: 0 })]} onOpen={noop} />);
    expect(html).toContain("Asha Rao");
    expect(html).toContain(">Contact<");
    expect(html).toContain(">Watch<");
    expect(html).toContain('href="tel:+919876543210"');
    expect(html).toContain("Call");
    expect(html).toContain("No phone number");
    expect(html).toContain("40");
    expect(html).toContain("out of 100");
    expect(html).toContain("Bus 37");
    expect(html).toContain("2 not reviewed");
    expect(html.indexOf("Asha Rao")).toBeLessThan(html.indexOf("Bala"));
  });

  it("empty list says why", () => {
    expect(render(<TrustStudentList rows={[]} onOpen={noop} />)).toContain("No students to show");
  });

  it("missing name and ID are not invented", () => {
    const html = render(<TrustStudentList rows={[row({ fullName: null, studentIdCode: null })]} onOpen={noop} />);
    expect(html).toContain("Name not set");
    expect(html).toContain("Student ID not set");
  });

  const flags: TrustFlagItem[] = [
    { id: "f1", kind: "RFID_REPEAT_TAP", points: 5, createdAt: "2027-02-10T02:14:00Z", busNumber: "37", details: { firstTapAt: "2027-02-10T02:12:00Z", tapAt: "2027-02-10T02:14:00Z" }, reviewStatus: "OPEN", reviewedBy: null, reviewedAt: null, note: null },
    { id: "f2", kind: "DOOR_CODE_FAR", points: 15, createdAt: "2027-02-09T03:00:00Z", busNumber: "37", details: { distanceM: 2100 }, reviewStatus: "EXCUSED", reviewedBy: "Manager One", reviewedAt: "2027-02-09T05:00:00Z", note: "Phone GPS was off" },
  ];

  it("detail shows the incident history in plain words with points, time, bus and the Contacted action", () => {
    const html = render(<TrustStudentDetail student={row({})} flags={flags} />);
    expect(html).toContain("Card tapped again on the same trip");
    expect(html).toContain("Door screen code scanned away from the bus");
    expect(html).toContain("First tap 7:42 · Again 7:44");
    expect(html).toContain("Scanned 2.1 km from the bus");
    expect(html).toContain("−5 points");
    expect(html).toContain("10 Feb, 7:44");
    expect(html).toContain("Bus 37");
    expect(html).toContain("Excused, points given back by Manager One");
    expect(html).toContain("Note: Phone GPS was off");
    expect(html).toContain(">Contacted<");
    expect(html).not.toContain("RFID_REPEAT_TAP");
  });

  it("read-only detail has no review buttons; the open form shows Excused / Confirmed and a note", () => {
    expect(render(<TrustStudentDetail student={row({})} flags={flags} readOnly />)).not.toContain(">Contacted<");
    const html = render(
      <TrustStudentDetail
        student={row({})}
        flags={flags}
        reviewing="f1"
        renderForm={() => <ContactedForm status="EXCUSED" note="" saving={false} error={null} onStatus={noop} onNote={noop} onSave={noop} onCancel={noop} />}
      />
    );
    expect(html).toContain("Excused (give points back)");
    expect(html).toContain("Confirmed");
    expect(html).toContain("<textarea");
    expect(html).toContain('maxLength="500"');
  });
});

describe("TrustSettingsCard parts", () => {
  it("renders every field; read-only disables them", () => {
    const html = render(<TrustSettingsFields form={toForm(DEFAULT_TRUST_SETTINGS)} readOnly={false} onChange={noop} />);
    expect(html).toContain("Window (days)");
    expect(html).toContain("Watch below");
    expect(html).toContain("Contact below");
    for (const k of TRUST_KINDS) expect(html).toContain(KIND_LABELS[k]);
    expect(html).not.toContain('disabled=""');
    const ro = render(<TrustSettingsFields form={toForm(DEFAULT_TRUST_SETTINGS)} readOnly onChange={noop} />);
    expect((ro.match(/disabled=""/g) || []).length).toBe(3 + TRUST_KINDS.length);
  });

  it("shows the field error", () => {
    const html = render(<TrustSettingsFields form={toForm(DEFAULT_TRUST_SETTINGS)} readOnly={false} errorField="contactBelow" error="Contact must be below Watch." onChange={noop} />);
    expect(html).toContain("Contact must be below Watch.");
  });

  it("parses with the API limits", () => {
    const f = toForm(DEFAULT_TRUST_SETTINGS);
    expect(parseTrustForm(f)).toEqual({ ok: true, settings: DEFAULT_TRUST_SETTINGS });
    expect(parseTrustForm({ ...f, windowDays: "6" })).toMatchObject({ ok: false, field: "windowDays" });
    expect(parseTrustForm({ ...f, windowDays: "366" })).toMatchObject({ ok: false, field: "windowDays" });
    expect(parseTrustForm({ ...f, contactBelow: "80" })).toMatchObject({ ok: false, field: "contactBelow" });
    expect(parseTrustForm({ ...f, watchBelow: "101" })).toMatchObject({ ok: false, field: "watchBelow" });
    expect(parseTrustForm({ ...f, points: { ...f.points, FAKE_GPS: "101" } })).toMatchObject({ ok: false, field: "FAKE_GPS" });
    expect(parseTrustForm({ ...f, points: { ...f.points, FAKE_GPS: "" } })).toMatchObject({ ok: false, field: "FAKE_GPS" });
  });
});
