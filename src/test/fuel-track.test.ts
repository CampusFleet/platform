import { describe, expect, it } from "vitest";
import { detectFuelEvents, shouldStoreReading, type FuelSample, type FuelTrack } from "@/lib/fuel/track";

const T0 = Date.parse("2027-01-10T08:00:00Z");
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const sample = (min: number, fuelL: number | null, extra: Partial<FuelSample> = {}): FuelSample => ({
  at: at(min),
  fuelL,
  odometerKm: 1000,
  engineOn: true,
  speedKmh: 0,
  latitude: 29.2,
  longitude: 79.5,
  ...extra,
});
/** Feed samples one per poll; returns every event seen (latest version per kind+at). */
function run(samples: FuelSample[], alarmsAt: Record<number, { type: number; at: string }[]> = {}) {
  let track: FuelTrack | null = null;
  const seen = new Map<string, any>();
  samples.forEach((s, i) => {
    const r = detectFuelEvents(track, s, (alarmsAt[i] ?? []).map((a) => ({ ...a, latitude: null, longitude: null })));
    track = r.track;
    for (const e of r.events) seen.set(`${e.kind}|${e.at}`, e);
  });
  return Array.from(seen.values());
}

describe("write a reading only on change", () => {
  const last = { at: at(0), fuelL: 100, odometerKm: 1000, engineOn: true };
  it("first reading, and nothing at all", () => {
    expect(shouldStoreReading(null, last)).toBe(true);
    expect(shouldStoreReading(null, { at: at(1), fuelL: null, odometerKm: null, engineOn: null })).toBe(false);
  });
  it("small changes are skipped", () => {
    expect(shouldStoreReading(last, { ...last, at: at(1), fuelL: 99.7, odometerKm: 1000.6 })).toBe(false);
  });
  it("fuel ≥ 0.5 L, odometer ≥ 1 km, engine change or 15 min are stored", () => {
    expect(shouldStoreReading(last, { ...last, at: at(1), fuelL: 99.5 })).toBe(true);
    expect(shouldStoreReading(last, { ...last, at: at(1), odometerKm: 1001 })).toBe(true);
    expect(shouldStoreReading(last, { ...last, at: at(1), engineOn: false })).toBe(true);
    expect(shouldStoreReading(last, { ...last, at: at(15) })).toBe(true);
    expect(shouldStoreReading(last, { ...last, at: at(14) })).toBe(false);
  });
  it("a sensor appearing or going away is stored", () => {
    expect(shouldStoreReading(last, { ...last, at: at(1), fuelL: null })).toBe(true);
  });
});

describe("detectFuelEvents", () => {
  it("refuel at a pump: rising over several polls is one event that grows", () => {
    const ev = run([sample(0, 40, { speedKmh: 20 }), sample(1, 40), sample(2, 43), sample(3, 50), sample(4, 70), sample(5, 95), sample(6, 95)]);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ kind: "REFUEL", at: at(1), litres: 55, fuelBefore: 40, fuelAfter: 95, source: "LEVEL" });
  });
  it("theft: a fall over 5 L within 10 minutes while stopped with the engine off", () => {
    const ev = run([sample(0, 80, { engineOn: false }), sample(1, 80, { engineOn: false }), sample(4, 72, { engineOn: false }), sample(6, 60, { engineOn: false })]);
    expect(ev).toEqual([expect.objectContaining({ kind: "DROP", at: at(0), litres: 20, fuelBefore: 80, fuelAfter: 60 })]);
  });
  it("normal driving consumption is not an event", () => {
    const samples = Array.from({ length: 120 }, (_, i) => sample(i, 100 - i * 0.12, { speedKmh: 35, odometerKm: 1000 + i * 0.6 }));
    expect(run(samples)).toEqual([]);
  });
  it("slosh while moving is ignored", () => {
    const levels = [100, 93, 104, 92, 101, 94];
    expect(run(levels.map((l, i) => sample(i, l, { speedKmh: 30 })))).toEqual([]);
  });
  it("sensor jitter while stopped stays under 5 L", () => {
    const levels = [60, 62, 58.5, 61, 59, 63];
    expect(run(levels.map((l, i) => sample(i, l)))).toEqual([]);
  });
  it("a slow fall over more than 10 minutes while idling is not a drop", () => {
    const samples = Array.from({ length: 31 }, (_, i) => sample(i, 70 - i * 0.25));
    expect(run(samples)).toEqual([]);
  });
  it("recorder off overnight: level fell 30 L and the bus did not move → DROP at the last reading", () => {
    const ev = run([sample(0, 90, { engineOn: false }), sample(600, 60, { engineOn: true, odometerKm: 1000.2 })]);
    expect(ev).toEqual([expect.objectContaining({ kind: "DROP", at: at(0), litres: 30 })]);
  });
  it("recorder off but the bus drove: no event across the gap", () => {
    expect(run([sample(0, 90), sample(120, 70, { odometerKm: 1060 })])).toEqual([]);
  });
  it("alarm 46 merges with the level refuel; alarm 47 alone is a DROP without litres", () => {
    const ev = run([sample(0, 30), sample(1, 30), sample(2, 50)], { 2: [{ type: 46, at: at(2) }] });
    expect(ev).toEqual([expect.objectContaining({ kind: "REFUEL", litres: 20, source: "ALARM" })]);
    const drop = run([sample(0, 50, { speedKmh: 40 })], { 0: [{ type: 47, at: at(0) }] });
    expect(drop).toEqual([expect.objectContaining({ kind: "DROP", litres: null, source: "ALARM" })]);
    expect(run([sample(0, 50)], { 0: [{ type: 18, at: at(0) }] })).toEqual([]);
  });
  it("no fuel sensor: never an event from the level", () => {
    expect(run([sample(0, null), sample(1, null), sample(2, null)])).toEqual([]);
  });
});
