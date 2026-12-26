import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AllDisplaysSwitch, BusDisplayList, BusDisplaysView, withDoorState } from "@/components/engineer/bus-displays/BusDisplaysView";
import type { BusDisplayInfo, BusDisplayRow, BusDisplaysResponse } from "@/lib/bus-display/shared/api-types";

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
  lastScanAt: ago(5 * 60_000),
  clockOffsetMs: 400,
  ...over,
});

const rows: BusDisplayRow[] = [
  { busId: 12, busNumber: 12, registrationNo: null, display: null, installed: false, on: true },
  { busId: 44, busNumber: 44, registrationNo: "KA-01-AB-1234", display: info({}), installed: true, on: true },
  { busId: 7, busNumber: 7, registrationNo: "KA-01-AB-0007", display: info({ lastCheckedAt: ago(40 * DAY), clockOffsetMs: -1260 }), installed: true, on: false },
  { busId: 9, busNumber: 9, registrationNo: "KA-01-AB-0009", display: info({ status: "PENDING", setUpAt: null, lastCheckedAt: null }), installed: false, on: true },
];
const noop = () => {};

describe("door display list (render)", () => {
  const html = render(<BusDisplayList buses={rows} now={NOW} busyBus={null} onSwitch={noop} />);

  it("shows each bus with its registration (or Not set) and the status word", () => {
    expect(count(html, ">Bus 44<")).toBe(1);
    expect(html).toContain("KA-01-AB-1234");
    expect(html).toContain("Registration not set");
    for (const label of ["No display", "Installed", "Clock check due", "Being set up"]) expect(count(html, `>${label}</span>`)).toBe(1);
  });

  it("installed buses show live state and status lines; others say the developer sets it up", () => {
    expect(count(html, ">Checking students</span>")).toBe(1); // Bus 44
    expect(count(html, ">Switched off</span>")).toBe(1); // Bus 7
    expect(html).toContain("5 min ago");
    expect(html).toContain("3 days ago · 0.4 s off");
    expect(html).toContain("40 days ago · 1.3 s off");
    expect(count(html, "No door display installed. The developer sets it up.")).toBe(2); // Bus 12 and Bus 9
    expect(html).toContain("Ask the developer to check this display");
  });

  it("one switch per bus; disabled without an installed display; on only when live", () => {
    expect(count(html, 'role="switch"')).toBe(4);
    expect(count(html, 'aria-checked="true"')).toBe(1);
    expect(count(html, 'disabled=""')).toBe(2);
    expect(count(html, "Door display on<")).toBe(4);
  });

  it("has no setup, check or remove actions and keeps the 12 px floor", () => {
    for (const word of ["Set up display", "Set up again", "Check display", "Remove", "Wiring guide"]) expect(html).not.toContain(word);
    expect(html).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
  });
});

describe("door display all-buses switch", () => {
  it("counts live buses among installed ones; on only for every bus", () => {
    const html = render(<AllDisplaysSwitch buses={rows} door={{ on: true, allBuses: false }} busy={false} onSwitch={noop} />);
    expect(html).toContain("Door display on all buses");
    expect(html).toContain("runs on 1 of 2 buses with a display");
    expect(html).toContain('aria-checked="false"');
  });
  it("disabled when nothing is installed and the setting is off", () => {
    const html = render(<AllDisplaysSwitch buses={[rows[0]]} door={{ on: false, allBuses: true }} busy={false} onSwitch={noop} />);
    expect(html).toContain("No bus has a door display yet.");
    expect(html).toContain('disabled=""');
  });
  it("withDoorState applies the saved setting to each row", () => {
    const data = { success: true, configured: true, buses: rows, firmware: null, video: null, checkAfterDays: 30 } as BusDisplaysResponse;
    const next = withDoorState(data, { on: true, busIds: [7] });
    expect(next.buses.map((b) => b.on)).toEqual([false, false, true, false]);
    expect(next.door).toEqual({ on: true, allBuses: false });
  });
});

describe("door display page (first render, before the list loads)", () => {
  const html = render(<BusDisplaysView />);
  it("has the title and the switch description, and claims nothing before the server answers", () => {
    expect(html).toContain(">Bus door displays</h1>");
    expect(html).toContain("Switch each bus&#x27;s door display on or off and see its status.");
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("No buses on your campus");
    expect(html).not.toContain("role=\"switch\"");
  });
});
