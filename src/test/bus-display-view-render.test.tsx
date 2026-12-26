import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BusDisplayList, BusDisplaysView } from "@/components/engineer/bus-displays/BusDisplaysView";
import type { BusDisplayInfo, BusDisplayRow } from "@/lib/bus-display/shared/api-types";

const DAY = 86_400_000;
const NOW = Date.parse("2027-01-20T06:30:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const count = (html: string, needle: string) => html.split(needle).length - 1;

const info = (over: Partial<BusDisplayInfo>): BusDisplayInfo => ({
  id: "6f1c2d1e-1b7a-4c55-9f43-2a1a6c1d2e3f",
  status: "ACTIVE",
  keyVersion: 2,
  deviceId: "24:6F:28:AA:BB:CC",
  firmwareVersion: "1.0.0",
  setUpAt: "2027-01-03T05:00:00Z",
  setUpBy: "Ravi Kumar",
  lastCheckedAt: ago(3 * DAY),
  lastScanAt: null,
  clockOffsetMs: 400,
  ...over,
});

const rows: BusDisplayRow[] = [
  { busId: 12, busNumber: 12, registrationNo: null, display: null },
  { busId: 44, busNumber: 44, registrationNo: "KA-01-AB-1234", display: info({}) },
  { busId: 7, busNumber: 7, registrationNo: "KA-01-AB-0007", display: info({ id: "11111111-1b7a-4c55-9f43-2a1a6c1d2e3f", lastCheckedAt: ago(40 * DAY), clockOffsetMs: -1260 }) },
  { busId: 9, busNumber: 9, registrationNo: "KA-01-AB-0009", display: info({ id: "22222222-1b7a-4c55-9f43-2a1a6c1d2e3f", status: "PENDING", setUpAt: null, lastCheckedAt: null, keyVersion: 3 }) },
];

const noop = () => {};

describe("door display list (render)", () => {
  // Phones get cards and sm+ a table, so every row is in the markup twice.
  const html = render(<BusDisplayList buses={rows} now={NOW} removingId={null} onSetUp={noop} onCheck={noop} onRemove={noop} />);

  it("shows each bus with its registration (or Not set) and the status word", () => {
    expect(count(html, ">Bus 44<")).toBe(2);
    expect(count(html, "KA-01-AB-1234")).toBe(2);
    expect(count(html, "Registration not set")).toBe(2);
    for (const label of ["Not set up", "Ready", "Check the clock", "Finishing setup"]) expect(count(html, `>${label}</span>`)).toBe(2);
  });

  it("meta lines: set up date, name and key; last check and clock", () => {
    expect(count(html, "Set up 3 Jan 2027 by Ravi Kumar · key v2")).toBe(4); // Bus 44 and Bus 7
    expect(count(html, "Last checked 3 days ago · clock 0.4 s off")).toBe(2);
    expect(count(html, "Last checked 40 days ago · clock 1.3 s off")).toBe(2);
    expect(count(html, "Setup started by Ravi Kumar · key v3")).toBe(2);
  });

  it("actions follow the state: set up when there is no working display; check, set up again and remove when there is", () => {
    expect(count(html, 'aria-label="Set up display, Bus 12"')).toBe(2);
    expect(count(html, 'aria-label="Set up display, Bus 9"')).toBe(2);
    for (const bus of ["Bus 12", "Bus 9"]) {
      expect(count(html, `aria-label="Check display, ${bus}"`)).toBe(0);
      expect(count(html, `aria-label="Remove, ${bus}"`)).toBe(0);
    }
    for (const bus of ["Bus 44", "Bus 7"]) {
      expect(count(html, `aria-label="Check display, ${bus}"`)).toBe(2);
      expect(count(html, `aria-label="Set up again, ${bus}"`)).toBe(2);
      expect(count(html, `aria-label="Remove, ${bus}"`)).toBe(2);
    }
  });

  it("keeps the 12 px floor and uses the table only from sm", () => {
    expect(html).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
    expect(html).toContain('class="sm:hidden space-y-2"');
    expect(html).toMatch(/class="hidden sm:block[^"]*"><table/);
  });
});

describe("door display page (first render, before the list loads)", () => {
  const html = render(<BusDisplaysView />);
  it("has the title, the description, the wiring guide card and the Transit settings line", () => {
    expect(html).toContain(">Bus door displays</h1>");
    expect(html).toContain("Set up the ESP32 door screen for a bus: wiring, firmware and its key.");
    expect(html).toContain(">Wiring guide</h2>");
    expect(html).toContain("Open the wiring guide");
    expect(html).toMatch(/Choose which buses use the door display in <a [^>]*href="\/engineer\/transit"[^>]*>Transit settings<\/a>\./);
    expect(html).toContain('aria-busy="true"');
    // Nothing is claimed before the server answers.
    expect(html).not.toContain("The display firmware is not published yet.");
    expect(html).not.toContain("No buses on your campus");
  });
});
