import { describe, expect, it } from "vitest";
import { busKeyHex, displayToken, proofMatches, sealKeyPair, sealSetupEnvelope, setupProof } from "@/lib/bus-display/keys";
import { fromBase64Url, toBase64Url } from "@/lib/bus-display/shared/bytes";
import { parseDisplayCode } from "@/lib/bus-display/shared/protocol";
import { checkDisplayOverUsb, runDisplaySetup, type SetupApi } from "@/lib/bus-display/shared/setup-flow";
import { openDisplayLink } from "@/lib/bus-display/shared/link";
import { offsetFromDevice } from "@/lib/bus-display/clock";
import { createFakeBoard } from "./helpers/fake-display-board";

const secret = Buffer.from("vitest-flow-bus-display-secret-00000000000", "utf8");
const sealPk = sealKeyPair(secret).pk;

/** The server side of the setup without the database (same crypto as src/lib/bus-display/service.ts). */
function fakeServer() {
  const setups = new Map<string, { busId: number; keyVersion: number; active: boolean }>();
  let version = 0;
  const api: SetupApi & { setups: typeof setups } = {
    setups,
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
      for (const other of Array.from(setups.values())) if (other.busId === s.busId) other.active = false; // like activate_bus_display
      s.active = true;
      return { success: true, busNumber: 44, replacedOldDisplay: false, display: {} as any };
    },
    async check(body) {
      const c = parseDisplayCode(body.code);
      const s = Array.from(setups.values()).find((x) => x.active && String(x.busId) === c?.busId);
      if (!c || !s) return { success: false, code: "NO_DISPLAY", message: "no display" };
      if (displayToken(busKeyHex(s.busId, s.keyVersion, secret), s.busId, c.block) !== c.token) return { success: false, code: "WRONG_KEY", message: "wrong key" };
      return { success: true, busNumber: 44, clockOffsetMs: Math.round(offsetFromDevice(body.deviceTimeMs!, body.ageMs!, Date.now())), display: {} as any };
    },
    async firmwareFile() {
      throw new Error("not used");
    },
  };
  return api;
}

const firmware = { version: "1.0.0", chip: "ESP32" as const, files: [], notesUrl: "" };

describe("door display setup over a simulated board", () => {
  it("sends the sealed key, confirms the proof and checks the code", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealPk, noise: true, clockOffsetMs: 90_000 });
    const api = fakeServer();
    const steps: string[] = [];
    const r = await runDisplaySetup({ port: board.port, busId: 41, firmware, api, onStep: (s) => steps.push(s) });
    expect(r).toMatchObject({ busNumber: 44, keyVersion: 1, installedFirmware: false, deviceId: "24:6F:28:AA:BB:CC" });
    expect(Math.abs(r.clockOffsetMs!)).toBeLessThan(1500); // the board's clock was 90 s off before the setup
    expect(steps).toEqual(["connect", "key", "check", "done"]);
    expect(board.state.bus).toMatchObject({ busId: 41, keyVersion: 1, busNumber: "44" });
  });

  it("setting up again gives the board a new key version; the old key no longer checks", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealPk });
    const api = fakeServer();
    await runDisplaySetup({ port: board.port, busId: 41, firmware, api });
    const oldKey = board.state.bus!.keyHex;
    const r2 = await runDisplaySetup({ port: board.port, busId: 41, firmware, api });
    expect(r2.keyVersion).toBe(2);
    expect(board.state.bus!.keyHex).not.toBe(oldKey);
    const usb = await checkDisplayOverUsb({ port: board.port, api });
    expect(usb.success).toBe(true);
  });

  it("refuses an envelope that was not sealed by this server", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealKeyPair(Buffer.from("another-server-secret-00000000000000000", "utf8")).pk });
    await expect(runDisplaySetup({ port: board.port, busId: 41, firmware, api: fakeServer() })).rejects.toMatchObject({ code: "SEAL_REFUSED" });
    expect(board.state.bus).toBeNull();
  });

  it("stops before asking the server when the clock module is missing", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealPk, clockFound: false });
    const api = fakeServer();
    await expect(runDisplaySetup({ port: board.port, busId: 41, firmware, api })).rejects.toMatchObject({ code: "CLOCK_MISSING" });
    expect(api.setups.size).toBe(0);
  });

  it("without a published firmware, a board that already runs one is still set up", async () => {
    const board = createFakeBoard({ serverSealPublicKey: sealPk, firmwareVersion: "0.9.0" });
    await expect(runDisplaySetup({ port: board.port, busId: 41, firmware: null, api: fakeServer() })).resolves.toMatchObject({ firmwareVersion: "0.9.0" });
  });

  it("times out cleanly when nothing answers", async () => {
    const silent = createFakeBoard({ serverSealPublicKey: sealPk, silent: true });
    const link = await openDisplayLink(silent.port);
    expect(await link.hello(700)).toBeNull();
    await link.close();
    await expect(runDisplaySetup({ port: silent.port, busId: 41, firmware: null, api: fakeServer() })).rejects.toMatchObject({ code: "NO_FIRMWARE" });
  });
});
