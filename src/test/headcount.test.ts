import { describe, expect, it } from "vitest";
import { STREAK, isOver, nextStreak, roundCount } from "@/lib/mdvr/headcount";

describe("head count rules", () => {
  it("uses the highest camera count minus crew, never the sum", () => {
    expect(roundCount([{ people: 12, crewAllowance: 0 }, { people: 9, crewAllowance: 1 }])).toBe(12);
    expect(roundCount([{ people: 1, crewAllowance: 2 }])).toBe(0);
  });
  it("is over only above boarded + tolerance", () => {
    expect(isOver(12, 10, 2)).toBe(false);
    expect(isOver(13, 10, 2)).toBe(true);
  });
  it("alerts only after STREAK rounds in a row", () => {
    let s = 0;
    for (const over of [true, true, false, true, true, true]) s = nextStreak(s, over);
    expect(s).toBe(3);
    expect(s >= STREAK).toBe(true);
  });
});
