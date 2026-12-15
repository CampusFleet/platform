import { describe, expect, it } from "vitest";
import { accuracyLabel, cleanLocation, mapPreview, mapsUrl } from "@/lib/chat/location";

describe("chat location sharing", () => {
  it("accepts real coordinates and rounds them", () => {
    expect(cleanLocation({ latitude: 29.3750151234, longitude: 79.5294789876, accuracyM: 12.4 })).toEqual({ latitude: 29.375015, longitude: 79.529479, accuracyM: 12 });
  });
  it("refuses missing, out-of-range and 0,0 positions", () => {
    expect(cleanLocation({ latitude: 91, longitude: 0 })).toBeNull();
    expect(cleanLocation({ latitude: "x", longitude: 79 })).toBeNull();
    expect(cleanLocation({ latitude: 0, longitude: 0 })).toBeNull();
    expect(cleanLocation(null)).toBeNull();
  });
  it("opens Google Maps at the point", () => {
    expect(mapsUrl({ latitude: 29.375015, longitude: 79.529479 })).toBe("https://www.google.com/maps/search/?api=1&query=29.375015,79.529479");
  });
  it("covers the whole preview box with tiles and puts the pin in the middle", () => {
    for (const p of [{ latitude: 29.375015, longitude: 79.529479 }, { latitude: 29.2205, longitude: 79.5105 }, { latitude: -33.9, longitude: 151.2 }]) {
      const m = mapPreview(p, 256, 144);
      expect(m.tiles).toHaveLength(4);
      expect(Math.min(...m.tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
      expect(Math.min(...m.tiles.map((t) => t.top))).toBeLessThanOrEqual(0);
      expect(Math.max(...m.tiles.map((t) => t.left)) + 256).toBeGreaterThanOrEqual(256);
      expect(Math.max(...m.tiles.map((t) => t.top)) + 256).toBeGreaterThanOrEqual(144);
      expect([m.pinX, m.pinY]).toEqual([128, 72]);
    }
  });
  it("labels the accuracy", () => {
    expect(accuracyLabel({ latitude: 1, longitude: 1, accuracyM: 15 })).toBe("within 15 m");
    expect(accuracyLabel({ latitude: 1, longitude: 1, accuracyM: 2500 })).toBe("within 2.5 km");
    expect(accuracyLabel({ latitude: 1, longitude: 1 })).toBeNull();
  });
});
