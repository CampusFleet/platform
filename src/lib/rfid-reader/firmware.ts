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

/** Release v1.1.0 (ESP-IDF v5.5.6, commit 1ae3489: "Already used" feedback for a repeat tap), from its manifest.json. */
export const RFID_READER_FIRMWARE: PinnedFirmware | null = {
  version: "1.1.0",
  chip: "ESP32",
  files: [
    { name: "bootloader.bin", offset: 0x1000, size: 24160, sha256: "5513d586e29cb60c86b693cd2528da0af6c9e34da5d1867de228c9b5af83b95c" },
    { name: "partition-table.bin", offset: 0x8000, size: 3072, sha256: "f5db437a7a1877c678047b36c8fae1746368a5c45f0157de21753abb5615c75d" },
    { name: "ota_data_initial.bin", offset: 0x1d000, size: 8192, sha256: "7d2c7ac4888bfd75cd5f56e8d61f69595121183afc81556c876732fd3782c62f" },
    { name: "campusfleet-rfid-reader.bin", offset: 0x20000, size: 988032, sha256: "559315efc2dbf04781c2a13c2304b386be0d992b76780d9012c154a4e07b9104" },
  ],
};

/** Setup video (campusfleet-videos "rfid_reader", 16:9) on Vercel Blob. tools/upload-rfid-reader.ts. */
export const RFID_READER_SETUP_VIDEO: SetupVideo | null = {
  url: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/rfid-reader/v3/rfid-reader-16x9.mp4",
  posterUrl: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/rfid-reader/v3/rfid-reader-16x9.jpg",
  durationSec: 157,
  title: "RFID reader: wiring and setup",
};

export const releaseAssetUrl = (version: string, name: string) => `https://github.com/${FIRMWARE_REPO}/releases/download/v${version}/${encodeURIComponent(name)}`;

export function firmwareRelease(pinned: PinnedFirmware | null = RFID_READER_FIRMWARE): FirmwareRelease | null {
  if (!pinned) return null;
  return {
    version: pinned.version,
    chip: pinned.chip,
    files: pinned.files.map((f) => ({ ...f, url: `/api/developer/devices/rfid-readers/firmware/${encodeURIComponent(f.name)}` })),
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
