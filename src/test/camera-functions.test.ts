import { describe, expect, it } from "vitest";
import { CameraSettingsSchema, DEFAULT_FUNCTION, functionLabel, normalizeCameraFunctions } from "@/lib/mdvr/camera-functions";

describe("camera functions", () => {
  it("gives every recorder channel a setting, Off by default, and drops invalid stored values", () => {
    const f = normalizeCameraFunctions({ CH1: { face: true, headcount: true, intervalS: 60, crewAllowance: 1 }, CH2: { face: "yes" }, CH9: {} }, 4);
    expect(Object.keys(f)).toEqual(["CH1", "CH2", "CH3", "CH4"]);
    expect(f.CH1).toMatchObject({ face: true, headcount: true, crewAllowance: 1 });
    expect(f.CH2).toEqual(DEFAULT_FUNCTION);
    expect(functionLabel(f.CH1)).toBe("Face attendance + head count");
    expect(functionLabel(f.CH3)).toBe("Off");
  });
  it("accepts only listed intervals and sane limits", () => {
    const ok = { functions: { CH1: { face: false, headcount: true, intervalS: 120, crewAllowance: 2 } }, headcountTolerance: 2 };
    expect(CameraSettingsSchema.safeParse(ok).success).toBe(true);
    expect(CameraSettingsSchema.safeParse({ ...ok, functions: { CH1: { ...ok.functions.CH1, intervalS: 5 } } }).success).toBe(false);
    expect(CameraSettingsSchema.safeParse({ ...ok, functions: { CH0: ok.functions.CH1 } }).success).toBe(false);
    expect(CameraSettingsSchema.safeParse({ ...ok, headcountTolerance: 50 }).success).toBe(false);
  });
});
