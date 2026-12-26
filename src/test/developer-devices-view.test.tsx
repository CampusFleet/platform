import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeviceBusCard, DevicesView, type BusActions } from "@/components/devices/DevicesView";
import { FeedbackProvider } from "@/components/ui";
import { createDisplaySetupApi, createReaderSetupApi, loadDevices, removeDisplay, removeReader, type FetchLike } from "@/components/devices/api";
import type { DeviceBusRow } from "@/lib/devices/api-types";
import type { BusDisplayInfo } from "@/lib/bus-display/shared/api-types";
import type { ReaderInfoRow } from "@/lib/rfid-reader/shared/api-types";

/** Developer Devices page (src/components/devices/DevicesView.tsx) and its client (src/components/devices/api.ts). */
const NOW = Date.parse("2027-02-10T06:30:00Z");
const render = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/<!-- -->/g, "");
const noop = () => {};
const actions: BusActions = { busyId: null, onRemoveReader: noop, onSetUpDisplay: noop, onCheckDisplay: noop, onRemoveDisplay: noop };

const reader = (over: Partial<ReaderInfoRow> = {}): ReaderInfoRow => ({
  id: "6f1c2b9e-3d4a-4b5c-8d7e-9f0a1b2c3d4e",
  deviceId: "24:6F:28:11:22:33",
  keyVersion: 2,
  firmwareVersion: "1.0.0",
  setUpAt: "2027-02-01T10:00:00Z",
  setUpBy: "Asha Developer",
  lastSeenAt: new Date(NOW - 30_000).toISOString(),
  online: true,
  health: { rssi: -60, queueDepth: 0, readerOk: true, uptimeS: 100, reportedAt: null },
  ...over,
});
const display = (over: Partial<BusDisplayInfo> = {}): BusDisplayInfo => ({
  id: "7a2d3c0f-4e5b-4c6d-9e8f-0a1b2c3d4e5f",
  status: "ACTIVE",
  keyVersion: 1,
  deviceId: "24:6F:28:44:55:66",
  firmwareVersion: "1.0.0",
  setUpAt: "2027-02-01T10:01:00Z",
  setUpBy: "Asha Developer",
  lastCheckedAt: new Date(NOW - 86_400_000).toISOString(),
  lastScanAt: null,
  clockOffsetMs: 100,
  ...over,
});

describe("developer Devices page (render)", () => {
  it("a bus with nothing installed offers Set up reader and Set up display only", () => {
    const row: DeviceBusRow = { busId: 12, busNumber: 12, registrationNo: null, reader: null, display: null };
    const html = render(<DeviceBusCard row={row} now={NOW} {...actions} />);
    expect(html).toContain(">Bus 12<");
    expect(html).toContain("Registration not set");
    expect(html.split(">Not installed<").length - 1).toBe(2);
    expect(html).toContain('href="/developer/devices/rfid/12"');
    expect(html).toContain(">Set up reader<");
    expect(html).toContain(">Set up display<");
    for (const t of ["Set up again", "Remove reader", "Check display", "Remove display"]) expect(html).not.toContain(t);
  });
  it("a bus with both installed offers Set up again, Check display and Remove for each", () => {
    const row: DeviceBusRow = { busId: 37, busNumber: 37, registrationNo: "UK07PA1234", reader: reader(), display: display() };
    const html = render(<DeviceBusCard row={row} now={NOW} {...actions} />);
    expect(html).toContain("UK07PA1234");
    expect(html).toContain("Online");
    expect(html).toContain(">Ready<");
    expect(html).toContain("24:6F:28:11:22:33 · key v2 · firmware 1.0.0");
    expect(html.split(">Set up again<").length - 1).toBe(2);
    expect(html).toContain("Remove reader");
    expect(html).toContain("Check display");
    expect(html).toContain("Remove display");
    expect(html).toContain('aria-label="Remove reader, Bus 37"');
  });
  it("an offline reader and an unfinished display show words, not only colour", () => {
    const row: DeviceBusRow = { busId: 5, busNumber: 5, registrationNo: null, reader: reader({ online: false }), display: display({ status: "PENDING", setUpAt: null }) };
    const html = render(<DeviceBusCard row={row} now={NOW} {...actions} />);
    expect(html).toContain("Offline");
    expect(html).toContain("Finishing setup");
    expect(html).not.toContain("Check display");
  });
  it("the page starts with the header, wiring guides and a loading list", () => {
    const html = render(
      <FeedbackProvider>
        <DevicesView />
      </FeedbackProvider>
    );
    expect(html).toContain("Bus devices");
    expect(html).toContain("RFID reader wiring");
    expect(html).toContain("Door display wiring");
    expect(html).toContain('aria-busy="true"');
  });
});

describe("developer devices client", () => {
  const recorder = (status = 200, body: unknown = { success: true, campuses: [], buses: [], campusId: null }) => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const f: FetchLike = async (url, init) => (calls.push({ url, init }), new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
    return { f, calls };
  };
  it("calls only the developer routes", async () => {
    const { f, calls } = recorder();
    await loadDevices({ campusId: "c-main" }, f);
    await loadDevices({ busId: 7 }, f);
    await loadDevices({}, f);
    await removeReader("r-1", f);
    await removeDisplay("d-1", f);
    const reader = createReaderSetupApi(f);
    await reader.provision({ busId: 7, device: { protocol: 1, chip: "ESP32", mac: "", publicKey: "", nonce: "", firmwareVersion: "" } });
    await reader.confirm({ setupId: "s", proof: "p" });
    const disp = createDisplaySetupApi(f);
    await disp.provision({ busId: 7, device: { protocol: 1, chip: "ESP32", mac: "", publicKey: "", nonce: "", firmwareVersion: "" } });
    await disp.confirm("p-1", { proof: "x", deviceTimeMs: 1 });
    await disp.check({ code: "c", source: "camera" });
    expect(calls.map((c) => `${c.init?.method} ${c.url}`)).toEqual([
      "GET /api/developer/devices?campusId=c-main",
      "GET /api/developer/devices?busId=7",
      "GET /api/developer/devices",
      "DELETE /api/developer/devices/rfid-readers/r-1",
      "DELETE /api/developer/devices/bus-displays/d-1",
      "POST /api/developer/devices/rfid-readers/provision",
      "POST /api/developer/devices/rfid-readers/confirm",
      "POST /api/developer/devices/bus-displays/provision",
      "POST /api/developer/devices/bus-displays/p-1/confirm",
      "POST /api/developer/devices/bus-displays/check",
    ]);
  });
  it("firmware downloads only from the matching developer firmware route", async () => {
    const { f } = recorder();
    await expect(createReaderSetupApi(f).firmwareFile("/api/engineer/rfid-readers/firmware/a.bin")).rejects.toThrow("not from CampusFleet");
    await expect(createReaderSetupApi(f).firmwareFile("/api/developer/devices/bus-displays/firmware/a.bin")).rejects.toThrow("not from CampusFleet");
    await expect(createDisplaySetupApi(f).firmwareFile("https://evil.example/a.bin")).rejects.toThrow("not from CampusFleet");
    await expect(createReaderSetupApi(f).firmwareFile("/api/developer/devices/rfid-readers/firmware/a.bin")).resolves.toBeInstanceOf(Uint8Array);
  });
  it("errors carry the server's text, status and code", async () => {
    const { f } = recorder(404, { success: false, code: "BUS_NOT_FOUND", error: "Bus not found." });
    await expect(loadDevices({ busId: 9 }, f)).rejects.toMatchObject({ message: "Bus not found.", status: 404, code: "BUS_NOT_FOUND" });
  });
});
