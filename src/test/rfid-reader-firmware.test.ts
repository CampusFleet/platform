import { describe, expect, it } from "vitest";
import crypto from "crypto";
import { RFID_READER_FIRMWARE, RFID_READER_SETUP_VIDEO, fetchPinnedFirmwareFile, firmwareRelease, releaseAssetUrl, type PinnedFirmware } from "@/lib/rfid-reader/firmware";

/** The pinned reader firmware (src/lib/rfid-reader/firmware.ts) and the checked download behind /firmware/[file]. */
describe("pinned RFID reader firmware", () => {
  it("is a full ESP32 flash set at the partition table's offsets, without overlaps", () => {
    const fw = RFID_READER_FIRMWARE!;
    expect(fw).not.toBeNull();
    expect(fw.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fw.files.map((f) => [f.name, f.offset])).toEqual([
      ["bootloader.bin", 0x1000],
      ["partition-table.bin", 0x8000],
      ["ota_data_initial.bin", 0x1d000],
      ["campusfleet-rfid-reader.bin", 0x20000],
    ]);
    fw.files.forEach((f, i) => {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(0);
      const next = fw.files[i + 1];
      if (next) expect(f.offset + f.size).toBeLessThanOrEqual(next.offset);
    });
    // The app slot is 1.875 MB (partitions.csv in the firmware repo).
    expect(fw.files[3].size).toBeLessThanOrEqual(0x1e0000);
  });

  it("links a published 16:9 setup video (public Blob, mp4 + poster, a few minutes long)", () => {
    const v = RFID_READER_SETUP_VIDEO!;
    expect(v).not.toBeNull();
    expect(v.url).toMatch(/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/device-guides\/rfid-reader\/v\d+\/rfid-reader-16x9\.mp4$/);
    expect(v.posterUrl).toMatch(/\.jpg$/);
    expect(v.durationSec).toBeGreaterThanOrEqual(60);
    expect(v.durationSec).toBeLessThanOrEqual(300);
  });

  it("serves every file from this site, with the release notes link", () => {
    const rel = firmwareRelease()!;
    expect(rel.files.every((f) => f.url.startsWith("/api/engineer/rfid-readers/firmware/"))).toBe(true);
    expect(rel.notesUrl).toBe(`https://github.com/CampusFleet/campusfleet-rfid-reader/releases/tag/v${rel.version}`);
  });
});

describe("fetchPinnedFirmwareFile", () => {
  const data = Buffer.from("firmware bytes");
  const pinned: PinnedFirmware = {
    version: "9.9.9",
    chip: "ESP32",
    files: [{ name: "app.bin", offset: 0x20000, size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") }],
  };
  const fakeFetch = (body: Buffer, seen: string[] = []) =>
    (async (url: string | URL | Request) => {
      seen.push(String(url));
      return new Response(new Uint8Array(body), { status: 200 });
    }) as typeof fetch;

  it("downloads the pinned release asset and returns it when size and SHA-256 match", async () => {
    const seen: string[] = [];
    const out = await fetchPinnedFirmwareFile("app.bin", pinned, fakeFetch(data, seen));
    expect(out?.equals(data)).toBe(true);
    expect(seen).toEqual([releaseAssetUrl("9.9.9", "app.bin")]);
  });

  it("refuses a file that differs from the pin, and names that are not pinned", async () => {
    await expect(fetchPinnedFirmwareFile("app.bin", pinned, fakeFetch(Buffer.from("firmware bytez")))).rejects.toThrow(/does not match/);
    expect(await fetchPinnedFirmwareFile("../app.bin", pinned, fakeFetch(data))).toBeNull();
    expect(await fetchPinnedFirmwareFile("app.bin", null, fakeFetch(data))).toBeNull();
  });
});
