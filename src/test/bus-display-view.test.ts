import { describe, expect, it, vi } from "vitest";
import {
  PORT_BUSY_TEXT,
  busLabel,
  checkOutcome,
  checkedLine,
  clockOffText,
  displayBadge,
  formatDay,
  setUpLine,
  setupFailureText,
  timeAgo,
} from "@/components/engineer/bus-displays/display-status";
import { BUS_DISPLAYS_API, LOAD_FAILED_TEXT, loadBusDisplays, type FetchLike } from "@/components/engineer/bus-displays/api";
import { createDisplaySetupApi as createSetupApi, removeDisplay as removeBusDisplay } from "@/components/devices/api";
const SETUP_API = "/api/developer/devices/bus-displays";
import { wireLabel, wiringLayout } from "@/components/devices/wiring-layout";
import { CHECK_AFTER_DAYS } from "@/lib/bus-display/clock";
import { SETUP_ERROR_TEXT, runDisplaySetup, setupError, type SetupApi } from "@/lib/bus-display/shared/setup-flow";
import { WIRING } from "@/lib/bus-display/shared/wiring";
import type { BusDisplayInfo } from "@/lib/bus-display/shared/api-types";
import { busKeyHex, displayToken, proofMatches, sealKeyPair, sealSetupEnvelope, setupProof } from "@/lib/bus-display/keys";
import { fromBase64Url, toBase64Url } from "@/lib/bus-display/shared/bytes";
import { parseDisplayCode } from "@/lib/bus-display/shared/protocol";
import { createFakeBoard } from "./helpers/fake-display-board";

const DAY = 86_400_000;
const NOW = Date.parse("2027-01-20T06:30:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

const display = (over: Partial<BusDisplayInfo> = {}): BusDisplayInfo => ({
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

describe("door display list badge", () => {
  it("no display → Not set up (neutral)", () => {
    expect(displayBadge(null, NOW)).toEqual({ label: "Not set up", tone: "neutral" });
  });
  it("a setup that is not confirmed yet → Finishing setup (amber), whatever its dates", () => {
    expect(displayBadge(display({ status: "PENDING", setUpAt: null, lastCheckedAt: null }), NOW)).toEqual({ label: "Finishing setup", tone: "amber" });
    expect(displayBadge(display({ status: "PENDING", lastCheckedAt: ago(90 * DAY) }), NOW).label).toBe("Finishing setup");
  });
  it("checked recently → Ready (green)", () => {
    expect(displayBadge(display(), NOW)).toEqual({ label: "Ready", tone: "green" });
  });
  it(`no clock check for more than ${CHECK_AFTER_DAYS} days → Check the clock (amber)`, () => {
    expect(displayBadge(display({ lastCheckedAt: ago((CHECK_AFTER_DAYS + 1) * DAY) }), NOW)).toEqual({ label: "Check the clock", tone: "amber" });
    // Never checked: counts from the setup.
    expect(displayBadge(display({ lastCheckedAt: null, setUpAt: ago((CHECK_AFTER_DAYS + 1) * DAY) }), NOW).label).toBe("Check the clock");
    expect(displayBadge(display({ lastCheckedAt: null, setUpAt: ago((CHECK_AFTER_DAYS - 1) * DAY) }), NOW).label).toBe("Ready");
  });
});

describe("time ago", () => {
  it.each([
    [10_000, "just now"],
    [5 * 60_000, "5 min ago"],
    [3 * 3_600_000, "3 h ago"],
    [30 * 3_600_000, "yesterday"],
    [12 * DAY, "12 days ago"],
    [45 * DAY, "45 days ago"],
    [95 * DAY, "3 months ago"],
  ])("%d ms → %s", (ms, text) => {
    expect(timeAgo(ago(ms), NOW)).toBe(text);
  });
  it("a time in the future (clock skew) is just now; missing or bad times are null", () => {
    expect(timeAgo(new Date(NOW + 60_000).toISOString(), NOW)).toBe("just now");
    expect(timeAgo(null, NOW)).toBeNull();
    expect(timeAgo("not a date", NOW)).toBeNull();
  });
});

describe("display meta lines", () => {
  it("clock offset in tenths of a second, either direction", () => {
    expect(clockOffText(400)).toBe("0.4 s off");
    expect(clockOffText(-350)).toBe("0.4 s off");
    expect(clockOffText(-349)).toBe("0.3 s off");
    expect(clockOffText(0)).toBe("0.0 s off");
    expect(clockOffText(12_345)).toBe("12.3 s off");
  });
  it("set up line with date (IST), name and key version", () => {
    expect(formatDay("2026-12-31T20:00:00Z")).toBe("1 Jan 2027");
    expect(setUpLine(display())).toBe("Set up 3 Jan 2027 by Ravi Kumar · key v2");
    expect(setUpLine(display({ setUpBy: null }))).toBe("Set up 3 Jan 2027 · key v2");
    expect(setUpLine(display({ status: "PENDING", setUpAt: null, keyVersion: 3 }))).toBe("Setup started by Ravi Kumar · key v3");
  });
  it("last checked line", () => {
    expect(checkedLine(display(), NOW)).toBe("Last checked 3 days ago · clock 0.4 s off");
    expect(checkedLine(display({ lastCheckedAt: null }), NOW)).toBe("Not checked yet");
  });
  it("bus label", () => {
    expect(busLabel(44)).toBe("Bus 44");
  });
});

describe("check results", () => {
  const info = display();
  it("works → Display works · clock … s off", () => {
    expect(checkOutcome({ success: true, busNumber: 44, clockOffsetMs: 420, display: info }, 44)).toEqual({ ok: true, text: "Display works · clock 0.4 s off", note: undefined });
  });
  it("says so when the code came from another bus's display", () => {
    expect(checkOutcome({ success: true, busNumber: 12, clockOffsetMs: -100, display: info }, 44).note).toBe("This code is from Bus 12's display.");
  });
  it("a failed check shows the server's message", () => {
    const message = "This screen does not have Bus 44's current key. Set it up again.";
    expect(checkOutcome({ success: false, code: "WRONG_KEY", message, busNumber: 44 }, 44)).toEqual({ ok: false, text: message });
  });
  it("setup errors: SetupError text as is, busy port in plain words, anything else as no answer", () => {
    expect(setupFailureText(setupError("CLOCK_MISSING", SETUP_ERROR_TEXT.CLOCK_MISSING))).toBe(SETUP_ERROR_TEXT.CLOCK_MISSING);
    expect(setupFailureText(setupError("SERVER", "Door displays are not configured on the server yet."))).toBe("Door displays are not configured on the server yet.");
    expect(setupFailureText(Object.assign(new Error(""), { code: "FLASH_FAILED" }))).toBe(SETUP_ERROR_TEXT.FLASH_FAILED);
    expect(setupFailureText({ name: "NetworkError", message: "Failed to open serial port.", code: 19 })).toBe(PORT_BUSY_TEXT);
    expect(setupFailureText({ name: "InvalidStateError", message: "The port is already open." })).toBe(PORT_BUSY_TEXT);
    expect(setupFailureText(new Error("The board is not connected."))).toBe(SETUP_ERROR_TEXT.NO_ANSWER);
    expect(setupFailureText(undefined)).toBe(SETUP_ERROR_TEXT.NO_ANSWER);
  });
});

describe("wiring diagram layout", () => {
  it.each(WIRING.map((p) => [p.id, p] as const))("%s: one wire per entry, each from its module pin to its board pin", (_id, part) => {
    const layout = wiringLayout(part);
    expect(layout.wires).toHaveLength(part.wires.length);
    expect(new Set(layout.board.pins.map((p) => p.label)).size).toBe(layout.board.pins.length);
    for (const w of layout.wires) {
      expect(w.from.label).toBe(w.wire.modulePin);
      expect(w.to.label).toBe(w.wire.boardPin);
      expect(w.d.startsWith(`M ${w.from.x} ${w.from.y} `)).toBe(true);
      expect(w.d.endsWith(`${w.to.x} ${w.to.y}`)).toBe(true);
    }
    // Pins stay inside the drawing.
    for (const p of [...layout.module.pins, ...layout.board.pins]) {
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(layout.height);
    }
  });
  it("labels read like the board: SDA → GPIO 21", () => {
    expect(wireLabel({ modulePin: "SDA", boardPin: "GPIO 21" })).toBe("SDA → GPIO 21");
  });
});

/** A fetch that answers with JSON and records the calls. */
function recordingFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: FetchLike = async (url, init = {}) => {
    calls.push({ url, init });
    return answer(url, init);
  };
  return { f, calls };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("setup API client (same origin, cookies, JSON)", () => {
  const device = { protocol: 1, chip: "ESP32", mac: "24:6F:28:AA:BB:CC", publicKey: "A".repeat(43), nonce: "B".repeat(22), firmwareVersion: "1.0.0" };

  it("provision posts JSON with credentials and returns the body", async () => {
    const body = { success: true, provisionId: "p1", envelope: "AA", busNumber: 44, keyVersion: 2, serverTimeMs: 1 };
    const { f, calls } = recordingFetch(() => json(body));
    await expect(createSetupApi(f).provision({ busId: 41, device })).resolves.toEqual(body);
    expect(calls[0].url).toBe(`${SETUP_API}/provision`);
    expect(calls[0].init).toMatchObject({ method: "POST", credentials: "include", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ busId: 41, device });
  });

  it("throws the server's error (503 NOT_CONFIGURED, 429, 410)", async () => {
    const notConfigured = recordingFetch(() => json({ success: false, code: "NOT_CONFIGURED", error: "Door displays are not configured on the server yet." }, 503));
    await expect(createSetupApi(notConfigured.f).provision({ busId: 41, device })).rejects.toThrow("Door displays are not configured on the server yet.");
    const expired = recordingFetch(() => json({ success: false, code: "EXPIRED", error: "This setup expired. Start it again." }, 410));
    await expect(createSetupApi(expired.f).confirm("a/b", { proof: "0".repeat(32), deviceTimeMs: 1 })).rejects.toThrow("This setup expired. Start it again.");
    expect(expired.calls[0].url).toBe(`${SETUP_API}/a%2Fb/confirm`);
    const html = recordingFetch(() => new Response("<html>", { status: 502 }));
    await expect(createSetupApi(html.f).provision({ busId: 41, device })).rejects.toThrow("Could not start the setup.");
  });

  it("a code that does not check out is returned, not thrown; a 403 is thrown", async () => {
    const failed = { success: false, code: "WRONG_KEY", message: "This screen does not have Bus 44's current key. Set it up again." };
    await expect(createSetupApi(recordingFetch(() => json(failed)).f).check({ code: "x", source: "camera" })).resolves.toEqual(failed);
    await expect(createSetupApi(recordingFetch(() => json({ success: false, error: "Forbidden." }, 403)).f).check({ code: "x", source: "usb" })).rejects.toThrow("Forbidden.");
  });

  it("no connection → the setup's server message", async () => {
    const { f } = recordingFetch(() => {
      throw new TypeError("Failed to fetch");
    });
    await expect(createSetupApi(f).check({ code: "x", source: "camera" })).rejects.toThrow(SETUP_ERROR_TEXT.SERVER);
  });

  it("firmware files: bytes from the same-origin route only", async () => {
    const { f, calls } = recordingFetch(() => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    const api = createSetupApi(f);
    const bytes = await api.firmwareFile(`${SETUP_API}/firmware/bus-display.bin`);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(bytes)).toEqual([1, 2, 3]);
    expect(calls[0].init.credentials).toBe("include");
    for (const bad of ["https://evil.example/fw.bin", `${SETUP_API}/firmware/..`, `${SETUP_API}/firmware/a/b`, "/api/other/firmware/x.bin"]) {
      await expect(api.firmwareFile(bad)).rejects.toThrow("This firmware file is not from CampusFleet.");
    }
    expect(calls).toHaveLength(1);
    const failing = recordingFetch(() => json({ success: false, error: "Could not download the firmware. Try again." }, 502));
    await expect(createSetupApi(failing.f).firmwareFile(`${SETUP_API}/firmware/x.bin`)).rejects.toThrow("Could not download the firmware. Try again.");
  });

  it("list and remove", async () => {
    const list = { success: true, buses: [], firmware: null, video: null, checkAfterDays: 30 };
    const ok = recordingFetch(() => json(list));
    await expect(loadBusDisplays(ok.f)).resolves.toEqual(list);
    expect(ok.calls[0].init).toMatchObject({ method: "GET", cache: "no-store", credentials: "include" });
    await expect(loadBusDisplays(recordingFetch(() => json({ success: false, error: "Could not load the buses." }, 500)).f)).rejects.toThrow(LOAD_FAILED_TEXT);
    await expect(loadBusDisplays(recordingFetch(() => new Response("oops", { status: 200 })).f)).rejects.toThrow(LOAD_FAILED_TEXT);

    const del = recordingFetch(() => json({ success: true }));
    await removeBusDisplay("6f1c2d1e-1b7a-4c55-9f43-2a1a6c1d2e3f", del.f);
    expect(del.calls[0]).toMatchObject({ url: `${SETUP_API}/6f1c2d1e-1b7a-4c55-9f43-2a1a6c1d2e3f`, init: { method: "DELETE", credentials: "include" } });
    await expect(removeBusDisplay("x", recordingFetch(() => json({ success: false, code: "NOT_FOUND", error: "Display not found." }, 404)).f)).rejects.toThrow("Display not found.");
  });
});

describe("setup over a simulated board through the fetch client", () => {
  const secret = Buffer.from("vitest-view-bus-display-secret-0000000000", "utf8");

  /** The three setup routes answered in memory with the server's crypto (as in bus-display-setup-flow.test.ts). */
  function routes() {
    const setups = new Map<string, { busId: number; keyVersion: number; active: boolean }>();
    let version = 0;
    const server: Omit<SetupApi, "firmwareFile"> = {
      async provision(body) {
        const id = crypto.randomUUID();
        version += 1;
        setups.set(id, { busId: body.busId, keyVersion: version, active: false });
        const envelope = sealSetupEnvelope(
          { provisionId: id, devicePublicKey: fromBase64Url(body.device.publicKey)!, deviceNonce: fromBase64Url(body.device.nonce)!, busId: body.busId, keyVersion: version, busNumber: "44", serverTimeMs: Date.now() },
          { secret }
        );
        return { success: true, provisionId: id, envelope: toBase64Url(envelope), busNumber: 44, keyVersion: version, serverTimeMs: Date.now() };
      },
      async confirm(id, body) {
        const s = setups.get(id)!;
        if (!proofMatches(setupProof(busKeyHex(s.busId, s.keyVersion, secret), id, s.busId, s.keyVersion), body.proof)) throw new Error("bad proof");
        const replaced = Array.from(setups.values()).some((o) => o.busId === s.busId && o.active);
        for (const o of Array.from(setups.values())) if (o.busId === s.busId) o.active = false;
        s.active = true;
        return { success: true, busNumber: 44, replacedOldDisplay: replaced, display: {} as BusDisplayInfo };
      },
      async check(body) {
        const c = parseDisplayCode(body.code);
        const s = Array.from(setups.values()).find((x) => x.active && String(x.busId) === c?.busId);
        if (!c || !s) return { success: false, code: "NO_DISPLAY", message: "Bus 44 has no door display set up." };
        if (displayToken(busKeyHex(s.busId, s.keyVersion, secret), s.busId, c.block) !== c.token) return { success: false, code: "WRONG_KEY", message: "wrong key" };
        return { success: true, busNumber: 44, clockOffsetMs: 300, display: {} as BusDisplayInfo };
      },
    };
    return recordingFetch(async (url, init) => {
      const body = JSON.parse(String(init.body));
      if (url === `${SETUP_API}/provision`) return json(await server.provision(body));
      const confirm = new RegExp(`^${SETUP_API}/([^/]+)/confirm$`).exec(url);
      if (confirm) return json(await server.confirm(decodeURIComponent(confirm[1]), body));
      if (url === `${SETUP_API}/check`) return json(await server.check(body));
      return json({ success: false, error: "Not found." }, 404);
    });
  }

  it("provisions, confirms and checks with JSON over fetch; a second setup replaces the first", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealKeyPair(secret).pk, firmwareVersion: "1.0.0" });
    const { f, calls } = routes();
    const api = createSetupApi(f);
    const firmware = { version: "1.0.0", chip: "ESP32" as const, files: [], notesUrl: "" };
    const onLog = vi.fn();
    const first = await runDisplaySetup({ port: board.port, busId: 41, firmware, api, onLog });
    expect(first).toMatchObject({ busNumber: 44, keyVersion: 1, clockOffsetMs: 300, replacedOldDisplay: false, installedFirmware: false });
    expect(calls.map((c) => c.url.replace(/[0-9a-f-]{36}/, ":id"))).toEqual([`${SETUP_API}/provision`, `${SETUP_API}/:id/confirm`, `${SETUP_API}/check`]);
    for (const c of calls) expect(c.init).toMatchObject({ method: "POST", credentials: "include" });
    const second = await runDisplaySetup({ port: board.port, busId: 41, firmware, api });
    expect(second).toMatchObject({ keyVersion: 2, replacedOldDisplay: true });
  });
});
