import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/attendance", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/attendance")>()),
  useAttendancePolicy: () => ({ locks: { gps: true, gpsRadiusM: 100, faceId: true, faceIdBusIds: [], rfid: false, rfidBusIds: [], dynamicQr: true } }),
}));

import { GuidePage } from "@/components/guide/GuidePage";
import { GuideVideo } from "@/components/guide/GuideVideo";
import { GUIDES } from "@/lib/guides";
import { guideVideoFor, overviewVideo } from "@/lib/guides/videos";

describe("GuidePage video section", () => {
  it.each(["student", "driver", "super_admin"] as const)("%s: section, role video + overview, no autoplay", (role) => {
    const html = renderToStaticMarkup(<GuidePage guide={GUIDES[role]} />);
    expect(html).toContain("How the portal works");
    expect(html).toContain("Ek bus ka din: how all roles work together");
    // SSR picks landscape; portrait is chosen after mount on phones.
    expect(html).toContain(guideVideoFor(role).landscape.url);
    expect(html).toContain(guideVideoFor(role).landscape.poster);
    expect(html).toContain(overviewVideo.landscape.url);
    expect(html).not.toMatch(/autoplay/i);
    expect(html).not.toMatch(/\bloop\b/);
    // Between the header and the search box.
    expect(html.indexOf("How the portal works")).toBeLessThan(html.indexOf('id="guide-search"'));
  });
  it("never renders another role's video", () => {
    const html = renderToStaticMarkup(<GuidePage guide={GUIDES.teacher} />);
    expect(html).not.toContain(guideVideoFor("student").landscape.url);
  });
});

describe("GuideVideo", () => {
  it("has controls, playsinline, metadata preload, poster, label and the captions note", () => {
    const v = guideVideoFor("conductor");
    const html = renderToStaticMarkup(<GuideVideo video={v} />);
    expect(html).toMatch(/<video[^>]*controls/);
    expect(html).toMatch(/playsInline|playsinline/);
    expect(html).toContain('preload="metadata"');
    expect(html).toContain(`poster="${v.landscape.poster}"`);
    expect(html).toContain(`aria-label="${v.title}"`);
    expect(html).toContain("rounded-2xl");
    expect(html).toMatch(/max-h-\[\d+dvh\]/);
    expect(html).toContain("Captions are in the video.");
    expect(html).not.toMatch(/autoplay/i);
  });
});
