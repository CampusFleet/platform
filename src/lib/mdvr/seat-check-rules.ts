import { z } from "zod";
import type { SeatScore } from "@/lib/face/client";
/**
 * Camera seat check: pure rules (client-safe).
 *
 * A seat counts as taken when the face service scores it 0.7 or more and it is not hidden behind someone nearer
 * the camera (all marked rows are scored, including far rows). "Unmarked" = taken but nobody is marked boarded on that seat.
 * A warning goes out only after 2 checks in a row (someone walking past is not a rider), then the same seat is
 * quiet for 15 minutes.
 */
export const SEAT_TAKEN = 0.7;
export const SEAT_STREAK = 2;
export const SEAT_QUIET_S = 15 * 60;
/** Seat check every 2 minutes while a trip is in progress (≈180 KB of the bus SIM each time). */
export const SEAT_CHECK_EVERY_S = 120;
/** Collect an empty-bus reference at most every 3 hours, keep the newest this many (light changes over the day). */
export const REFERENCE_EVERY_S = 3 * 3600;
export const MAX_REFERENCES = 12;
const Box = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]).refine((b) => b[2] > b[0] && b[3] > b[1], "Box must have width and height");
export const SeatCalibrationSchema = z.object({
  seats: z.record(z.string().regex(/^\d{1,2}[A-Z]$/), Box).refine((s) => Object.keys(s).length >= 1 && Object.keys(s).length <= 120, "Mark 1-120 seats"),
  cabin: Box.nullable(),
  width: z.number().int().min(160).max(4096),
  height: z.number().int().min(120).max(4096),
});
export type SeatCalibration = z.infer<typeof SeatCalibrationSchema>;
export interface SeatSummary {
  occupied: string[];
  hidden: string[];
  far: string[];
  /** Taken by a human (or score >= 0.7) with nobody marked boarded there. */
  unmarked: string[];
  /** Seats showing a bag / non-human object with no matched human head. */
  objectSeats: string[];
  /** Map of seat code -> object label (e.g. "backpack", "non_human_object"). */
  objectLabels: Record<string, string>;
}
export const ALERT_STATUSES = ["OPEN", "ACKNOWLEDGED", "RESOLVED"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];
export const SEAT_ALERT_RESOLUTION_KINDS = [
  "STUDENT_BOARDED",
  "NON_HUMAN_OBJECT",
  "FALSE_ALARM",
  "CAMERA_ISSUE",
  "OTHER",
] as const;
export type SeatAlertResolutionKind = (typeof SEAT_ALERT_RESOLUTION_KINDS)[number];
export const MDVR_ALARM_RESOLUTION_KINDS = [
  "ACKNOWLEDGED_ISSUE",
  "NON_HUMAN_OR_NOISE",
  "FALSE_ALARM",
  "HARDWARE_ISSUE",
  "OTHER",
] as const;
export type MdvrAlarmResolutionKind = (typeof MDVR_ALARM_RESOLUTION_KINDS)[number];
export const SeatAlertPatchSchema = z.object({
  status: z.enum(ALERT_STATUSES),
  resolutionKind: z.enum(SEAT_ALERT_RESOLUTION_KINDS).optional(),
  resolutionNotes: z.string().trim().max(500).optional(),
});
export const MdvrAlarmPatchSchema = z.object({
  status: z.enum(ALERT_STATUSES),
  resolutionKind: z.enum(MDVR_ALARM_RESOLUTION_KINDS).optional(),
  resolutionNotes: z.string().trim().max(500).optional(),
});
export function objectLabelText(label?: string | null): string {
  switch (label) {
    case "backpack":
      return "Backpack";
    case "handbag":
      return "Handbag";
    case "suitcase":
      return "Suitcase";
    case "non_human_object":
    default:
      return "Non-human object";
  }
}
export function summarizeSeats(seats: SeatScore[], boardedSeats: Set<string>): SeatSummary {
  const out: SeatSummary = { occupied: [], hidden: [], far: [], unmarked: [], objectSeats: [], objectLabels: {} };
  for (const s of seats) {
    if (s.hidden || s.score == null) out.hidden.push(s.code);
    else if (s.kind === "object") {
      out.objectSeats.push(s.code);
      out.objectLabels[s.code] = s.object_label || "non_human_object";
    } else if (s.score >= SEAT_TAKEN) {
      out.occupied.push(s.code);
      if (!boardedSeats.has(s.code)) out.unmarked.push(s.code);
    }
  }
  out.occupied.sort(seatOrder);
  out.hidden.sort(seatOrder);
  out.far.sort(seatOrder);
  out.unmarked.sort(seatOrder);
  out.objectSeats.sort(seatOrder);
  return out;
}
/** "2C" < "10A": row number first, then letter. */
export function seatOrder(a: string, b: string) {
  return parseInt(a, 10) - parseInt(b, 10) || a.localeCompare(b);
}
/** Next streak count for one seat: +1 while unmarked, back to 0 as soon as it is not. */
export const nextSeatStreak = (prev: number, unmarked: boolean) => (unmarked ? prev + 1 : 0);
