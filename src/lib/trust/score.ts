import { db } from "@/lib/supabaseClient";
import { campusOfStudent } from "@/lib/settings/campus-of";
import { trustSettingsFor, type TrustSettings } from "./settings";
/**
 * Student trust score (docs/STUDENT_TRUST.md "Score"). Staff only: no student route may return any of this.
 *   score = max(0, 100 − Σ points of incidents in the last windowDays whose review_status ≠ 'EXCUSED')
 * The points were copied onto each incident when it was written; the window applies at once.
 */

export type TrustBand = "good" | "watch" | "contact";

export interface TrustStudentRow {
  studentId: string;
  fullName: string | null;
  studentIdCode: string | null;
  phone: string | null;
  photoUrl: string | null;
  /** Bus of the student's latest incident. */
  busNumber: string | null;
  score: number;
  band: TrustBand;
  /** Incidents in the window staff have not reviewed yet (OPEN or CHECKED). */
  openCount: number;
  lastIncidentAt: string | null;
}

/** The fields the score needs; accepts database rows (snake_case) or API shapes (camelCase). */
export interface TrustFlagLike {
  points: number;
  created_at?: string | null;
  createdAt?: string | null;
  review_status?: string | null;
  reviewStatus?: string | null;
}

const DAY_MS = 86_400_000;

export const windowStartMs = (settings: TrustSettings, nowMs: number) => nowMs - settings.windowDays * DAY_MS;

const createdMs = (f: TrustFlagLike) => Date.parse(String(f.created_at ?? f.createdAt ?? ""));
const statusOf = (f: TrustFlagLike) => String(f.review_status ?? f.reviewStatus ?? "OPEN");

/** Incidents inside the window (any review status). */
export function flagsInWindow<T extends TrustFlagLike>(flags: T[], settings: TrustSettings, nowMs: number): T[] {
  const from = windowStartMs(settings, nowMs);
  return flags.filter((f) => {
    const t = createdMs(f);
    return Number.isFinite(t) && t >= from;
  });
}

export function scoreFromFlags(flags: TrustFlagLike[], settings: TrustSettings, nowMs: number): number {
  const lost = flagsInWindow(flags, settings, nowMs)
    .filter((f) => statusOf(f) !== "EXCUSED")
    .reduce((sum, f) => sum + Math.max(0, Number(f.points) || 0), 0);
  return Math.max(0, 100 - lost);
}

export function bandOf(score: number, settings: TrustSettings): TrustBand {
  if (score >= settings.watchBelow) return "good";
  if (score >= settings.contactBelow) return "watch";
  return "contact";
}

const isOpen = (f: TrustFlagLike) => {
  const s = statusOf(f);
  return s === "OPEN" || s === "CHECKED";
};

function summarize(flags: (TrustFlagLike & { created_at: string })[], settings: TrustSettings, nowMs: number) {
  const inWindow = flagsInWindow(flags, settings, nowMs);
  const score = scoreFromFlags(inWindow, settings, nowMs);
  const last = inWindow.reduce<string | null>((m, f) => (!m || Date.parse(f.created_at) > Date.parse(m) ? f.created_at : m), null);
  return { score, band: bandOf(score, settings), openCount: inWindow.filter(isOpen).length, lastIncidentAt: last, inWindow };
}

export interface StudentScore {
  studentId: string;
  campusId: string | null;
  settings: TrustSettings;
  score: number;
  band: TrustBand;
  openCount: number;
  lastIncidentAt: string | null;
}

/** One student's score with their campus settings. Throws when the incidents cannot be read. */
export async function studentScore(studentId: string, nowMs: number = Date.now()): Promise<StudentScore> {
  const campusId = await campusOfStudent(studentId);
  const settings = await trustSettingsFor(campusId);
  const { data, error } = await db
    .from("student_boarding_flags")
    .select("points, created_at, review_status")
    .eq("student_id", studentId)
    .gte("created_at", new Date(windowStartMs(settings, nowMs)).toISOString())
    .limit(2000);
  if (error) throw new Error(`trust flags read failed: ${error.code || error.message}`);
  const { score, band, openCount, lastIncidentAt } = summarize(data || [], settings, nowMs);
  return { studentId, campusId, settings, score, band, openCount, lastIncidentAt };
}

/**
 * Every student of the campus with at least one incident in the window, lowest score first
 * (ties: latest incident first). Throws when the incidents cannot be read.
 */
export async function campusScores(campusId: string, nowMs: number = Date.now()): Promise<TrustStudentRow[]> {
  const settings = await trustSettingsFor(campusId);
  const { data: flags, error } = await db
    .from("student_boarding_flags")
    .select("student_id, bus_id, points, created_at, review_status")
    .eq("campus_id", campusId)
    .gte("created_at", new Date(windowStartMs(settings, nowMs)).toISOString())
    .order("created_at", { ascending: false })
    .limit(10_000);
  if (error) throw new Error(`trust flags read failed: ${error.code || error.message}`);
  const byStudent = new Map<string, NonNullable<typeof flags>>();
  for (const f of flags || []) {
    const list = byStudent.get(f.student_id);
    if (list) list.push(f);
    else byStudent.set(f.student_id, [f]);
  }
  const studentIds = Array.from(byStudent.keys());
  if (!studentIds.length) return [];

  const { data: students } = await db.from("students").select("id, user_id, full_name, student_id_code").in("id", studentIds);
  const userIds = Array.from(new Set((students || []).map((s) => s.user_id).filter((u): u is string => Boolean(u))));
  const busIds = Array.from(new Set((flags || []).map((f) => f.bus_id).filter((b): b is number => b != null)));
  const [{ data: users }, { data: buses }] = await Promise.all([
    userIds.length ? db.from("users").select("id, phone, photo_url, full_name").in("id", userIds) : Promise.resolve({ data: [] as { id: string; phone: string | null; photo_url: string | null; full_name: string | null }[] }),
    busIds.length ? db.from("buses").select("id, bus_number").in("id", busIds) : Promise.resolve({ data: [] as { id: number; bus_number: number }[] }),
  ]);
  const studentById = new Map((students || []).map((s) => [s.id, s]));
  const userById = new Map((users || []).map((u) => [u.id, u]));
  const busNumber = new Map((buses || []).map((b) => [b.id, String(b.bus_number)]));

  const rows: TrustStudentRow[] = studentIds.map((id) => {
    const list = byStudent.get(id)!;
    const s = summarize(list, settings, nowMs);
    const st = studentById.get(id);
    const u = st?.user_id ? userById.get(st.user_id) : undefined;
    const latestBus = list.find((f) => f.bus_id != null)?.bus_id; // list is newest first
    return {
      studentId: id,
      fullName: st?.full_name ?? u?.full_name ?? null,
      studentIdCode: st?.student_id_code ?? null,
      phone: u?.phone ?? null,
      photoUrl: u?.photo_url ?? null,
      busNumber: latestBus != null ? busNumber.get(latestBus) ?? null : null,
      score: s.score,
      band: s.band,
      openCount: s.openCount,
      lastIncidentAt: s.lastIncidentAt,
    };
  });
  return rows.sort((a, b) => a.score - b.score || Date.parse(b.lastIncidentAt ?? "") - Date.parse(a.lastIncidentAt ?? ""));
}
