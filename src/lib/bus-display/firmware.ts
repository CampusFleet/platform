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

export const BUS_DISPLAY_FIRMWARE: PinnedFirmware | null = null;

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
    files: pinned.files.map((f) => ({ ...f, url: `/api/engineer/bus-displays/firmware/${encodeURIComponent(f.name)}` })),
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
