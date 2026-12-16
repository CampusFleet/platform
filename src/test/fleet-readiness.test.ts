import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {}, supabaseAdmin: {} }));
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(), cacheSet: vi.fn() }));
import { readinessOf } from "@/lib/fleet/readiness-watch";
import type { DayStep } from "@/lib/fleet/bus-day";

const steps: DayStep[] = [
  { kind: "EMPTY", from: "campus:c1", to: "depot:hld", start: 360, end: 410 },
  { kind: "RUN", from: "depot:hld", to: "campus:c1", start: 435, end: 510 },
];
describe("is the bus in place for its next run?", () => {
  it("ready when inside the start area", () => {
    expect(readinessOf({ insidePlaces: ["depot:hld"], planSteps: steps, from: "depot:hld", now: 420, start: 435, gpsFresh: true })).toBeNull();
  });
  it("not a problem yet while the plan has it driving there", () => {
    expect(readinessOf({ insidePlaces: [], planSteps: steps, from: "depot:hld", now: 380, start: 435, gpsFresh: true })).toBeNull();
  });
  it("not there after its planned arrival", () => {
    expect(readinessOf({ insidePlaces: ["campus:c1"], planSteps: steps, from: "depot:hld", now: 420, start: 435, gpsFresh: true })).toBe("NOT_THERE");
  });
  it("no recent GPS", () => {
    expect(readinessOf({ insidePlaces: [], planSteps: null, from: "depot:hld", now: 420, start: 435, gpsFresh: false })).toBe("NO_GPS");
  });
});
