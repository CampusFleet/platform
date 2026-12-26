import crypto from "crypto";
import type { FirmwareRelease, SetupVideo } from "./shared/api-types";

/**
 * The reader firmware the setup screens install: one pinned release of CampusFleet/campusfleet-rfid-reader.
 * After a firmware release, copy `version` and `files` from the release's manifest.json here (a reviewed commit is the
 * only way a new firmware reaches readers). The download route refuses a file whose size or SHA-256 differs.
 */
export const FIRMWARE_REPO = "CampusFleet/campusfleet-rfid-reader";

export interface PinnedFirmware {
  version: string;
  chip: "ESP32";
  files: { name: string; offset: number; size: number; sha256: string }[];
}

/** Release v1.0.0 (ESP-IDF v5.5.6, commit 623229c), from its manifest.json. */
export const RFID_READER_FIRMWARE: PinnedFirmware | null = {
  version: "1.0.0",
  chip: "ESP32",
  files: [
    { name: "bootloader.bin", offset: 0x1000, size: 24160, sha256: "08b724a85516e8131e3dc021d458c7464492e4e02e0ebf33ac0a3e66fc7b7177" },
    { name: "partition-table.bin", offset: 0x8000, size: 3072, sha256: "f5db437a7a1877c678047b36c8fae1746368a5c45f0157de21753abb5615c75d" },
    { name: "ota_data_initial.bin", offset: 0x1d000, size: 8192, sha256: "7d2c7ac4888bfd75cd5f56e8d61f69595121183afc81556c876732fd3782c62f" },
    { name: "campusfleet-rfid-reader.bin", offset: 0x20000, size: 987968, sha256: "207ed1bfe8d9bfad91f4f170a7b3d4d58faa809ac7a52eaad6c0781224cedf7c" },
  ],
};

/**
 * Setup video (campusfleet-videos "rfid_reader", 16:9, Hindi narration with Hinglish captions) on Vercel Blob,
 * published by campusfleet-videos tools/upload-rfid-reader.ts. Re-render and re-upload when the wiring or the setup
 * steps change (new path, e.g. v2/, so no stale CDN copy is served).
 */
export const RFID_READER_SETUP_VIDEO: SetupVideo | null = {
  url: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/rfid-reader/v1/rfid-reader-16x9.mp4",
  posterUrl: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/rfid-reader/v1/rfid-reader-16x9.jpg",
  durationSec: 161,
  title: "RFID reader: wiring and setup",
};

export const releaseAssetUrl = (version: string, name: string) => `https://github.com/${FIRMWARE_REPO}/releases/download/v${version}/${encodeURIComponent(name)}`;

export function firmwareRelease(pinned: PinnedFirmware | null = RFID_READER_FIRMWARE): FirmwareRelease | null {
  if (!pinned) return null;
  return {
    version: pinned.version,
    chip: pinned.chip,
    files: pinned.files.map((f) => ({ ...f, url: `/api/engineer/rfid-readers/firmware/${encodeURIComponent(f.name)}` })),
    notesUrl: `https://github.com/${FIRMWARE_REPO}/releases/tag/v${pinned.version}`,
  };
}

/** Downloads one pinned file from GitHub Releases and checks it. null when the name is not pinned. */
export async function fetchPinnedFirmwareFile(name: string, pinned: PinnedFirmware | null = RFID_READER_FIRMWARE, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  const file = pinned?.files.find((f) => f.name === name);
  if (!pinned || !file) return null;
  const res = await fetchImpl(releaseAssetUrl(pinned.version, file.name), { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Firmware download failed (${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  if (data.length !== file.size || sha !== file.sha256.toLowerCase()) throw new Error("The downloaded firmware does not match the pinned release.");
  return data;
}
