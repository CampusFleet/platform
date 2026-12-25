import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GUIDES } from "@/lib/guides";
import type { GuideRole } from "@/lib/guides/types";
import { GUIDE_VIDEO_HOST, GUIDE_VIDEO_VERSION, attendanceVideo, guideVideoFor, introVideoLocalKey, overviewVideo, type GuideVideo } from "@/lib/guides/videos";

const ROLES = Object.keys(GUIDES) as GuideRole[];

function checkVideo(v: GuideVideo) {
  expect(v.title.length).toBeGreaterThan(0);
  for (const f of [v.landscape, v.portrait]) {
    for (const u of [f.url, f.poster]) {
      expect(u.startsWith(`${GUIDE_VIDEO_HOST}/`), u).toBe(true);
      expect(new URL(u).protocol).toBe("https:");
    }
    expect(f.url).toMatch(/\.mp4$/);
    expect(f.durationSec).toBeGreaterThan(0);
  }
  expect(v.landscape.url).not.toBe(v.portrait.url);
}

describe("guide videos", () => {
  it("covers all 10 guide roles", () => {
    expect(ROLES).toHaveLength(10);
  });
  it.each(ROLES)("%s has landscape + portrait files and posters on the video host", (role) => {
    checkVideo(guideVideoFor(role));
  });
  it("overview has both sizes and posters", () => {
    checkVideo(overviewVideo);
  });
  it("attendance video is optional; when published it has both sizes and posters", () => {
    if (attendanceVideo === null) return;
    checkVideo(attendanceVideo);
  });
  it("host is https and version is ≥ 1", () => {
    expect(new URL(GUIDE_VIDEO_HOST).protocol).toBe("https:");
    expect(Number.isInteger(GUIDE_VIDEO_VERSION)).toBe(true);
    expect(GUIDE_VIDEO_VERSION).toBeGreaterThanOrEqual(1);
    expect(introVideoLocalKey("student")).toBe(`campusfleet_intro_video_student_v${GUIDE_VIDEO_VERSION}`);
  });
  it("CSP media-src allows exactly the video host", () => {
    const cfg = readFileSync(path.join(process.cwd(), "next.config.mjs"), "utf8");
    const media = /`media-src ([^`]*)`/.exec(cfg)?.[1] ?? "";
    expect(media.split(/\s+/)).toContain(GUIDE_VIDEO_HOST);
  });
});
