import { z } from "zod";
import { db, supabaseAdmin } from "@/lib/supabaseClient";
import { campusOfStudent } from "@/lib/settings/campus-of";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { getCampusScope, scopeAllows } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { TRUST_KINDS, TRUST_LIMITS, forgetTrustSettings, trustSettingsFor, type TrustKind, type TrustSettings } from "./settings";
import { bandOf, campusScores, studentScore, type TrustBand, type TrustStudentRow } from "./score";
import { reviewFlag } from "./flags";

/**
 * Staff screens of the student trust score (docs/STUDENT_TRUST.md "API"): the list, one student's incidents, the
 * "Contacted" review and the campus settings. Server-only. Campus scoping: transport manager / admin see their own
 * campus; super admin reads every campus (writes are refused by the API rules and here).
 */

type Session = { userId: string; role: string; fullName?: string; email?: string };
export type TrustFailure = { ok: false; status: number; code: string; error: string };
const fail = (status: number, code: string, error: string): TrustFailure => ({ ok: false, status, code, error });

export const TRUST_READ_ROLES = ["transport_manager", "transport_admin", "super_admin"] as const;
export const TRUST_WRITE_ROLES = ["transport_manager", "transport_admin"] as const;
export const canReadTrust = (role: string | null | undefined) => (TRUST_READ_ROLES as readonly string[]).includes(String(role));
export const canReviewTrust = (role: string | null | undefined) => (TRUST_WRITE_ROLES as readonly string[]).includes(String(role));

export interface TrustFlagView {
  id: string;
  kind: TrustKind | string;
  points: number;
  createdAt: string;
  busNumber: string | null;
  details: Record<string, unknown>;
  reviewStatus: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
}

// ── List ──

export const listQuery = z.object({
  band: z.enum(["good", "watch", "contact"]).optional(),
  q: z.string().trim().max(80).optional(),
  campusId: z.string().trim().max(64).optional(),
});

/** Name, student ID or phone contains the search text (case-insensitive). */
export function matchesQuery(row: TrustStudentRow, q: string | undefined): boolean {
  const s = (q || "").trim().toLowerCase();
  if (!s) return true;
  return [row.fullName, row.studentIdCode, row.phone].some((v) => (v || "").toLowerCase().includes(s));
}

const byScore = (a: TrustStudentRow, b: TrustStudentRow) =>
  a.score - b.score || (Date.parse(b.lastIncidentAt ?? "") || 0) - (Date.parse(a.lastIncidentAt ?? "") || 0);

export async function listTrustStudents(
  session: Session,
  query: z.infer<typeof listQuery>
): Promise<{ ok: true; settings: TrustSettings; students: TrustStudentRow[] } | TrustFailure> {
  const scope = await getCampusScope(session);
  let campusIds: string[];
  let settingsCampus: string | null;
  if (scope.all) {
    if (query.campusId) {
      if (!isSafeId(query.campusId)) return fail(400, "BAD_REQUEST", "Unknown campus.");
      campusIds = [query.campusId];
      settingsCampus = query.campusId;
    } else {
      const { data } = await db.from("campuses").select("id");
      campusIds = ((data || []) as { id: string }[]).map((c) => String(c.id));
      settingsCampus = null;
    }
  } else {
    const own = scope.campusIds[0];
    if (!own) return fail(403, "NO_CAMPUS", "Your account has no campus yet.");
    campusIds = [own];
    settingsCampus = own;
  }
  const settings = await trustSettingsFor(settingsCampus);
  const lists = await Promise.all(campusIds.map((id) => campusScores(id)));
  const students = lists
    .flat()
    .filter((r) => !query.band || r.band === query.band)
    .filter((r) => matchesQuery(r, query.q))
    .sort(byScore);
  return { ok: true, settings, students };
}

// ── One student ──

async function studentInScope(session: Session, studentId: string): Promise<string | null | false> {
  const campusId = await campusOfStudent(studentId);
  const scope = await getCampusScope(session);
  if (scope.all) return campusId;
  return campusId && scopeAllows(scope, campusId) ? campusId : false;
}

const asDetails = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function trustStudentDetail(
  session: Session,
  studentId: string
): Promise<{ ok: true; student: TrustStudentRow; flags: TrustFlagView[]; settings: TrustSettings } | TrustFailure> {
  if (!isSafeId(studentId)) return fail(404, "NOT_FOUND", "Student not found.");
  const inScope = await studentInScope(session, studentId);
  if (inScope === false) return fail(404, "NOT_FOUND", "Student not found.");
  const { data: st } = await db.from("students").select("id, user_id, full_name, student_id_code").eq("id", studentId).maybeSingle();
  if (!st) return fail(404, "NOT_FOUND", "Student not found.");

  const [score, flagsRes, userRes] = await Promise.all([
    studentScore(studentId),
    db
      .from("student_boarding_flags")
      .select("id, kind, points, created_at, bus_id, details, review_status, reviewed_by, reviewed_at, note")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false })
      .limit(100),
    st.user_id ? db.from("users").select("id, phone, photo_url, full_name").eq("id", st.user_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  if (flagsRes.error) throw new Error(`trust flags read failed: ${flagsRes.error.code || flagsRes.error.message}`);
  const flags = flagsRes.data || [];
  const busIds = Array.from(new Set(flags.map((f) => f.bus_id).filter((b): b is number => b != null)));
  const reviewerIds = Array.from(new Set(flags.map((f) => f.reviewed_by).filter((u): u is string => Boolean(u))));
  const [{ data: buses }, { data: reviewers }] = await Promise.all([
    busIds.length ? db.from("buses").select("id, bus_number").in("id", busIds) : Promise.resolve({ data: [] as { id: number; bus_number: number }[] }),
    reviewerIds.length ? db.from("users").select("id, full_name").in("id", reviewerIds) : Promise.resolve({ data: [] as { id: string; full_name: string | null }[] }),
  ]);
  const busNumber = new Map((buses || []).map((b) => [b.id, String(b.bus_number)]));
  const reviewerName = new Map((reviewers || []).map((u) => [u.id, u.full_name]));
  const user = userRes.data as { phone: string | null; photo_url: string | null; full_name: string | null } | null;
  const latestBus = flags.find((f) => f.bus_id != null)?.bus_id;

  const student: TrustStudentRow = {
    studentId,
    fullName: st.full_name ?? user?.full_name ?? null,
    studentIdCode: st.student_id_code ?? null,
    phone: user?.phone ?? null,
    photoUrl: user?.photo_url ?? null,
    busNumber: latestBus != null ? busNumber.get(latestBus) ?? null : null,
    score: score.score,
    band: score.band,
    openCount: score.openCount,
    lastIncidentAt: score.lastIncidentAt,
  };
  return {
    ok: true,
    student,
    settings: score.settings,
    flags: flags.map((f) => ({
      id: f.id,
      kind: f.kind,
      points: f.points,
      createdAt: f.created_at,
      busNumber: f.bus_id != null ? busNumber.get(f.bus_id) ?? null : null,
      details: asDetails(f.details),
      reviewStatus: f.review_status,
      reviewedBy: f.reviewed_by ? reviewerName.get(f.reviewed_by) || "Staff" : null,
      reviewedAt: f.reviewed_at,
      note: f.note,
    })),
  };
}

// ── "Contacted" review ──

export const reviewInput = z
  .object({
    status: z.enum(["EXCUSED", "CONFIRMED"]),
    note: z.string().trim().min(1).max(500),
  })
  .strict();

export async function reviewTrustFlag(
  session: Session,
  flagId: string,
  input: z.infer<typeof reviewInput>
): Promise<{ ok: true; score: number; band: TrustBand } | TrustFailure> {
  if (!canReviewTrust(session.role)) return fail(403, "FORBIDDEN", "Only a transport manager or transport admin can review incidents.");
  if (!isSafeId(flagId)) return fail(404, "NOT_FOUND", "Incident not found.");
  const { data: flag } = await db
    .from("student_boarding_flags")
    .select("id, student_id, campus_id, kind, review_status")
    .eq("id", flagId)
    .maybeSingle();
  if (!flag) return fail(404, "NOT_FOUND", "Incident not found.");
  const campusId = flag.campus_id ?? (await campusOfStudent(flag.student_id));
  const scope = await getCampusScope(session);
  if (!scope.all && !(campusId && scopeAllows(scope, campusId))) return fail(404, "NOT_FOUND", "Incident not found.");

  const reviewed = await reviewFlag(flag.id, input.status, session.userId, input.note);
  if (!reviewed) return fail(500, "FAILED", "Could not save the review. Try again.");
  const after = await studentScore(flag.student_id);
  await writeAudit(actorFromSession(session), {
    action: "TRUST_FLAG_REVIEWED",
    entity: "StudentBoardingFlag",
    entityId: flag.id,
    reason: `${flag.kind} marked ${input.status} for student ${flag.student_id}: ${input.note}`,
    oldValue: { reviewStatus: flag.review_status },
    newValue: { reviewStatus: input.status, score: after.score, band: after.band },
  });
  return { ok: true, score: after.score, band: bandOf(after.score, after.settings) };
}

// ── Settings (transport_settings.trust_score of the admin's campus) ──

const int = (min: number, max: number) => z.number().int().min(min).max(max);
export const trustSettingsInput = z
  .object({
    windowDays: int(TRUST_LIMITS.windowDays.min, TRUST_LIMITS.windowDays.max),
    watchBelow: int(1, TRUST_LIMITS.threshold.max),
    contactBelow: int(1, TRUST_LIMITS.threshold.max),
    points: z
      .object(Object.fromEntries(TRUST_KINDS.map((k) => [k, int(TRUST_LIMITS.points.min, TRUST_LIMITS.points.max)])) as Record<TrustKind, z.ZodNumber>)
      .strict(),
  })
  .strict()
  .refine((v) => v.contactBelow < v.watchBelow, { message: "Contact must be below Watch.", path: ["contactBelow"] });

/** The campus whose settings the person reads or writes: their own campus (super admin: none). */
async function ownCampus(session: Session): Promise<string | null> {
  const scope = await getCampusScope(session);
  return scope.all ? null : scope.campusIds[0] ?? null;
}

export async function readTrustSettings(session: Session): Promise<{ ok: true; settings: TrustSettings } | TrustFailure> {
  const campusId = await ownCampus(session);
  if (!campusId) return fail(404, "NO_CAMPUS", "Your account has no campus yet.");
  return { ok: true, settings: await trustSettingsFor(campusId) };
}

const sdb = supabaseAdmin as any;

/** Write the campus's trust_score (a campus without its own row gets one, copied from the shared default). */
export async function saveTrustSettings(session: Session, next: TrustSettings): Promise<{ ok: true; settings: TrustSettings } | TrustFailure> {
  if (session.role !== "transport_admin") return fail(403, "FORBIDDEN", "Only the transport admin can change the trust score settings.");
  const campusId = await ownCampus(session);
  if (!campusId) return fail(404, "NO_CAMPUS", "Your account has no campus yet.");
  const { data: own, error: ownErr } = await sdb.from("transport_settings").select("*").eq("campus_id", campusId).maybeSingle();
  if (ownErr) return fail(500, "FAILED", "Could not read the transit settings. Try again.");
  const before = await trustSettingsFor(campusId);
  const updates = { trust_score: next, updated_at: new Date().toISOString(), updated_by: session.userId };
  let rowId: string | null;
  if (own) {
    const { error } = await sdb.from("transport_settings").update(updates).eq("id", own.id);
    if (error) return fail(500, "FAILED", "Could not save the settings. Try again.");
    rowId = own.id;
  } else {
    // First change for this campus: start from the shared default (same as src/lib/devices/switch.ts).
    const base = await readTransportSettings<Record<string, any>>("*");
    const { id: _id, campus_id: _c, updated_at: _u, updated_by: _b, ...copy } = base || {};
    const { data, error } = await sdb
      .from("transport_settings")
      .insert({ ...copy, ...updates, campus_id: campusId })
      .select("id")
      .single();
    if (error || !data) return fail(500, "FAILED", "Could not save the settings. Try again.");
    rowId = data.id;
  }
  await forgetTrustSettings(campusId);
  await writeAudit(actorFromSession(session), {
    action: "UPDATE_TRUST_SETTINGS",
    entity: "TransportSettings",
    entityId: rowId,
    reason: `Student trust score settings changed (campus ${campusId})`,
    oldValue: before,
    newValue: next,
  });
  return { ok: true, settings: next };
}
