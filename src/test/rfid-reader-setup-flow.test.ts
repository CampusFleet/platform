import { afterEach, beforeEach, describe, expect, it } from "vitest";
import crypto from "crypto";
import { fromBase64Url } from "@/lib/device-setup/bytes";
import { readerDeviceKey, sealReaderEnvelope, setupProof, proofMatches } from "@/lib/rfid-reader/keys";
import { WIFI_MODE } from "@/lib/rfid-reader/shared/protocol";
import { connectReader, firmwareNeed, sendBusKey, waitUntilOnline, type SetupApi } from "@/lib/rfid-reader/shared/setup-flow";
import type { FirmwareRelease } from "@/lib/rfid-reader/shared/api-types";
import { fakeReaderBoard } from "./helpers/fake-reader-board";

/**
 * The whole USB setup against a simulated board: the screen only forwards the sealed envelope, the board opens it,
 * and the server accepts the board's proof. Nothing here sees the device key except the "server" side of the test.
 */

const MASTER = "test-gate-device-master-key-0123456789abcdef";
let prevMaster: string | undefined;
beforeEach(() => {
  prevMaster = process.env.GATE_DEVICE_MASTER_KEY;
  process.env.GATE_DEVICE_MASTER_KEY = MASTER;
});
afterEach(() => {
  process.env.GATE_DEVICE_MASTER_KEY = prevMaster;
});

/** Server side, like src/lib/rfid-reader/service.ts without the database. */
function fakeServer(opts: { mutateEnvelope?: (e: Uint8Array) => Uint8Array; sealForMac?: string } = {}) {
  const setups = new Map<string, { mac: string; busId: number; keyVersion: number }>();
  const versions = new Map<string, number>();
  const confirmed: { mac: string; keyVersion: number }[] = [];
  let envelopes = 0;
  const api: SetupApi = {
    async provision(body) {
      const keyVersion = (versions.get(body.device.mac) ?? 0) + 1;
      const setupId = crypto.randomUUID();
      const mac = opts.sealForMac ?? body.device.mac;
      let env: Uint8Array = sealReaderEnvelope({
        setupId,
        mac,
        devicePublicKey: fromBase64Url(body.device.publicKey)!,
        deviceNonce: fromBase64Url(body.device.nonce)!,
        busId: body.busId,
        busNumber: "37",
        keyVersion,
        apiBase: "https://campusfleet.vercel.app",
        serverTimeMs: Date.now(),
      });
      envelopes++;
      if (opts.mutateEnvelope) env = opts.mutateEnvelope(env);
      setups.set(setupId, { mac: body.device.mac, busId: body.busId, keyVersion });
      return { success: true, setupId, envelope: Buffer.from(env).toString("base64url"), busNumber: 37, keyVersion, serverTimeMs: Date.now() };
    },
    async confirm(body) {
      const s = setups.get(body.setupId);
      if (!s) throw new Error("This setup expired. Start it again.");
      const expected = setupProof(readerDeviceKey(s.mac, s.keyVersion), body.setupId, s.busId, s.keyVersion);
      if (!proofMatches(expected, body.proof)) throw new Error("The board's answer did not match. Start the setup again.");
      versions.set(s.mac, s.keyVersion);
      confirmed.push({ mac: s.mac, keyVersion: s.keyVersion });
      return { success: true, busNumber: 37, keyVersion: s.keyVersion, replacedReader: null, movedFromBus: null };
    },
    async firmwareFile() {
      return new Uint8Array(0);
    },
  };
  return { api, confirmed, envelopes: () => envelopes };
}

describe("RFID reader setup over USB", () => {
  it("Wi-Fi, sealed key, proof, online, and card taps reach the screen", async () => {
    const board = fakeReaderBoard();
    const server = fakeServer();
    const logs: string[] = [];
    const { link, info } = await connectReader(board.port, { onLog: (l) => logs.push(l) });
    expect(info).toMatchObject({ chipName: "ESP32", mac: "24:6F:28:AB:CD:EF", setUp: false, readerOk: true, firmwareVersion: "1.0.0" });
    expect(logs.some((l) => l.includes("CampusFleet RFID reader"))).toBe(true);

    expect(await link.scanWifi()).toEqual([{ ssid: "Bus37-WiFi", rssi: -50, secure: true }]);
    expect((await link.setWifi("Bus37-WiFi", "wrong-pass")).status).toBe("WRONG_PASSWORD");
    const wifi = await link.setWifi("Bus37-WiFi", "bus37pass");
    expect(wifi).toMatchObject({ status: "CONNECTED", saved: true, ip: "192.168.43.20" });

    const fresh = (await link.hello())!;
    const key = await sendBusKey(link, fresh, 44, server.api);
    expect(key).toEqual({ busNumber: 37, keyVersion: 1, replacedReader: null, movedFromBus: null });
    // The board holds exactly the key the server's request check derives; the screen never had it.
    expect(board.state.deviceKey!.equals(readerDeviceKey("24:6F:28:AB:CD:EF", 1, MASTER))).toBe(true);
    expect(board.state).toMatchObject({ busId: 44, busNumber: "37", keyVersion: 1, apiBase: "https://campusfleet.vercel.app" });

    const online = await waitUntilOnline(link, { timeoutMs: 2000, everyMs: 20 });
    expect(online.online).toBe(true);

    const cards: string[] = [];
    link.onCard((c) => cards.push(c.uid));
    board.tapCard("2184F51D");
    await new Promise((r) => setTimeout(r, 10));
    expect(cards).toEqual(["2184F51D"]);
    await link.close();
  });

  it("a second setup gets the next key version and the old key no longer matches", async () => {
    const board = fakeReaderBoard();
    const server = fakeServer();
    const { link } = await connectReader(board.port);
    await sendBusKey(link, (await link.hello())!, 44, server.api);
    const first = Buffer.from(board.state.deviceKey!);
    const again = await sendBusKey(link, (await link.hello())!, 44, server.api);
    expect(again.keyVersion).toBe(2);
    expect(board.state.deviceKey!.equals(first)).toBe(false);
    expect(server.confirmed.map((c) => c.keyVersion)).toEqual([1, 2]);
    await link.close();
  });

  it("refuses an envelope made for an earlier connection (stale nonce)", async () => {
    const board = fakeReaderBoard();
    const { link } = await connectReader(board.port);
    const info = (await link.hello())!;
    board.reboot();
    await expect(sendBusKey(link, info, 44, fakeServer().api)).rejects.toMatchObject({ code: "SEAL_REFUSED" });
    expect(board.state.deviceKey).toBeNull();
    await link.close();
  });

  it("refuses a damaged envelope and one made for another board", async () => {
    const board = fakeReaderBoard();
    const { link } = await connectReader(board.port);
    const damaged = fakeServer({ mutateEnvelope: (e) => Uint8Array.from(e, (b, i) => (i === e.length - 1 ? b ^ 1 : b)) });
    await expect(sendBusKey(link, (await link.hello())!, 44, damaged.api)).rejects.toMatchObject({ code: "SEAL_REFUSED" });
    const otherMac = fakeServer({ sealForMac: "AA:BB:CC:DD:EE:FF" });
    await expect(sendBusKey(link, (await link.hello())!, 44, otherMac.api)).rejects.toMatchObject({ code: "WRONG_BOARD" });
    expect(board.state.deviceKey).toBeNull();
    await link.close();
  });

  it("saves the bus Wi-Fi without testing when the bus is not here", async () => {
    const board = fakeReaderBoard({ networks: {} });
    const { link } = await connectReader(board.port);
    expect((await link.setWifi("Bus44-Hotspot", "hotspot44pass")).status).toBe("NOT_FOUND");
    expect(await link.setWifi("Bus44-Hotspot", "hotspot44pass", WIFI_MODE.SAVE_ONLY)).toMatchObject({ status: "SAVED_NOT_TESTED", saved: true });
    expect(board.state.ssid).toBe("Bus44-Hotspot");
    await link.close();
  });

  it("reports a board without the reader firmware, and the door display firmware", async () => {
    const blank = fakeReaderBoard({ readerFirmware: false });
    const a = await connectReader(blank.port, { timeoutMs: 300 });
    expect(a.info).toBeNull();
    await a.link.close();
    const door = fakeReaderBoard({ readerFirmware: false, bootLines: ["CF1:gQAAAAA"] });
    const b = await connectReader(door.port, { timeoutMs: 300 });
    expect(b.link.sawDoorDisplay()).toBe(true);
    expect(firmwareNeed(b.info, null, { sawDoorDisplay: true })).toEqual({ needed: true, reason: "door_display" });
    await b.link.close();
  });

  it("decides when the firmware must be installed", async () => {
    const board = fakeReaderBoard({ firmwareVersion: "0.9.0" });
    const { link, info } = await connectReader(board.port);
    const release: FirmwareRelease = { version: "1.0.0", chip: "ESP32", files: [], notesUrl: "" };
    expect(firmwareNeed(null, release)).toEqual({ needed: true, reason: "none" });
    expect(firmwareNeed(info, release)).toEqual({ needed: true, reason: "old" });
    expect(firmwareNeed(info, null)).toEqual({ needed: false });
    expect(firmwareNeed(info, release, { reinstall: true })).toEqual({ needed: true, reason: "reinstall" });
    expect(firmwareNeed({ ...info!, firmwareVersion: "1.0.0" }, release)).toEqual({ needed: false });
    await link.close();
  });

  it("forget erases the board and makes a new board key", async () => {
    const board = fakeReaderBoard();
    const { link } = await connectReader(board.port);
    await sendBusKey(link, (await link.hello())!, 44, fakeServer().api);
    const before = (await link.hello())!.publicKey;
    await link.forget();
    const after = (await link.hello())!;
    expect(after.setUp).toBe(false);
    expect(Buffer.from(after.publicKey).equals(Buffer.from(before))).toBe(false);
    await link.close();
  });
});
