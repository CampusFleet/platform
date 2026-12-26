import crypto from "crypto";
import type { FirmwareRelease, WiringVideo } from "./shared/api-types";

/**
 * The door display firmware the setup screens install: one pinned release of CampusFleet/campusfleet-bus-display.
 * After a firmware release, copy `version` and `files` from the release's manifest.json here (a reviewed PR is the
 * only way a new firmware reaches displays). The download route refuses a file whose size or SHA-256 differs.
 */
export const FIRMWARE_REPO = "CampusFleet/campusfleet-bus-display";

export interface PinnedFirmware {
  version: string;
  chip: "ESP32";
  files: { name: string; offset: number; size: number; sha256: string }[];
}

/**
 * v1.0.0 (Dec 2026): ESP-IDF v5.5.6 build, protocol v1, trusts the production seal key
 * ZG-HnN_Xj3CNmsxjvOKQceVjcVUlTmRCTIuTVrUxZjs (public half of BUS_DISPLAY_SECRET).
 * From https://github.com/CampusFleet/campusfleet-bus-display/releases/tag/v1.0.0 manifest.json.
 */
export const BUS_DISPLAY_FIRMWARE: PinnedFirmware | null = {
  version: "1.0.0",
  chip: "ESP32",
  files: [
    { name: "bootloader.bin", offset: 0x1000, size: 24160, sha256: "5c0a2ce225e6db6caba0affc6a1763359c1a9a33c8c699a74ca375dc7fbef462" },
    { name: "partition-table.bin", offset: 0x8000, size: 3072, sha256: "d38e2d7e55a2cc629641cba557b597b2ecd292e01e8572cc9de1dd71d7d28c65" },
    { name: "campusfleet-bus-display.bin", offset: 0x10000, size: 899056, sha256: "b71f3d93129ff59dd4c6cb5208cebb658c828490b6898be19b622b8ebf3fba5e" },
  ],
};

/** Wiring video (campusfleet-videos "bus_display", 16:9, Hinglish narration), on Vercel Blob (tools/upload-bus-display.ts). */
export const BUS_DISPLAY_WIRING_VIDEO: WiringVideo | null = {
  url: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/bus-display/v1/bus-display-16x9.mp4",
  posterUrl: "https://hycfzwsdzghug7tt.public.blob.vercel-storage.com/device-guides/bus-display/v1/bus-display-16x9.jpg",
  durationSec: 174,
};

export const releaseAssetUrl = (version: string, name: string) => `https://github.com/${FIRMWARE_REPO}/releases/download/v${version}/${encodeURIComponent(name)}`;

export function firmwareRelease(pinned: PinnedFirmware | null = BUS_DISPLAY_FIRMWARE): FirmwareRelease | null {
  if (!pinned) return null;
  return {
    version: pinned.version,
    chip: pinned.chip,
    files: pinned.files.map((f) => ({ ...f, url: `/api/developer/devices/bus-displays/firmware/${encodeURIComponent(f.name)}` })),
    notesUrl: `https://github.com/${FIRMWARE_REPO}/releases/tag/v${pinned.version}`,
  };
}

/** Downloads one pinned file from GitHub Releases and checks it. null when the name is not pinned. */
export async function fetchPinnedFirmwareFile(name: string, pinned: PinnedFirmware | null = BUS_DISPLAY_FIRMWARE, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  const file = pinned?.files.find((f) => f.name === name);
  if (!pinned || !file) return null;
  const res = await fetchImpl(releaseAssetUrl(pinned.version, file.name), { redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Firmware download failed (${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  const sha = crypto.createHash("sha256").update(data).digest("hex");
  if (data.length !== file.size || sha !== file.sha256.toLowerCase()) throw new Error("The downloaded firmware does not match the pinned release.");
  return data;
}
