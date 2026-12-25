import { describe, expect, it } from "vitest";
import { ageText, freshnessLabel, gpsFreshness } from "@/lib/telematics/freshness";
import { createBusMarkerSvgUri } from "@/components/maps/google/markerIcons";

const svg = (uri: string) => decodeURIComponent(uri.replace("data:image/svg+xml;charset=UTF-8,", ""));

describe("GPS freshness", () => {
  it("is live up to 2 min, weak up to 10 min, then offline", () => {
    expect(gpsFreshness(0)).toBe("live");
    expect(gpsFreshness(120)).toBe("live");
    expect(gpsFreshness(121)).toBe("weak");
    expect(gpsFreshness(600)).toBe("weak");
    expect(gpsFreshness(601)).toBe("offline");
    expect(gpsFreshness(null)).toBe("offline");
    expect(gpsFreshness(NaN)).toBe("offline");
  });

  it("writes the age in words", () => {
    expect(ageText(30)).toBe("just now");
    expect(ageText(240)).toBe("4 min ago");
    expect(ageText(7200)).toBe("2 h ago");
    expect(ageText(3 * 86400)).toBe("3 days ago");
    expect(freshnessLabel(30)).toBe("GPS live");
    expect(freshnessLabel(1500)).toBe("Offline · last seen 25 min ago");
  });

  it("puts the bus number on the marker and colours it by freshness", () => {
    const live = svg(createBusMarkerSvgUri("Bus 37", 90));
    expect(live).toContain(">37<");
    expect(live).toContain("#7C3AED"); // brand violet when live
    expect(live).toContain("rotate(90");
    const off = svg(createBusMarkerSvgUri("37", 90, "offline"));
    expect(off).toContain("#DC2626");
    expect(off).not.toContain("rotate(90"); // no heading arrow for an old position
    expect(svg(createBusMarkerSvgUri("<x>", 0))).not.toContain("<x>");
  });
});
