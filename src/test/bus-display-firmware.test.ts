import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { BUS_DISPLAY_FIRMWARE, fetchPinnedFirmwareFile, firmwareRelease, releaseAssetUrl, type PinnedFirmware } from "@/lib/bus-display/firmware";

describe("pinned door display firmware", () => {
  it("is a complete ESP32 image set at the standard offsets", () => {
    const fw = BUS_DISPLAY_FIRMWARE!;
    expect(fw).not.toBeNull();
    expect(fw.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(fw.chip).toBe("ESP32");
    expect(fw.files.map((f) => [f.name, f.offset])).toEqual([
      ["bootloader.bin", 0x1000],
      ["partition-table.bin", 0x8000],
      ["campusfleet-bus-display.bin", 0x10000],
    ]);
    for (const f of fw.files) {
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(0);
    }
    // The app must fit its partition (factory 0x10000–0x200000, partitions.csv in the firmware repo).
    expect(fw.files[2].size).toBeLessThanOrEqual(0x1f0000);
  });

  it("is offered through the same-origin download route", () => {
    const r = firmwareRelease()!;
    expect(r.files.map((f) => f.url)).toEqual([
      "/api/developer/devices/bus-displays/firmware/bootloader.bin",
      "/api/developer/devices/bus-displays/firmware/partition-table.bin",
      "/api/developer/devices/bus-displays/firmware/campusfleet-bus-display.bin",
    ]);
    expect(r.notesUrl).toBe(`https://github.com/CampusFleet/campusfleet-bus-display/releases/tag/v${r.version}`);
    expect(releaseAssetUrl("1.0.0", "bootloader.bin")).toBe("https://github.com/CampusFleet/campusfleet-bus-display/releases/download/v1.0.0/bootloader.bin");
  });
});

describe("fetchPinnedFirmwareFile", () => {
  const data = Buffer.from("door display test image");
  const pin: PinnedFirmware = {
    version: "9.9.9",
    chip: "ESP32",
    files: [{ name: "app.bin", offset: 0x10000, size: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex") }],
  };
  const serve = (body: Buffer, status = 200) => (async () => new Response(new Uint8Array(body), { status })) as unknown as typeof fetch;

  it("returns the file when its size and SHA-256 match the pin", async () => {
    expect((await fetchPinnedFirmwareFile("app.bin", pin, serve(data)))?.equals(data)).toBe(true);
  });

  it("refuses a changed file, a failed download and names that are not pinned", async () => {
    await expect(fetchPinnedFirmwareFile("app.bin", pin, serve(Buffer.from("door display test imagE")))).rejects.toThrow(/does not match/);
    await expect(fetchPinnedFirmwareFile("app.bin", pin, serve(data, 404))).rejects.toThrow(/404/);
    expect(await fetchPinnedFirmwareFile("../secrets", pin, serve(data))).toBeNull();
    expect(await fetchPinnedFirmwareFile("app.bin", null, serve(data))).toBeNull();
  });
});
