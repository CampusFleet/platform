import { afterEach, describe, expect, it, vi } from "vitest";

const cache = new Map<string, any>();
vi.mock("@/lib/redis", () => ({
  cacheGet: vi.fn(async (k: string) => cache.get(k) ?? null),
  cacheSet: vi.fn(async (k: string, v: any) => void cache.set(k, v)),
  cacheDel: vi.fn(async (k: string) => void cache.delete(k)),
}));
import { bitsToFlags, busNumberFromPlate, getDeviceInfo, getStatuses, isRecorderOnline, listRecordings, liveHlsUrl, livePlayerUrl, parseChannels, probeHls, captureSnapshot } from "@/lib/mdvr/cmsv6";
import { buildRecorderChannels, newlyLostChannels } from "@/lib/mdvr/channels";

process.env.CMSV6_BASE_URL = "https://fleet.lagaam.in";
process.env.CMSV6_USER = "u";
process.env.CMSV6_PASSWORD = "p";

afterEach(() => {
  vi.unstubAllGlobals();
  cache.clear();
});

describe("busNumberFromPlate", () => {
  it("reads the bus number from common plate names", () => {
    expect(busNumberFromPlate("Bus4")).toBe(4);
    expect(busNumberFromPlate("BUS 04")).toBe(4);
    expect(busNumberFromPlate("GEU-37")).toBe(37);
    expect(busNumberFromPlate("Staff van")).toBeNull();
  });
});

describe("CMSV6 client", () => {
  it("logs in with a POST body, reuses the session and converts status units", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      calls.push({ url, body: String(init?.body) });
      if (url.includes("login")) return new Response(JSON.stringify({ result: 0, jsession: "S1" }));
      return new Response(JSON.stringify({ result: 0, status: [{ id: "118202502855", ol: 1, mlat: "29.235746", mlng: "79.509514", sp: 452, hx: 90, sn: 9, net: 3 }] }));
    }));
    const [s] = await getStatuses(["118202502855"]);
    expect(s).toMatchObject({ online: true, latitude: 29.235746, longitude: 79.509514, speedKmh: 45.2, headingDeg: 90, satellites: 9, network: "4G" });
    expect(calls[0].url).toContain("StandardApiAction_login.action");
    expect(calls[0].url).not.toContain("password");
    expect(calls[0].body).toContain("password=p");
    await getStatuses(["118202502855"]);
    expect(calls.filter((c) => c.url.includes("login"))).toHaveLength(1);
  });

  it("logs in again when the session expired", async () => {
    let first = true;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("login")) return new Response(JSON.stringify({ result: 0, jsession: "S2" }));
      if (first) {
        first = false;
        return new Response(JSON.stringify({ result: 5 }));
      }
      return new Response(JSON.stringify({ result: 0, status: [] }));
    }));
    cache.set("cmsv6:jsession", "OLD");
    await expect(getStatuses(["x"])).resolves.toEqual([]);
    expect(cache.get("cmsv6:jsession")).toBe("S2");
  });

  it("builds the HTTPS live link on port 16604", async () => {
    cache.set("cmsv6:jsession", "S3");
    expect(await liveHlsUrl("118202502855", 0)).toBe("https://fleet.lagaam.in:16604/hls/1_118202502855_0_1.m3u8?jsession=S3");
  });
  it("builds the Lagaam H5 player link with a 1-based channel index and auto-close", async () => {
    cache.set("cmsv6:jsession", "S4");
    const u = new URL(await livePlayerUrl("118202502855", 1));
    expect(u.origin + u.pathname).toBe("https://fleet.lagaam.in/808gps/open/player/video.html");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ devIdno: "118202502855", jsession: "S4", index: "2", stream: "1", close: "600" });
  });
  it("keeps the player auto-close between 30 s and 10 min", async () => {
    cache.set("cmsv6:jsession", "S6");
    expect(new URL(await livePlayerUrl("1", 0, 1, 120)).searchParams.get("close")).toBe("120");
    expect(new URL(await livePlayerUrl("1", 0, 1, 5)).searchParams.get("close")).toBe("30");
    expect(new URL(await livePlayerUrl("1", 0, 1, 99999)).searchParams.get("close")).toBe("600");
  });
  it("reads camera health when Lagaam sends devstaus as one object (not an array)", async () => {
    cache.set("cmsv6:jsession", "S7");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ result: 0, devstaus: { DevIDNO: "118202502855", ChanNum: 2, VideoLost: 2, Record: 1 } }))));
    const info = await getDeviceInfo("118202502855");
    expect(info).toMatchObject({ channelCount: 2, signal: [true, false], recording: [true, false] });
  });
  it("probes the HLS playlist and spots http-only video parts", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("#EXTM3U\n#EXTINF:2,\nhttp://fleet.lagaam.in:6604/hls/a.ts\n")));
    expect(await probeHls("https://x/y.m3u8")).toMatchObject({ status: 200, playlist: true, segments: 1, segmentScheme: "http" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    expect(await probeHls("https://x/y.m3u8")).toMatchObject({ status: 404, playlist: false, segments: 1 });
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    expect((await probeHls("https://x/y.m3u8")).status).toBe(0);
  });
  it("explains a snapshot timeout in plain words", async () => {
    cache.set("cmsv6:jsession", "S8");
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }));
    await expect(captureSnapshot("1", 0, 4, 40_000)).rejects.toThrow(/did not send the picture within 40 s/);
  });
  it("reports whether the recorder is online", async () => {
    cache.set("cmsv6:jsession", "S5");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ result: 0, status: [{ id: "1", ol: 0 }] }))));
    expect(await isRecorderOnline("1")).toBe(false);
  });
});

describe("recorder channels", () => {
  it("names channels from Lagaam cc/cn and fills gaps", () => {
    expect(parseChannels(4, "Cabin,,,Driver")).toEqual(["Cabin", "Channel 2", "Channel 3", "Driver"]);
    expect(parseChannels(undefined, "A,B")).toEqual(["A", "B"]);
    expect(parseChannels(2, "")).toEqual(["Channel 1", "Channel 2"]);
  });
  it("reads per-channel bits (bit 0 = CH1)", () => {
    expect(bitsToFlags(0b1001, 4)).toEqual([true, false, false, true]);
    expect(bitsToFlags(null, 2)).toEqual([false, false]);
  });
  it("parses getLoadDeviceInfo: VideoLost → signal, Record → recording, disk in 1/100 GB", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("login")) return new Response(JSON.stringify({ result: 0, jsession: "S" }));
      return new Response(JSON.stringify({ result: 0, devstaus: [{ DevIDNO: "118202502855", ChanNum: 4, VideoLost: 0b0110, Record: 0b1001, Version: "V1", DiskInfo: { AllVolume: 12800, LeftVolume: "3200" } }] }));
    }));
    const info = await getDeviceInfo("118202502855");
    expect(info).toMatchObject({ channelCount: 4, signal: [true, false, false, true], recording: [true, false, false, true], diskTotalGb: 128, diskFreeGb: 32, firmware: "V1" });
  });
  it("treats an offline recorder as no data, but a bad login as an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("login")) return new Response(JSON.stringify({ result: 0, jsession: "S" }));
      return new Response(JSON.stringify({ result: 32 }));
    }));
    await expect(getDeviceInfo("x")).resolves.toBeNull();
    cache.clear();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ result: 1 }))));
    await expect(getDeviceInfo("x")).rejects.toThrow(/password/);
  });
  it("shows UNKNOWN instead of a stale or offline health report", () => {
    const now = Date.parse("2026-12-05T08:00:00Z");
    const health = [{ signal: true, recording: true }, { signal: false, recording: false }];
    const fresh = buildRecorderChannels(["Cabin", "Driver"], health, "2026-12-05T07:55:00Z", true, now);
    expect(fresh.map((c) => c.state)).toEqual(["LIVE", "NO_SIGNAL"]);
    expect(fresh[0]).toMatchObject({ id: "CH1", name: "Cabin", recording: true });
    expect(buildRecorderChannels(["Cabin"], health, "2026-12-05T07:30:00Z", true, now).map((c) => c.state)).toEqual(["UNKNOWN", "UNKNOWN"]);
    expect(buildRecorderChannels(["Cabin"], health, "2026-12-05T07:59:00Z", false, now)[0].state).toBe("UNKNOWN");
    expect(buildRecorderChannels(null, null, null, null, now)).toEqual([]);
  });
});
describe("newlyLostChannels", () => {
  it("alerts only on the change from signal to no signal", () => {
    const on = { signal: true, recording: true };
    const off = { signal: false, recording: false };
    expect(newlyLostChannels([on, on], [on, off])).toEqual([1]);
    expect(newlyLostChannels([on, off], [on, off])).toEqual([]);
    expect(newlyLostChannels(null, [off, off])).toEqual([]);
  });
});
describe("listRecordings", () => {
  it("queries the recorder disk for the day and splits multi-channel files", async () => {
    let body = "";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: any) => {
      if (url.includes("login")) return new Response(JSON.stringify({ result: 0, jsession: "S" }));
      body = String(init?.body);
      return new Response(JSON.stringify({ result: 0, files: [
        { chn: 0, chnMask: 0, beg: 3600, end: 5400, len: 10485760, type: 0, file: "a.264" },
        { chn: 0, chnMask: 0b1001, beg: 7200, end: 7500, len: 2097152, type: 1, file: "b.264" },
      ] }));
    }));
    const r = await listRecordings("118202502855", "2026-12-05");
    expect(body).toContain("LOC=1");
    expect(body).toContain("YEAR=2026");
    expect(body).toContain("DAY=05");
    expect(body).toContain("CHN=-1");
    expect(r.map((x) => [x.channelIndex, x.startS, x.alarm])).toEqual([[0, 3600, false], [0, 7200, true], [3, 7200, true]]);
  });
});
