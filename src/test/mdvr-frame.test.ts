import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(async () => "S1"), cacheSet: vi.fn(), cacheDel: vi.fn() }));
import { captureCameraPart, FrameError, newestPart, partUrl } from "@/lib/mdvr/frame";
process.env.CMSV6_BASE_URL = "https://fleet.lagaam.in";
process.env.CMSV6_USER = "u";
process.env.CMSV6_PASSWORD = "p";
afterEach(() => vi.unstubAllGlobals());
const PL = "#EXTM3U\n#EXTINF:3.000,\nA.ts?PATH=C:\\GPS\\a.ts&DevIDNO=1\n#EXTINF:3.000,\nB.ts?PATH=C:\\GPS\\b.ts&DevIDNO=1\n";
describe("recorder video part", () => {
  it("takes the newest part and encodes Lagaam's Windows path", () => {
    expect(newestPart(PL)).toBe("B.ts?PATH=C:\\GPS\\b.ts&DevIDNO=1");
    expect(partUrl("https://fleet.lagaam.in:16604/hls/1_1_0_1.m3u8?jsession=S", "B.ts?PATH=C:\\GPS\\b.ts&DevIDNO=1")).toBe(
      "https://fleet.lagaam.in:16604/hls/B.ts?PATH=C%3A%5CGPS%5Cb.ts&DevIDNO=1"
    );
  });
  it("waits while Lagaam is busy, then returns the part with the H.264 delimiters removed", async () => {
    const ts = new Uint8Array(20_000);
    ts[0] = 0x47;
    ts.set([0, 0, 0, 1, 0x09, 0xf0], 100);
    let n = 0;
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u);
      if (u.includes(".m3u8")) return new Response(n++ === 0 ? '{"result":103,"message":"server is busy"}' : PL);
      return new Response(ts.slice());
    }));
    const part = await captureCameraPart("1", 0, "main", 10_000);
    expect(part[0]).toBe(0x47);
    expect(Array.from(part.subarray(100, 106))).toEqual([0, 0, 0, 0, 0, 0]);
    expect(urls[0]).toContain("/hls/1_1_0_0.m3u8"); // main stream
    expect(urls.at(-1)).toContain("/hls/B.ts?");
  });
  it("gives up with a FrameError when no video comes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    await expect(captureCameraPart("1", 0, "sub", 100)).rejects.toBeInstanceOf(FrameError);
  });
});
