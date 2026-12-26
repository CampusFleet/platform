/**
 * Installs CampusFleet firmware with Espressif's esptool-js over a SerialPortLike (Web Serial, or the Staff app's USB
 * module). Flash settings are kept as built ("keep"), so the images are written exactly as released and esptool-js
 * never needs WebCrypto. Every image is checked by MD5 after writing (esptool-js does this when the stub runs).
 */
import type { SerialPortLike } from "./serial";

export interface FirmwareImage {
  name: string;
  address: number;
  data: Uint8Array;
}

export interface FlashResult {
  chip: string;
  mac: string | null;
}

export type FlashErrorCode = "WRONG_CHIP" | "NO_BOOTLOADER" | "WRITE_FAILED";
export type FlashError = Error & { code: FlashErrorCode };

const flashError = (code: FlashErrorCode, message: string): FlashError => Object.assign(new Error(message), { code });

/** Fast transfer after the flasher stub starts. The ROM link stays at 115200. */
export const FLASH_BAUD = 921600;

export async function flashFirmware(
  port: SerialPortLike,
  images: FirmwareImage[],
  opts: { expectedChip: string; onProgress?: (percent: number) => void; onLog?: (line: string) => void; baudrate?: number }
): Promise<FlashResult> {
  const { ESPLoader, Transport } = await import("esptool-js/bundle.js");
  const transport = new Transport(port, false);
  const log = (s: string) => {
    const line = s.trim();
    if (line) opts.onLog?.(line);
  };
  const loader = new ESPLoader({
    transport,
    baudrate: opts.baudrate ?? FLASH_BAUD,
    romBaudrate: 115200,
    terminal: { clean() {}, writeLine: log, write: log },
    debugLogging: false,
  });
  try {
    try {
      await loader.main("default_reset");
    } catch (e) {
      throw flashError("NO_BOOTLOADER", e instanceof Error ? e.message : String(e));
    }
    const chip = loader.chip.CHIP_NAME;
    if (chip !== opts.expectedChip) throw flashError("WRONG_CHIP", chip);
    let mac: string | null = null;
    try {
      mac = (await loader.chip.readMac(loader)).toUpperCase();
    } catch {
      mac = null;
    }
    const sizes = images.map((i) => i.data.length);
    const total = sizes.reduce((a, b) => a + b, 0) || 1;
    const before = (index: number) => sizes.slice(0, index).reduce((a, b) => a + b, 0);
    opts.onProgress?.(0);
    try {
      await loader.writeFlash({
        fileArray: images.map((i) => ({ data: i.data, address: i.address })),
        flashMode: "keep",
        flashFreq: "keep",
        flashSize: "keep",
        eraseAll: false,
        compress: true,
        reportProgress: (fileIndex, written, fileTotal) => {
          const done = before(fileIndex) + (fileTotal ? (written / fileTotal) * sizes[fileIndex] : 0);
          opts.onProgress?.(Math.min(100, Math.round((done / total) * 100)));
        },
      });
    } catch (e) {
      throw flashError("WRITE_FAILED", e instanceof Error ? e.message : String(e));
    }
    opts.onProgress?.(100);
    await loader.after("hard_reset");
    return { chip, mac };
  } finally {
    await transport.disconnect().catch(() => {});
  }
}
