import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(async () => "S1"), cacheSet: vi.fn(), cacheDel: vi.fn() }));
import { captureCameraClip, captureCameraFlv, captureCameraPart, FrameError, newestPart, parseFlvFrames, partUrl } from "@/lib/mdvr/frame";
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

function makeFlvTag(type: number, payload: number[]): Uint8Array {
  const sz = payload.length;
  const out = new Uint8Array(11 + sz + 4);
  out[0] = type;
  out[1] = (sz >> 16) & 0xff;
  out[2] = (sz >> 8) & 0xff;
  out[3] = sz & 0xff;
  out.set(payload, 11);
  const prev = 11 + sz;
  out[prev] = (prev >> 24) & 0xff;
  out[prev + 1] = (prev >> 16) & 0xff;
  out[prev + 2] = (prev >> 8) & 0xff;
  out[prev + 3] = prev & 0xff;
  return out;
}

function makeFlvStream(tags: Uint8Array[]): Uint8Array {
  const hdr = new Uint8Array([0x46, 0x4c, 0x56, 0x01, 0x05, 0, 0, 0, 9, 0, 0, 0, 0]);
  return Buffer.concat([hdr, ...tags]);
}

describe("FLV live capture", () => {
  it("drops audio tags and stops after requested video frame count", () => {
    const stream = makeFlvStream([
      makeFlvTag(9, [0x1c, 0x00, 0, 0, 0, 1, 2, 3]), // seq header
      makeFlvTag(8, [0xaf, 0x01, 9, 9]), // audio (should drop)
      makeFlvTag(9, [0x1c, 0x01, 0, 0, 0, 4, 5]), // frame 1
      makeFlvTag(9, [0x2c, 0x01, 0, 0, 0, 6, 7]), // frame 2
      makeFlvTag(9, [0x2c, 0x01, 0, 0, 0, 8, 9]), // frame 3 (extra)
    ]);
    const parsed = parseFlvFrames(stream, 2);
    expect(parsed.complete).toBe(true);
    expect(parsed.sawSeqHeader).toBe(true);
    expect(parsed.videoFrames).toBe(2);
    // Audio tag (type 8) must be removed; only 1 seq header + 2 video frames remain.
    expect(parsed.data.length).toBe(13 + (11 + 8 + 4) + (11 + 7 + 4) * 2);
    expect(parseFlvFrames(new TextEncoder().encode('{"result":103}'), 2).complete).toBe(false);
  });

  it("reads an HTTP-FLV clip from /3/3 and falls back to HLS when FLV fails fast", async () => {
    const stream = makeFlvStream([
      makeFlvTag(9, [0x1c, 0x00, 0, 0, 0, 1]),
      makeFlvTag(9, [0x1c, 0x01, 0, 0, 0, 2]),
      makeFlvTag(9, [0x2c, 0x01, 0, 0, 0, 3]),
    ]);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u);
      return new Response(new ReadableStream({
        start(c) {
          c.enqueue(stream);
          c.close();
        },
      }));
    }));
    const flv = await captureCameraFlv("1182", 0, "main", { frames: 2, timeoutMs: 5_000 });
    expect(urls[0]).toContain("https://fleet.lagaam.in:16604/3/3?AVType=1");
    expect(urls[0]).toContain("Stream=0");
    expect(flv.subarray(0, 3).toString()).toBe("FLV");

    // Fallback to HLS when FLV returns 404 immediately.
    const ts = new Uint8Array(20_000);
    ts[0] = 0x47;
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      if (u.includes("/3/3?")) return new Response("missing", { status: 404 });
      if (u.includes(".m3u8")) return new Response(PL);
      return new Response(ts.slice());
    }));
    const clip = await captureCameraClip("1182", 0, "main", { frames: 2, timeoutMs: 6_000 });
    expect(clip.contentType).toBe("video/mp2t");
    expect(clip.data[0]).toBe(0x47);
  });
});
