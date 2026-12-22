import { describe, expect, it } from "vitest";
import {
  MdvrAlarmPatchSchema,
  SeatAlertPatchSchema,
  SeatCalibrationSchema,
  nextSeatStreak,
  objectLabelText,
  seatOrder,
  summarizeSeats,
} from "@/lib/mdvr/seat-check-rules";
import { normalizeCameraFunctions, functionLabel } from "@/lib/mdvr/camera-functions";
const s = (
  code: string,
  score: number | null,
  extra: Partial<{ hidden: boolean; far: boolean; kind: "person" | "object" | "hidden" | "empty"; object_label: string | null }> = {}
) => ({
  code,
  score,
  change: 0,
  head: extra.kind === "person",
  hidden: Boolean(extra.hidden),
  far: Boolean(extra.far),
  kind: extra.kind,
  object_label: extra.object_label ?? null,
});
describe("seat check rules", () => {
  it("taken = score ≥ 0.7 and not hidden (including far rows); unmarked = taken with nobody boarded on it", () => {
    const out = summarizeSeats([s("1A", 0.95), s("1B", 0.69), s("2C", 0.8), s("3A", null, { hidden: true }), s("6B", 0.99, { far: true })], new Set(["1A"]));
    expect(out.occupied).toEqual(["1A", "2C", "6B"]);
    expect(out.unmarked).toEqual(["2C", "6B"]);
    expect(out.hidden).toEqual(["3A"]);
    expect(out.far).toEqual([]);
  });
  it("orders seats by row, then letter", () => {
    expect(["10A", "2C", "2A", "8M"].sort(seatOrder)).toEqual(["2A", "2C", "8M", "10A"]);
  });
  it("warns only after 2 checks in a row", () => {
    expect(nextSeatStreak(0, true)).toBe(1);
    expect(nextSeatStreak(1, true)).toBe(2);
    expect(nextSeatStreak(1, false)).toBe(0);
  });
  it("validates seat boxes", () => {
    expect(SeatCalibrationSchema.safeParse({ seats: { "1A": [0.1, 0.5, 0.2, 0.9] }, cabin: null, width: 720, height: 576 }).success).toBe(true);
    expect(SeatCalibrationSchema.safeParse({ seats: { "1A": [0.3, 0.5, 0.2, 0.9] }, cabin: null, width: 720, height: 576 }).success).toBe(false);
    expect(SeatCalibrationSchema.safeParse({ seats: {}, cabin: null, width: 720, height: 576 }).success).toBe(false);
  });
  it("old camera settings without the seat check switch read as off", () => {
    const f = normalizeCameraFunctions({ CH1: { face: true, headcount: true, intervalS: 60, crewAllowance: 1 } }, 1);
    expect(f.CH1.seats).toBe(false);
    expect(functionLabel({ ...f.CH1, seats: true })).toBe("Face attendance + head count + seat check");
  });
  it("separates non-human object seats from unmarked human riders", () => {
    const out = summarizeSeats(
      [
        s("1A", 0.9, { kind: "person" }),
        s("2C", 0.45, { kind: "object", object_label: "backpack" }),
        s("3A", 0.5, { kind: "object" }),
        s("4A", 0.2, { kind: "empty" }),
      ],
      new Set()
    );
    expect(out.occupied).toEqual(["1A"]);
    expect(out.unmarked).toEqual(["1A"]);
    expect(out.objectSeats).toEqual(["2C", "3A"]);
    expect(out.objectLabels).toEqual({ "2C": "backpack", "3A": "non_human_object" });
    expect(objectLabelText("backpack")).toBe("Backpack");
    expect(objectLabelText("non_human_object")).toBe("Non-human object");
  });
  it("validates seat-alert and mdvr-alarm resolution patches", () => {
    expect(SeatAlertPatchSchema.safeParse({ status: "RESOLVED", resolutionKind: "NON_HUMAN_OBJECT", resolutionNotes: "Backpack" }).success).toBe(true);
    expect(SeatAlertPatchSchema.safeParse({ status: "RESOLVED", resolutionKind: "BOGUS" }).success).toBe(false);
    expect(MdvrAlarmPatchSchema.safeParse({ status: "ACKNOWLEDGED" }).success).toBe(true);
    expect(MdvrAlarmPatchSchema.safeParse({ status: "RESOLVED", resolutionKind: "HARDWARE_ISSUE" }).success).toBe(true);
  });
});
