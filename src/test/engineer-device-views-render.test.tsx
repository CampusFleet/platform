import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/devices/useReaderPort", () => ({
  useReaderPort: () => ({ support: "ok", link: null, connecting: false, lastCard: null, connect: async () => null, disconnect: async () => {}, clearCard: () => {} }),
}));

import { AllReadersSwitch, BusReaderList, RfidReadersView, withRfidState } from "@/components/engineer/rfid/RfidReadersView";
import type { ReaderBusRow, ReaderInfoRow, ReadersResponse } from "@/lib/rfid-reader/shared/api-types";

const NOW = Date.parse("2027-01-20T06:30:00Z");
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const count = (html: string, needle: string) => html.split(needle).length - 1;

const reader = (over: Partial<ReaderInfoRow> = {}): ReaderInfoRow => ({
  id: "d-1",
  deviceId: "24:6F:28:AA:BB:CC",
  keyVersion: 1,
  firmwareVersion: "1.2.0",
  setUpAt: "2027-01-03T05:00:00Z",
  setUpBy: "Dev",
  lastSeenAt: new Date(NOW - 5 * 60_000).toISOString(),
  online: true,
  health: { rssi: -60, queueDepth: 3, readerOk: true, uptimeS: 100, reportedAt: null },
  ...over,
});

const buses: ReaderBusRow[] = [
  { busId: 1, busNumber: 1, registrationNo: "KA-01", rfidOn: true, installed: true, on: true, reader: reader() },
  { busId: 2, busNumber: 2, registrationNo: null, rfidOn: false, installed: true, on: false, reader: reader({ online: false, health: { rssi: null, queueDepth: null, readerOk: false, uptimeS: null, reportedAt: null } }) },
  { busId: 3, busNumber: 3, registrationNo: "KA-03", rfidOn: true, installed: false, on: true, reader: null },
];
const noop = () => {};

describe("RFID bus readers (render)", () => {
  const html = render(<BusReaderList buses={buses} busyBus={null} onSwitch={noop} now={NOW} />);

  it("status badges, last report, firmware, reader health and taps waiting", () => {
    expect(html).toMatch(/Online<\/span>/);
    expect(html).toMatch(/Offline<\/span>/);
    expect(html).toContain(">Marking students</span>");
    expect(html).toContain(">Switched off</span>");
    expect(html).toContain("5 min ago");
    expect(html).toContain("1.2.0");
    expect(html).toContain("Working");
    expect(html).toContain("Not answering (tell the developer)");
    expect(html).toContain(">3</dd>");
  });

  it("a bus without a reader says the developer sets it up and has a disabled switch", () => {
    expect(html).toContain("No reader installed. The developer sets it up.");
    expect(count(html, 'role="switch"')).toBe(3);
    expect(count(html, 'aria-checked="true"')).toBe(1);
    expect(count(html, 'disabled=""')).toBe(1);
  });

  it("has no setup or remove actions", () => {
    for (const word of ["Set up reader", "Set up again", "Remove", "/engineer/rfid/setup"]) expect(html).not.toContain(word);
    expect(html).not.toMatch(/text-\[(?:[0-9]|1[01])(?:\.\d+)?px\]/);
  });
});

describe("RFID all-buses switch", () => {
  it("counts live readers; on only for every bus", () => {
    const html = render(<AllReadersSwitch data={{ rfid: { on: true, allBuses: true }, buses }} busy={false} onSwitch={noop} />);
    expect(html).toContain("RFID on all buses");
    expect(html).toContain("RFID marks students on 1 of 2 buses with a reader.");
    expect(html).toContain('aria-checked="true"');
  });
  it("withRfidState applies the saved setting", () => {
    const data = { success: true, rfid: { on: true, allBuses: true }, buses, firmware: null, video: null, unknownCards: [], ready: true } as ReadersResponse;
    const next = withRfidState(data, { on: true, busIds: [2] });
    expect(next.buses.map((b) => b.on)).toEqual([false, true, false]);
    expect(next.rfid).toEqual({ on: true, allBuses: false });
    expect(withRfidState(data, { on: false, busIds: [] }).buses.every((b) => !b.on)).toBe(true);
  });
});

describe("RFID page (first render)", () => {
  it("title, switch description and the two tabs", () => {
    const html = render(<RfidReadersView />);
    expect(html).toContain(">RFID readers and cards</h1>");
    expect(html).toContain("Switch readers on, see their status, and give students their cards.");
    expect(html).toContain("Bus readers");
    expect(html).toContain("Student cards");
  });
});
