import { z } from "zod";

/**
 * What each recorder camera is used for (set by transport admins per bus, no code change):
 * face = match faces against the trip's booked students; headcount = count people and alert when the count is
 * higher than boarded students. Both run only while the bus has a trip in progress and the recorder is online
 * (runner: Phase B, docs/PLAN.md). Pure module: safe for client and server.
 */
export interface CameraFunction {
  face: boolean;
  headcount: boolean;
  /** Seconds between snapshots while active (each snapshot ≈ 100–200 KB of the bus SIM's data). */
  intervalS: number;
  /** People expected in view who are not riders (driver, conductor). */
  crewAllowance: number;
}
export type CameraFunctions = Record<string, CameraFunction>;

export const INTERVAL_CHOICES = [30, 60, 120, 300] as const;
export const DEFAULT_FUNCTION: CameraFunction = { face: false, headcount: false, intervalS: 60, crewAllowance: 0 };
export const DEFAULT_HEADCOUNT_TOLERANCE = 2;

const ChannelKey = z.string().regex(/^CH([1-9]|1[0-6])$/);
export const CameraFunctionSchema = z.object({
  face: z.boolean(),
  headcount: z.boolean(),
  intervalS: z.number().int().refine((n) => (INTERVAL_CHOICES as readonly number[]).includes(n), "Pick a listed interval."),
  crewAllowance: z.number().int().min(0).max(3),
});
export const CameraSettingsSchema = z.object({
  functions: z.record(ChannelKey, CameraFunctionSchema),
  headcountTolerance: z.number().int().min(0).max(10),
});
export type CameraSettings = z.infer<typeof CameraSettingsSchema>;

/** Stored JSON → one entry per channel the recorder has (unknown/invalid values fall back to Off). */
export function normalizeCameraFunctions(raw: unknown, channelCount: number): CameraFunctions {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: CameraFunctions = {};
  for (let i = 1; i <= channelCount; i++) {
    const parsed = CameraFunctionSchema.safeParse(src[`CH${i}`]);
    out[`CH${i}`] = parsed.success ? parsed.data : { ...DEFAULT_FUNCTION };
  }
  return out;
}

export const functionLabel = (f: CameraFunction) =>
  f.face && f.headcount ? "Face attendance + head count" : f.face ? "Face attendance" : f.headcount ? "Head count" : "Off";
