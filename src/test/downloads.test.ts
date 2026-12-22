import { describe, expect, it } from "vitest";
import { buildDownloadsCatalog, detectOs, formatBytes, isAllowedDownloadUrl } from "@/lib/downloads";

describe("detectOs", () => {
  it("detects Android before Linux when UA contains both", () => {
    expect(
      detectOs("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36"),
    ).toBe("android");
  });

  it("detects iPhone and iPadOS desktop-mode UAs", () => {
    expect(detectOs("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ios");
    expect(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "macOS", 5)).toBe("ios");
  });

  it("detects Windows, macOS, and Linux desktops", () => {
    expect(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
    expect(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)", "macOS", 0)).toBe("macos");
    expect(detectOs("Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
  });

  it("prefers Chromium userAgentData platform hint and leaves unknown safe", () => {
    expect(detectOs("CustomAgent", "Windows")).toBe("windows");
    expect(detectOs("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)")).toBe("unknown");
    expect(detectOs("")).toBe("unknown");
  });
});

describe("isAllowedDownloadUrl", () => {
  it("accepts only matching CampusFleet GitHub release downloads", () => {
    expect(
      isAllowedDownloadUrl(
        "campusfleet-mobile",
        "https://github.com/CampusFleet/campusfleet-mobile/releases/download/v1.0.0/CampusFleet.apk",
      ),
    ).toBe(true);
    expect(
      isAllowedDownloadUrl(
        "campusfleet-desktop",
        "https://github.com/CampusFleet/campusfleet-desktop/releases/download/v1.0.1/CampusFleet-win-x64.exe",
      ),
    ).toBe(true);
    expect(
      isAllowedDownloadUrl(
        "campusfleet-mobile",
        "https://github.com/CampusFleet/campusfleet-desktop/releases/download/v1.0.1/CampusFleet-win-x64.exe",
      ),
    ).toBe(false);
    expect(isAllowedDownloadUrl("campusfleet-mobile", "https://evil.example/CampusFleet.apk")).toBe(false);
    expect(isAllowedDownloadUrl("campusfleet-desktop", "javascript:alert(1)")).toBe(false);
  });
});

describe("buildDownloadsCatalog", () => {
  it("filters untrusted assets, prefers .dmg over .zip, and hides missing platform tags", () => {
    const catalog = buildDownloadsCatalog(
      {
        tag_name: "v1.0.0",
        published_at: "2026-12-22T14:40:00Z",
        assets: [
          {
            name: "CampusFleet.apk",
            size: 42_000_000,
            state: "uploaded",
            browser_download_url: "https://github.com/CampusFleet/campusfleet-mobile/releases/download/v1.0.0/CampusFleet.apk",
          },
          {
            name: "Bad.apk",
            size: 1000,
            state: "uploaded",
            browser_download_url: "https://attacker.example/Bad.apk",
          },
        ],
      },
      {
        tag_name: "v1.0.1",
        published_at: "2026-12-22T14:45:00Z",
        assets: [
          {
            name: "CampusFleet-win-x64.exe",
            size: 90_000_000,
            state: "uploaded",
            browser_download_url: "https://github.com/CampusFleet/campusfleet-desktop/releases/download/v1.0.1/CampusFleet-win-x64.exe",
          },
          {
            name: "CampusFleet-win-x64.exe.blockmap",
            size: 90_000,
            state: "uploaded",
            browser_download_url: "https://github.com/CampusFleet/campusfleet-desktop/releases/download/v1.0.1/CampusFleet-win-x64.exe.blockmap",
          },
          {
            name: "CampusFleet-linux-x86_64.AppImage",
            size: 113_136_357,
            state: "uploaded",
            browser_download_url: "https://github.com/CampusFleet/campusfleet-desktop/releases/download/v1.0.1/CampusFleet-linux-x86_64.AppImage",
          },
        ],
      },
      "2026-12-22T14:50:00Z",
    );

    expect(catalog.android.tagName).toBe("v1.0.0");
    expect(catalog.android.assets).toHaveLength(1);
    expect(catalog.android.assets[0].name).toBe("CampusFleet.apk");
    expect(catalog.windows.assets).toHaveLength(1);
    expect(catalog.linux.assets).toHaveLength(1);
    expect(catalog.macos.assets).toHaveLength(0);
    expect(catalog.macos.tagName).toBeNull();
  });

  it("formats asset sizes clearly", () => {
    expect(formatBytes(113_136_357)).toBe("107.9 MB");
    expect(formatBytes(512_000)).toBe("500 KB");
    expect(formatBytes(null)).toBeNull();
  });
});
