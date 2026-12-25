import { describe, expect, it } from "vitest";
import {
  DEFAULT_DARK_STYLE_URL,
  DEFAULT_STYLE_URL,
  applyPureBlack,
  boundsOf,
  circlePolygon,
  escapeHtml,
  haversineMeters,
  lineFeature,
  mapStyleUrls,
  nearestPathIndex,
  resolveMapMode,
  safePadding,
  styleUrlFor,
} from "@/lib/maps/maplibre";
import { busMarkerSize } from "@/components/maps/google/markerIcons";

describe("map style choice", () => {
  it("uses OpenFreeMap liberty / dark by default", () => {
    expect(mapStyleUrls({})).toEqual({ light: DEFAULT_STYLE_URL, dark: DEFAULT_DARK_STYLE_URL });
    expect(DEFAULT_STYLE_URL).toBe("https://tiles.openfreemap.org/styles/liberty");
    expect(DEFAULT_DARK_STYLE_URL).toBe("https://tiles.openfreemap.org/styles/dark");
  });

  it("takes https URLs from the environment and ignores anything else", () => {
    expect(mapStyleUrls({ light: " https://maps.example.org/light.json ", dark: "https://maps.example.org/dark.json" })).toEqual({
      light: "https://maps.example.org/light.json",
      dark: "https://maps.example.org/dark.json",
    });
    expect(mapStyleUrls({ light: "http://insecure.example/s.json", dark: "javascript:alert(1)" })).toEqual({ light: DEFAULT_STYLE_URL, dark: DEFAULT_DARK_STYLE_URL });
  });

  it("follows the app theme unless a theme is forced", () => {
    expect(resolveMapMode("auto", true)).toBe("dark");
    expect(resolveMapMode("auto", false)).toBe("light");
    expect(resolveMapMode(undefined, true)).toBe("dark");
    // Old Google names keep working.
    expect(resolveMapMode("GOOGLE_STREETS", true)).toBe("dark");
    expect(resolveMapMode("GOOGLE_HYBRID", false)).toBe("light");
    expect(resolveMapMode("CARTO_DARK", false)).toBe("dark");
    expect(resolveMapMode("dark", false)).toBe("dark");
    expect(resolveMapMode("light", true)).toBe("light");
  });

  it("picks the style URL for the mode", () => {
    const urls = { light: "https://a/l", dark: "https://a/d" };
    expect(styleUrlFor("light", urls)).toBe("https://a/l");
    expect(styleUrlFor("dark", urls)).toBe("https://a/d");
  });

  it("makes dark backgrounds pure black and leaves other layers alone", () => {
    const style = {
      version: 8 as const,
      sources: {},
      layers: [
        { id: "background", type: "background" as const, paint: { "background-color": "rgb(12,12,12)" } },
        { id: "water", type: "fill" as const, source: "x", paint: { "fill-color": "#123" } },
      ],
    };
    const out = applyPureBlack(style as any);
    expect((out.layers[0] as any).paint["background-color"]).toBe("#000000");
    expect((out.layers[1] as any).paint["fill-color"]).toBe("#123");
    expect((style.layers[0] as any).paint["background-color"]).toBe("rgb(12,12,12)"); // not mutated
  });
});

describe("bounds and padding", () => {
  it("returns [[west, south], [east, north]] and skips invalid points", () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([[NaN, 1]])).toBeNull();
    expect(
      boundsOf([
        [29.2, 79.5],
        [29.4, 79.4],
        [NaN, 0],
        [29.3, 79.6],
      ])
    ).toEqual([
      [79.4, 29.2],
      [79.6, 29.4],
    ]);
  });

  it("shrinks padding on a small map so the fit still happens", () => {
    expect(safePadding(48, 1000, 800)).toEqual({ top: 48, right: 48, bottom: 48, left: 48 });
    const p = safePadding({ top: 70, right: 40, bottom: 80, left: 40 }, 100, 100);
    expect(p.left + p.right).toBeLessThanOrEqual(80);
    expect(p.top + p.bottom).toBeLessThanOrEqual(80);
  });
});

describe("area polygon", () => {
  it("is a closed ring whose points sit at the radius", () => {
    const center = { latitude: 29.22, longitude: 79.51 };
    const f = circlePolygon(center, 150, 32);
    const ring = f.geometry.coordinates[0];
    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    for (const [lng, lat] of ring) {
      expect(Math.abs(haversineMeters([center.latitude, center.longitude], [lat, lng]) - 150)).toBeLessThan(0.5);
    }
  });

  it("treats a negative radius as zero", () => {
    const ring = circlePolygon({ latitude: 10, longitude: 20 }, -5, 8).geometry.coordinates[0];
    for (const [lng, lat] of ring) expect([lat, lng]).toEqual([10, 20]);
  });
});

describe("geometry", () => {
  it("measures great-circle distance", () => {
    // 1° of latitude ≈ 111.2 km
    expect(haversineMeters([0, 0], [1, 0])).toBeGreaterThan(111000);
    expect(haversineMeters([0, 0], [1, 0])).toBeLessThan(111400);
    expect(haversineMeters([29.2, 79.5], [29.2, 79.5])).toBe(0);
  });

  it("finds the path vertex nearest to the bus", () => {
    const path: [number, number][] = [
      [29.2, 79.5],
      [29.21, 79.5],
      [29.22, 79.5],
      [29.23, 79.5],
    ];
    expect(nearestPathIndex(path, [29.219, 79.501])).toBe(2);
    expect(nearestPathIndex(path, [29.0, 79.5])).toBe(0);
  });

  it("writes GeoJSON lines as [lng, lat]", () => {
    expect(lineFeature([[29.2, 79.5]]).geometry.coordinates).toEqual([[79.5, 29.2]]);
  });
});

describe("popup escaping", () => {
  it("escapes HTML in data values", () => {
    expect(escapeHtml(`<img src=x onerror="alert('x')">&`)).toBe("&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;&amp;");
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(12)).toBe("12");
  });
});

describe("bus marker size", () => {
  it("keeps the 56 × 64 shape and anchors at the circle centre", () => {
    expect(busMarkerSize(56)).toEqual({ width: 56, height: 64, anchor: [28, 24] });
    const s = busMarkerSize(48);
    expect(s.height).toBe(55);
    expect(s.anchor[0]).toBe(24);
  });
});
