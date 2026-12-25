/**
 * The door display setup, step by step, shared by the website / desktop app and the CampusFleet Staff app.
 * The screen supplies the serial port and an API client; this module never sees the bus key (the board and the
 * server exchange it sealed, docs/PROTOCOL.md in campusfleet-bus-display).
 */
import { fromBase64Url, toBase64Url, toHex } from "./bytes";
import { flashFirmware } from "./flasher";
import { openDisplayLink, type DisplayLink, type LinkError } from "./link";
import { CHIP_NAMES, PROTOCOL_VERSION, SUPPORTED_CHIP, bytesToUuid, type DeviceInfo } from "./protocol";
import type { SerialPortLike } from "./serial";
import type { CheckRequest, CheckResponse, ConfirmRequest, ConfirmResponse, FirmwareRelease, ProvisionRequest, ProvisionResponse } from "./api-types";

export type SetupStep = "connect" | "firmware" | "key" | "check" | "done";

export const SETUP_STEP_LABEL: Record<SetupStep, string> = {
  connect: "Connecting to the board",
  firmware: "Installing the firmware",
  key: "Sending the bus key",
  check: "Checking the display",
  done: "Ready",
};

export type SetupErrorCode =
  | "NO_ANSWER"
  | "NO_FIRMWARE"
  | "NO_BOOTLOADER"
  | "WRONG_CHIP"
  | "FLASH_FAILED"
  | "OLD_PROTOCOL"
  | "CLOCK_MISSING"
  | "SEAL_REFUSED"
  | "BOARD_ERROR"
  | "BOARD_REPLY_MISMATCH"
  | "SERVER"
  | "CHECK_FAILED";

export type SetupError = Error & { code: SetupErrorCode };

export const setupError = (code: SetupErrorCode, message: string): SetupError => Object.assign(new Error(message), { code });

export const SETUP_ERROR_TEXT: Record<SetupErrorCode, string> = {
  NO_ANSWER: "The board did not answer. Check that the cable carries data and the board's power light is on, then try again.",
  NO_FIRMWARE: "The display firmware is not published yet, and this board does not run it. Ask the developer to publish it.",
  NO_BOOTLOADER: "Could not start the board's installer. Hold the BOOT button, tap EN, let go of BOOT, then try again.",
  WRONG_CHIP: "This board is not an ESP32 (WROOM-32). The door display firmware needs an ESP32 DevKit.",
  FLASH_FAILED: "Installing the firmware failed. Use a shorter USB cable or another port, then try again.",
  OLD_PROTOCOL: "This board runs an older display firmware. Install the firmware again.",
  CLOCK_MISSING: "The clock module was not found. Check VCC → 3V3, GND → GND, SDA → GPIO 21 and SCL → GPIO 22.",
  SEAL_REFUSED: "The board refused the key. Its firmware may be from another server. Install the firmware again.",
  BOARD_ERROR: "The board reported a problem while saving the key. Try again.",
  BOARD_REPLY_MISMATCH: "The board's answer did not match this setup. Try again.",
  SERVER: "CampusFleet could not finish the setup. Check your internet connection and try again.",
  CHECK_FAILED: "The display was set up, but its code did not check out. Run Check display.",
};

export interface SetupApi {
  provision(body: ProvisionRequest): Promise<ProvisionResponse>;
  confirm(provisionId: string, body: ConfirmRequest): Promise<ConfirmResponse>;
  check(body: CheckRequest): Promise<CheckResponse>;
  /** Bytes of one firmware file (the server checks its SHA-256 against the pinned release). */
  firmwareFile(url: string): Promise<Uint8Array>;
}

export interface SetupResult {
  busNumber: number;
  keyVersion: number;
  clockOffsetMs: number | null;
  firmwareVersion: string;
  installedFirmware: boolean;
  replacedOldDisplay: boolean;
  deviceId: string;
}

export interface SetupOptions {
  port: SerialPortLike;
  busId: number;
  firmware: FirmwareRelease | null;
  api: SetupApi;
  /** Install the firmware even when the board already runs the published version. */
  reinstall?: boolean;
  onStep?: (step: SetupStep) => void;
  onProgress?: (percent: number) => void;
  onLog?: (line: string) => void;
  now?: () => number;
}

const deviceForServer = (info: DeviceInfo): ProvisionRequest["device"] => ({
  protocol: info.protocol,
  chip: CHIP_NAMES[info.chip] ?? `chip ${info.chip}`,
  mac: info.mac,
  publicKey: toBase64Url(info.publicKey),
  nonce: toBase64Url(info.deviceNonce),
  firmwareVersion: info.firmwareVersion,
});

function fromLinkError(e: unknown): SetupError {
  const le = e as LinkError;
  if (le?.timeout) return setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
  if (le?.device) {
    if (le.device.name === "CLOCK") return setupError("CLOCK_MISSING", SETUP_ERROR_TEXT.CLOCK_MISSING);
    if (le.device.name === "SEAL_INVALID" || le.device.name === "NONCE_MISMATCH") return setupError("SEAL_REFUSED", SETUP_ERROR_TEXT.SEAL_REFUSED);
    return setupError("BOARD_ERROR", `${SETUP_ERROR_TEXT.BOARD_ERROR} (${le.device.name})`);
  }
  return setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
}

async function serverCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : SETUP_ERROR_TEXT.SERVER;
    throw setupError("SERVER", message);
  }
}

async function installFirmware(o: SetupOptions, firmware: FirmwareRelease, log: (s: string) => void) {
  const images = [];
  for (const f of firmware.files) images.push({ name: f.name, address: f.offset, data: await serverCall(() => o.api.firmwareFile(f.url)) });
  try {
    await flashFirmware(o.port, images, { expectedChip: CHIP_NAMES[SUPPORTED_CHIP], onProgress: o.onProgress, onLog: log });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "WRONG_CHIP") throw setupError("WRONG_CHIP", SETUP_ERROR_TEXT.WRONG_CHIP);
    if (code === "NO_BOOTLOADER") throw setupError("NO_BOOTLOADER", SETUP_ERROR_TEXT.NO_BOOTLOADER);
    throw setupError("FLASH_FAILED", SETUP_ERROR_TEXT.FLASH_FAILED);
  }
}

/** Connect, install the firmware when needed, send the sealed key, confirm it, check the code. */
export async function runDisplaySetup(o: SetupOptions): Promise<SetupResult> {
  const now = o.now ?? (() => Date.now());
  const log = (s: string) => o.onLog?.(s);
  o.onStep?.("connect");
  let link: DisplayLink = await openDisplayLink(o.port, { onLog: log });
  let installed = false;
  try {
    let info = await link.hello(4000);
    const needsFirmware = !info || info.protocol !== PROTOCOL_VERSION || Boolean(o.reinstall) || (o.firmware !== null && info.firmwareVersion !== o.firmware.version);
    if (needsFirmware) {
      if (!o.firmware) throw setupError(info ? "OLD_PROTOCOL" : "NO_FIRMWARE", info ? SETUP_ERROR_TEXT.OLD_PROTOCOL : SETUP_ERROR_TEXT.NO_FIRMWARE);
      if (info && info.chip !== SUPPORTED_CHIP) throw setupError("WRONG_CHIP", SETUP_ERROR_TEXT.WRONG_CHIP);
      o.onStep?.("firmware");
      await link.close();
      await installFirmware(o, o.firmware, log);
      installed = true;
      o.onStep?.("connect");
      link = await openDisplayLink(o.port, { onLog: log });
      info = await link.hello(12000);
      if (!info) throw setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
    }
    if (!info) throw setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
    if (info.protocol !== PROTOCOL_VERSION) throw setupError("OLD_PROTOCOL", SETUP_ERROR_TEXT.OLD_PROTOCOL);
    if (info.chip !== SUPPORTED_CHIP) throw setupError("WRONG_CHIP", SETUP_ERROR_TEXT.WRONG_CHIP);
    if (!info.clockFound) throw setupError("CLOCK_MISSING", SETUP_ERROR_TEXT.CLOCK_MISSING);

    o.onStep?.("key");
    const prov = await serverCall(() => o.api.provision({ busId: o.busId, device: deviceForServer(info!) }));
    const sealedAt = now();
    const envelope = fromBase64Url(prov.envelope);
    if (!envelope) throw setupError("SERVER", SETUP_ERROR_TEXT.SERVER);
    let done;
    try {
      done = await link.provision(envelope, now() - sealedAt);
    } catch (e) {
      throw fromLinkError(e);
    }
    if (bytesToUuid(done.provisionId) !== prov.provisionId || done.busId !== o.busId || done.keyVersion !== prov.keyVersion) {
      throw setupError("BOARD_REPLY_MISMATCH", SETUP_ERROR_TEXT.BOARD_REPLY_MISMATCH);
    }
    const confirmed = await serverCall(() => o.api.confirm(prov.provisionId, { proof: toHex(done.proof), deviceTimeMs: done.timeMs }));

    o.onStep?.("check");
    let clockOffsetMs: number | null = null;
    try {
      const asked = now();
      const s = await link.status();
      const checked = await o.api.check({ code: s.code, source: "usb", deviceTimeMs: s.timeMs, ageMs: Math.max(0, now() - asked) });
      if (!checked.success) throw setupError("CHECK_FAILED", checked.message || SETUP_ERROR_TEXT.CHECK_FAILED);
      clockOffsetMs = checked.clockOffsetMs;
    } catch (e) {
      if ((e as SetupError).code === "CHECK_FAILED") throw e;
      throw setupError("CHECK_FAILED", SETUP_ERROR_TEXT.CHECK_FAILED);
    }

    o.onStep?.("done");
    return {
      busNumber: prov.busNumber,
      keyVersion: prov.keyVersion,
      clockOffsetMs,
      firmwareVersion: info.firmwareVersion,
      installedFirmware: installed,
      replacedOldDisplay: confirmed.replacedOldDisplay,
      deviceId: info.mac,
    };
  } finally {
    await link.close();
  }
}

/** Check a display that is plugged in (no new key): reads its code over USB and asks the server. */
export async function checkDisplayOverUsb(o: { port: SerialPortLike; api: SetupApi; onLog?: (line: string) => void; now?: () => number }): Promise<CheckResponse & { info: DeviceInfo | null }> {
  const now = o.now ?? (() => Date.now());
  const link = await openDisplayLink(o.port, { onLog: o.onLog });
  try {
    const info = await link.hello(6000);
    if (!info) throw setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
    const asked = now();
    const s = await link.status().catch((e) => {
      throw fromLinkError(e);
    });
    const r = await serverCall(() => o.api.check({ code: s.code, source: "usb", deviceTimeMs: s.timeMs, ageMs: Math.max(0, now() - asked) }));
    return { ...r, info };
  } finally {
    await link.close();
  }
}
