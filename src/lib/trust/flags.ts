import { db } from "@/lib/supabaseClient";
import type { Json } from "@/lib/database.types";
import { campusOfStudent } from "@/lib/settings/campus-of";
import { trustSettingsFor, type TrustKind } from "./settings";
import { checkContactDrop } from "./notify";
/**
 * Boarding-lock incidents (`student_boarding_flags`, docs/STUDENT_TRUST.md). Server-only.
 * One incident per kind per trip: unique (student_id, kind, booking_id); without a booking, one per kind per student
 * per 10 minutes (checked here). Points are copied from the campus settings when the incident is written.
 */

export const NO_BOOKING_DEDUPE_MS = 10 * 60_000;

export type TrustReviewStatus = "CHECKED" | "EXCUSED" | "CONFIRMED";

export interface AddFlagInput {
  studentId: string;
  kind: TrustKind;
  busId?: number | null;
  bookingId?: string | null;
  details?: Record<string, unknown>;
  campusId?: string | null;
  /**
   * When the incident already exists for this trip, add 1 to `details.count` (first write counts 1) and merge the new
   * details in (`firstTapAt` keeps its first value). Points and review status do not change.
   */
  bump?: boolean;
}

type Existing = { id: string; details: Json };

async function findExisting(input: AddFlagInput, nowMs: number): Promise<Existing | null> {
  let q = db.from("student_boarding_flags").select("id, details").eq("student_id", input.studentId).eq("kind", input.kind);
  q = input.bookingId ? q.eq("booking_id", input.bookingId) : q.is("booking_id", null).gte("created_at", new Date(nowMs - NO_BOOKING_DEDUPE_MS).toISOString());
  const { data, error } = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(error.code || error.message);
  return data ?? null;
}

function bumpedDetails(old: Json, add: Record<string, unknown> | undefined): Record<string, unknown> {
  const prev = old && typeof old === "object" && !Array.isArray(old) ? (old as Record<string, unknown>) : {};
  const count = (Number(prev.count) > 0 ? Number(prev.count) : 1) + 1;
  return { ...prev, ...(add || {}), ...(prev.firstTapAt != null ? { firstTapAt: prev.firstTapAt } : {}), count };
}

async function bump(row: Existing, input: AddFlagInput): Promise<void> {
  const { error } = await db.from("student_boarding_flags").update({ details: bumpedDetails(row.details, input.details) as NonNullable<Json> }).eq("id", row.id);
  if (error) console.warn("[trust] bump failed:", error.code || error.message);
}

/**
 * Record an incident. Best effort: never throws, returns null on any error (boarding results never depend on it).
 * `created` is false when the incident already existed (deduped; bumped when `bump` is set).
 */
export async function addFlag(input: AddFlagInput, nowMs: number = Date.now()): Promise<{ id: string; created: boolean } | null> {
  try {
    if (!input?.studentId) return null;
    const campusId = input.campusId !== undefined && input.campusId !== null ? input.campusId : await campusOfStudent(input.studentId);
    const existing = await findExisting(input, nowMs);
    if (existing) {
      if (input.bump) await bump(existing, input);
      return { id: existing.id, created: false };
    }
    const settings = await trustSettingsFor(campusId);
    const details = { ...(input.details || {}), ...(input.bump ? { count: 1 } : {}) };
    const { data, error } = await db
      .from("student_boarding_flags")
      .insert({
        student_id: input.studentId,
        campus_id: campusId,
        bus_id: input.busId ?? null,
        booking_id: input.bookingId ?? null,
        kind: input.kind,
        points: settings.points[input.kind],
        details: details as NonNullable<Json>,
        created_at: new Date(nowMs).toISOString(),
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") {
        // Another request wrote it first (same trip): treat as existing.
        const again = await findExisting(input, nowMs);
        if (again && input.bump) await bump(again, input);
        return again ? { id: again.id, created: false } : null;
      }
      console.warn("[trust] add flag failed:", error.code || error.message);
      return null;
    }
    await checkContactDrop(input.studentId, campusId);
    return { id: data.id, created: true };
  } catch (e) {
    console.warn("[trust] add flag failed:", (e as Error)?.message);
    return null;
  }
}

/**
 * Staff review (CHECKED by the conductor; EXCUSED / CONFIRMED by the transport office). Returns the flag's student and
 * campus, or null when the flag does not exist or the write failed. Callers write the audit row.
 */
export async function reviewFlag(
  flagId: string,
  status: TrustReviewStatus,
  by: string,
  note?: string
): Promise<{ id: string; studentId: string; campusId: string | null; reviewStatus: TrustReviewStatus } | null> {
  const { data, error } = await db
    .from("student_boarding_flags")
    .update({ review_status: status, reviewed_by: by || null, reviewed_at: new Date().toISOString(), ...(note !== undefined ? { note } : {}) })
    .eq("id", flagId)
    .select("id, student_id, campus_id")
    .maybeSingle();
  if (error) {
    console.warn("[trust] review failed:", error.code || error.message);
    return null;
  }
  if (!data) return null;
  // EXCUSED gives points back: clears the "notified" mark when the score is back above the contact line.
  if (status === "EXCUSED") await checkContactDrop(data.student_id, data.campus_id);
  return { id: data.id, studentId: data.student_id, campusId: data.campus_id, reviewStatus: status };
}
