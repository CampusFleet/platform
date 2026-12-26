/**
 * RFID reader setup, step by step, shared by the website and the CampusFleet Staff app. The screen supplies the serial
 * port and an API client and drives the steps (the Wi-Fi step needs the engineer's input). This module never sees the
 * device key: the server seals it to the board's own key and the board opens it (docs/PROTOCOL.md).
 *
 *   connect → (install firmware) → Wi-Fi → send the bus key → wait until the reader reaches CampusFleet → test a card
 */
import { fromBase64Url, toBase64Url, toHex } from "@/lib/device-setup/bytes";
import { flashFirmware } from "@/lib/device-setup/flasher";
import { sleep, type SerialPortLike } from "@/lib/device-setup/serial";
import { openReaderLink, type LinkError, type ReaderLink } from "./link";
import { CHIP_NAMES, PROTOCOL_VERSION, SUPPORTED_CHIP, bytesToUuid, type ReaderInfo, type ReaderStatus } from "./protocol";
import type { ConfirmRequest, ConfirmResponse, FirmwareRelease, ProvisionRequest, ProvisionResponse } from "./api-types";

export type SetupErrorCode =
  | "NO_ANSWER"
  | "NO_FIRMWARE"
  | "NO_BOOTLOADER"
  | "WRONG_CHIP"
  | "FLASH_FAILED"
  | "OLD_PROTOCOL"
  | "SEAL_REFUSED"
  | "WRONG_BOARD"
  | "BOARD_ERROR"
  | "BOARD_REPLY_MISMATCH"
  | "SERVER"
  | "NOT_ONLINE";

export type SetupError = Error & { code: SetupErrorCode };

export const setupError = (code: SetupErrorCode, message: string): SetupError => Object.assign(new Error(message), { code });

export const SETUP_ERROR_TEXT: Record<SetupErrorCode, string> = {
  NO_ANSWER: "The board did not answer. Check that the cable carries data and the board's power light is on, then try again.",
  NO_FIRMWARE: "The reader firmware is not published yet, and this board does not run it. Ask the developer to publish it.",
  NO_BOOTLOADER: "Could not start the board's installer. Hold the BOOT button, tap EN, let go of BOOT, then try again.",
  WRONG_CHIP: "This board is not an ESP32 (WROOM-32). The reader firmware needs an ESP32 DevKit.",
  FLASH_FAILED: "Installing the firmware failed. Use a shorter USB cable or another port, then try again.",
  OLD_PROTOCOL: "This board runs an older reader firmware. Install the firmware again.",
  SEAL_REFUSED: "The board refused the key. Start the setup again.",
  WRONG_BOARD: "The key was made for another board. Start the setup again with this board connected.",
  BOARD_ERROR: "The board reported a problem while saving the key. Try again.",
  BOARD_REPLY_MISMATCH: "The board's answer did not match this setup. Try again.",
  SERVER: "CampusFleet could not finish the setup. Check your internet connection and try again.",
  NOT_ONLINE: "The reader has its key but has not reached CampusFleet yet.",
};

export interface SetupApi {
  provision(body: ProvisionRequest): Promise<ProvisionResponse>;
  confirm(body: ConfirmRequest): Promise<ConfirmResponse>;
  /** Bytes of one firmware file (the server checks its SHA-256 against the pinned release). */
  firmwareFile(url: string): Promise<Uint8Array>;
}

export type FirmwareNeed = { needed: false } | { needed: true; reason: "none" | "door_display" | "old" | "protocol" | "reinstall" };

/** Does this board need the published reader firmware? (`info` null = no reader firmware answered.) */
export function firmwareNeed(info: ReaderInfo | null, firmware: FirmwareRelease | null, opts: { reinstall?: boolean; sawDoorDisplay?: boolean } = {}): FirmwareNeed {
  if (!info) return { needed: true, reason: opts.sawDoorDisplay ? "door_display" : "none" };
  if (info.protocol !== PROTOCOL_VERSION) return { needed: true, reason: "protocol" };
  if (opts.reinstall) return { needed: true, reason: "reinstall" };
  if (firmware && info.firmwareVersion !== firmware.version) return { needed: true, reason: "old" };
  return { needed: false };
}

async function serverCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : SETUP_ERROR_TEXT.SERVER;
    throw setupError("SERVER", message);
  }
}

function fromLinkError(e: unknown): SetupError {
  const le = e as LinkError;
  if (le?.timeout) return setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
  if (le?.device) {
    if (le.device.name === "SEAL_INVALID" || le.device.name === "NONCE_MISMATCH") return setupError("SEAL_REFUSED", SETUP_ERROR_TEXT.SEAL_REFUSED);
    if (le.device.name === "WRONG_DEVICE") return setupError("WRONG_BOARD", SETUP_ERROR_TEXT.WRONG_BOARD);
    return setupError("BOARD_ERROR", `${SETUP_ERROR_TEXT.BOARD_ERROR} (${le.device.name})`);
  }
  return setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
}

/** Opens the link and asks the board who it is. `info` null = the board does not run the reader firmware (yet). */
export async function connectReader(port: SerialPortLike, opts: { onLog?: (line: string) => void; timeoutMs?: number } = {}): Promise<{ link: ReaderLink; info: ReaderInfo | null }> {
  const link = await openReaderLink(port, { onLog: opts.onLog });
  try {
    const info = await link.hello(opts.timeoutMs ?? 4000);
    return { link, info };
  } catch (e) {
    await link.close();
    throw fromLinkError(e);
  }
}

/**
 * Installs the pinned reader firmware (the link must be closed: the flasher needs the port), then reconnects.
 * Keeps the board's saved key and Wi-Fi (NVS is not erased), so an update does not need a new setup.
 */
export async function installReaderFirmware(
  port: SerialPortLike,
  firmware: FirmwareRelease,
  api: SetupApi,
  opts: { onProgress?: (percent: number) => void; onLog?: (line: string) => void } = {}
): Promise<{ link: ReaderLink; info: ReaderInfo }> {
  const images = [];
  for (const f of firmware.files) images.push({ name: f.name, address: f.offset, data: await serverCall(() => api.firmwareFile(f.url)) });
  try {
    await flashFirmware(port, images, { expectedChip: CHIP_NAMES[SUPPORTED_CHIP], onProgress: opts.onProgress, onLog: opts.onLog });
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === "WRONG_CHIP") throw setupError("WRONG_CHIP", SETUP_ERROR_TEXT.WRONG_CHIP);
    if (code === "NO_BOOTLOADER") throw setupError("NO_BOOTLOADER", SETUP_ERROR_TEXT.NO_BOOTLOADER);
    throw setupError("FLASH_FAILED", SETUP_ERROR_TEXT.FLASH_FAILED);
  }
  // The board restarts after flashing; give it time to boot before the first HELLO.
  await sleep(1500);
  const { link, info } = await connectReader(port, { onLog: opts.onLog, timeoutMs: 15000 });
  if (!info) {
    await link.close();
    throw setupError("NO_ANSWER", SETUP_ERROR_TEXT.NO_ANSWER);
  }
  return { link, info };
}

export function checkBoard(info: ReaderInfo): void {
  if (info.protocol !== PROTOCOL_VERSION) throw setupError("OLD_PROTOCOL", SETUP_ERROR_TEXT.OLD_PROTOCOL);
  if (info.chip !== SUPPORTED_CHIP) throw setupError("WRONG_CHIP", SETUP_ERROR_TEXT.WRONG_CHIP);
}

export interface BusKeyResult {
  busNumber: number;
  keyVersion: number;
  replacedReader: string | null;
  movedFromBus: number | null;
}

/** Server seals a new key for this board and bus → board stores it → server checks the board's proof → active. */
export async function sendBusKey(link: ReaderLink, info: ReaderInfo, busId: number, api: SetupApi, now: () => number = () => Date.now()): Promise<BusKeyResult> {
  checkBoard(info);
  const prov = await serverCall(() =>
    api.provision({
      busId,
      device: {
        protocol: info.protocol,
        chip: CHIP_NAMES[info.chip] ?? `chip ${info.chip}`,
        mac: info.mac,
        publicKey: toBase64Url(info.publicKey),
        nonce: toBase64Url(info.deviceNonce),
        firmwareVersion: info.firmwareVersion,
      },
    })
  );
  const sealedAt = now();
  const envelope = fromBase64Url(prov.envelope);
  if (!envelope) throw setupError("SERVER", SETUP_ERROR_TEXT.SERVER);
  let done;
  try {
    done = await link.provision(envelope, now() - sealedAt);
  } catch (e) {
    throw fromLinkError(e);
  }
  if (bytesToUuid(done.setupId) !== prov.setupId || done.busId !== busId || done.keyVersion !== prov.keyVersion) {
    throw setupError("BOARD_REPLY_MISMATCH", SETUP_ERROR_TEXT.BOARD_REPLY_MISMATCH);
  }
  const confirmed = await serverCall(() => api.confirm({ setupId: prov.setupId, proof: toHex(done.proof) }));
  return { busNumber: confirmed.busNumber, keyVersion: confirmed.keyVersion, replacedReader: confirmed.replacedReader, movedFromBus: confirmed.movedFromBus };
}

export type OnlineProblem = "NO_WIFI" | "REFUSED" | "NO_REPORT" | "NO_ANSWER";

/** Asks the board until its last report to CampusFleet was accepted. Resolves with the last status either way. */
export async function waitUntilOnline(
  link: ReaderLink,
  opts: { timeoutMs?: number; everyMs?: number; onStatus?: (s: ReaderStatus) => void } = {}
): Promise<{ online: true; status: ReaderStatus } | { online: false; problem: OnlineProblem; status: ReaderStatus | null }> {
  const until = Date.now() + (opts.timeoutMs ?? 45000);
  let last: ReaderStatus | null = null;
  while (Date.now() < until) {
    try {
      last = await link.status();
      opts.onStatus?.(last);
      if (last.serverOk && last.lastServerCode === 200) return { online: true, status: last };
    } catch {
      // keep asking until the deadline
    }
    await sleep(opts.everyMs ?? 2000);
  }
  if (!last) return { online: false, problem: "NO_ANSWER", status: null };
  if (!last.wifiConnected) return { online: false, problem: "NO_WIFI", status: last };
  if (last.lastServerCode === 401 || last.lastServerCode === 403) return { online: false, problem: "REFUSED", status: last };
  return { online: false, problem: "NO_REPORT", status: last };
}

export const ONLINE_PROBLEM_TEXT: Record<OnlineProblem, string> = {
  NO_WIFI: "The reader is not on Wi-Fi. Check the bus Wi-Fi name and password, or that the hotspot is on.",
  REFUSED: "CampusFleet refused the reader. Run the setup again.",
  NO_REPORT: "The reader is on Wi-Fi but has not reached CampusFleet yet. The network may block it; try another Wi-Fi.",
  NO_ANSWER: "The board stopped answering. Check the cable.",
};
