import { describe, expect, it } from "vitest";
import { isHlsPlaylist, stripH264Aud } from "@/lib/mdvr/hls-fix";
describe("Lagaam HLS repairs", () => {
  it("zeros H.264 delimiters in place and keeps the H.265 units", () => {
    const d = new Uint8Array([0x47, 0, 0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, 0x40, 0x01, 0, 0, 0, 1, 0x09, 0xf0]);
    expect(stripH264Aud(d)).toBe(2);
    expect(Array.from(d)).toEqual([0x47, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0x40, 0x01, 0, 0, 0, 0, 0, 0]);
    expect(d.length).toBe(19);
  });
  it("leaves streams without the delimiter unchanged", () => {
    const d = new Uint8Array([0, 0, 0, 1, 0x40, 0x01, 0x09, 0xf0]);
    expect(stripH264Aud(d)).toBe(0);
  });
  it("treats Lagaam's busy JSON as not a playlist", () => {
    expect(isHlsPlaylist('{"cmsserver":1,"message":"server is busy","result":103}')).toBe(false);
    expect(isHlsPlaylist("#EXTM3U\n#EXT-X-VERSION:3")).toBe(true);
  });
});
