import { beforeEach, describe, expect, it, vi } from "vitest";
import { chain } from "./helpers/supabase-chain";

process.env.BUS_DISPLAY_SECRET = "vitest-verify-bus-display-secret-0000000000";

const state: { row: any; updates: any[]; cache: Map<string, unknown>; learnLock: Set<string> } = { row: null, updates: [], cache: new Map(), learnLock: new Set() };

vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (table: string) => {
      const c = chain({ data: table === "bus_displays" ? state.row : null });
      return new Proxy(c, {
        get(target, prop) {
          if (prop === "update") return (values: any) => (state.updates.push(values), target);
          return (target as any)[prop];
        },
      });
    },
  },
}));
vi.mock("@/lib/redis", () => ({
  redis: {
    set: async (key: string) => {
      if (state.learnLock.has(key)) return null;
      state.learnLock.add(key);
      return "OK";
    },
  },
  cacheGet: async (k: string) => state.cache.get(k) ?? null,
  cacheSet: async (k: string, v: unknown) => (state.cache.set(k, v), true),
  cacheDel: async (k: string) => state.cache.delete(k),
}));
vi.mock("@vercel/functions", () => ({ waitUntil: (p: Promise<unknown>) => p }));

import { hasActiveDisplay, matchDisplayCode, recordDisplayScan } from "@/lib/bus-display/verify";
import { busKeyHex, displayToken } from "@/lib/bus-display/keys";

const NOW = 1_795_000_000_000;
const block = (ms: number) => Math.floor(ms / 2000);
const token = (keyVersion: number, b: number) => displayToken(busKeyHex(41, keyVersion), 41, b);

beforeEach(() => {
  state.row = { id: "d-1", key_version: 2, clock_offset_ms: 0, clock_anchor_offset_ms: 0, clock_anchor_at: new Date(NOW - 86_400_000).toISOString() };
  state.updates = [];
  state.cache.clear();
  state.learnLock.clear();
});

describe("matchDisplayCode", () => {
  it("accepts the active display's code within ±2 steps of its clock", async () => {
    expect(await matchDisplayCode("41", block(NOW), token(2, block(NOW)), NOW)).toMatchObject({ kind: "valid", busId: "41" });
    expect(await matchDisplayCode("41", block(NOW) - 2, token(2, block(NOW) - 2), NOW)).toMatchObject({ kind: "valid" });
    expect(await matchDisplayCode("41", block(NOW) + 2, token(2, block(NOW) + 2), NOW)).toMatchObject({ kind: "valid" });
    expect(await matchDisplayCode("41", block(NOW) - 3, token(2, block(NOW) - 3), NOW)).toMatchObject({ kind: "expired" });
    expect(await matchDisplayCode("41", block(NOW) + 3, token(2, block(NOW) + 3), NOW)).toMatchObject({ kind: "expired" });
  });

  it("follows the measured clock offset", async () => {
    state.row.clock_offset_ms = 30_000;
    const b = block(NOW + 30_000);
    expect(await matchDisplayCode("41", b, token(2, b), NOW)).toMatchObject({ kind: "valid" });
    expect(await matchDisplayCode("41", block(NOW), token(2, block(NOW)), NOW)).toMatchObject({ kind: "expired" });
  });

  it("refuses an older key version, another bus, a missing display and a missing secret", async () => {
    expect(await matchDisplayCode("41", block(NOW), token(1, block(NOW)), NOW)).toEqual({ kind: "none" });
    expect(await matchDisplayCode("42", block(NOW), token(2, block(NOW)), NOW)).toEqual({ kind: "none" });
    state.row = null;
    state.cache.clear();
    expect(await matchDisplayCode("41", block(NOW), token(2, block(NOW)), NOW)).toEqual({ kind: "none" });
    expect(await hasActiveDisplay(41)).toBe(false);
    const saved = process.env.BUS_DISPLAY_SECRET;
    delete process.env.BUS_DISPLAY_SECRET;
    expect(await matchDisplayCode("41", block(NOW), "0".repeat(16), NOW)).toEqual({ kind: "none" });
    process.env.BUS_DISPLAY_SECRET = saved;
  });

  it("caches the active display (one query per minute)", async () => {
    await matchDisplayCode("41", block(NOW), token(2, block(NOW)), NOW);
    expect(state.cache.get("bus-display:active:41")).toMatchObject({ id: "d-1", keyVersion: 2 });
    expect(await hasActiveDisplay(41)).toBe(true);
  });
});

describe("recordDisplayScan", () => {
  it("updates the last scan and nudges the offset within the drift limit, once a minute", async () => {
    const b = block(NOW) - 2; // the code seen is 3 s behind the server clock
    const m = await matchDisplayCode("41", b, token(2, b), NOW);
    if (m.kind !== "valid") throw new Error("expected a match");
    recordDisplayScan(m, NOW);
    await new Promise((r) => setTimeout(r, 0));
    recordDisplayScan(m, NOW);
    await new Promise((r) => setTimeout(r, 0));
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].clock_offset_ms).toBe(-300); // 10 % of the way to -3000 ms
    expect(state.updates[0].last_scan_at).toBe(new Date(NOW).toISOString());
  });
});
