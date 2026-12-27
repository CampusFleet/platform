import { db } from "@/lib/supabaseClient";
import { cacheGet, cacheSet } from "@/lib/redis";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { CARD_UID_RE, normalizeCardUid } from "./shared/protocol";
import { fail, isMissingFunction, type ServiceFailure } from "./route-helpers";
import type { UnknownCard } from "./shared/api-types";

/**
 * Student RFID cards (students.rfid_card_id) for the engineer portal and the Staff app:
 *   - listCardStudents: GET /api/telematics/rfid/students (campus-scoped)
 *   - assignCard: POST /api/telematics/rfid/map (assign_rfid_card RPC, migration 20270203)
 *   - unknown cards: taps of cards nobody holds, per campus (Redis rfid:unknown-cards:<campusId>, 7 days)
 */

type Session = { userId: string; role: string; fullName?: string; email?: string };

export interface CardStudent {
  id: string;
  fullName: string;
  studentIdCode: string | null;
  className: string | null;
  department: string | null;
  email: string | null;
  rfidCardId: string | null;
  transportAccessSuspended: boolean;
  /** When the student linked their current card themselves (audit RFID_CARD_SELF_LINKED), else null. */
  selfLinkedAt: string | null;
}

export const SELF_LINK_ACTION = "RFID_CARD_SELF_LINKED";
const SELF_LINK_SCAN = 5000;

/**
 * Latest self-link time per student whose current card is the one they linked (audit_logs action
 * RFID_CARD_SELF_LINKED, new_value { studentId, rfidCardId, busId }). Fails soft: an empty map.
 */
export async function selfLinkTimes(students: { id: string; rfidCardId: string | null }[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const want = new Map(students.filter((s) => s.rfidCardId).map((s) => [s.id, String(s.rfidCardId).toUpperCase()]));
  if (want.size === 0) return out;
  try {
    const { data, error } = await (db as any)
      .from("audit_logs")
      .select("new_value, created_at")
      .eq("action", SELF_LINK_ACTION)
      .order("created_at", { ascending: false })
      .limit(SELF_LINK_SCAN);
    if (error) return out;
    for (const row of (data || []) as { new_value: any; created_at: string }[]) {
      const v = row.new_value && typeof row.new_value === "object" ? row.new_value : {};
      const sid = typeof v.studentId === "string" ? v.studentId : null;
      if (!sid || out.has(sid)) continue;
      if (want.get(sid) && String(v.rfidCardId || "").toUpperCase() === want.get(sid)) out.set(sid, row.created_at);
    }
  } catch {
    /* no badge */
  }
  return out;
}

const UNKNOWN_KEY = (campusId: string) => `rfid:unknown-cards:${campusId}`;
const UNKNOWN_MAX = 30;
const UNKNOWN_TTL_S = 7 * 24 * 3600;
const LIST_MAX = 3000;

/** Campus ids the caller works on (all campuses for super admins / developers: null). */
async function campusesOf(session: Session): Promise<string[] | null> {
  const scope = await getCampusScope(session);
  return scope.all ? null : scope.campusIds.filter(isSafeId);
}

/** Students of the caller's campuses (and students without a campus yet), for giving and finding cards. */
export async function listCardStudents(session: Session, opts: { q?: string; withCard?: boolean; limit?: number } = {}): Promise<{ students: CardStudent[]; truncated: boolean }> {
  const campuses = await campusesOf(session);
  if (campuses && campuses.length === 0) return { students: [], truncated: false };
  const limit = Math.min(Math.max(opts.limit ?? LIST_MAX, 1), LIST_MAX);
  let q = db
    .from("students_full")
    .select("id, full_name, student_id_code, class_name, department, email, rfid_card_id, transport_access_suspended, campus_id")
    .order("full_name", { ascending: true })
    .limit(limit + 1);
  if (campuses) q = q.or(`campus_id.is.null,campus_id.in.(${campuses.join(",")})`);
  if (opts.withCard) q = q.not("rfid_card_id", "is", null);
  const text = (opts.q || "").trim();
  if (text) {
    // Only letters, digits, space, dot, @, dash and slash reach the filter (PostgREST .or() syntax is never injected).
    const safe = text.replace(/[^0-9A-Za-z @.\-/]/g, "").slice(0, 60);
    if (safe) q = q.or(`full_name.ilike.%${safe}%,student_id_code.ilike.%${safe}%,email.ilike.%${safe}%,rfid_card_id.ilike.%${safe}%`);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  const rows = data || [];
  const shown = rows.slice(0, limit);
  const linked = await selfLinkTimes(shown.map((s) => ({ id: s.id as string, rfidCardId: s.rfid_card_id ?? null })));
  return {
    truncated: rows.length > limit,
    students: shown.map((s) => ({
      id: s.id,
      fullName: s.full_name || "Name not set",
      studentIdCode: s.student_id_code ?? null,
      className: s.class_name || null,
      department: s.department || null,
      email: s.email ?? null,
      rfidCardId: s.rfid_card_id ?? null,
      transportAccessSuspended: Boolean(s.transport_access_suspended),
      selfLinkedAt: linked.get(s.id as string) ?? null,
    })),
  };
}

export interface AssignInput {
  studentId: string;
  rfidCardId: string | null;
  studentIdCode?: string;
  forceReassign?: boolean;
}

export type AssignResult =
  | { ok: true; message: string; student: { id: string; fullName: string; studentIdCode: string | null; rfidCardId: string | null } }
  | { ok: false; status: 409; conflict: true; message: string; existingHolder: { id: string; fullName: string; studentIdCode: string | null } | null }
  | ServiceFailure;

/** Give a card to a student, move it from another student, or take it away (rfidCardId null). */
export async function assignCard(session: Session, input: AssignInput): Promise<AssignResult> {
  const card = input.rfidCardId === null ? null : normalizeCardUid(input.rfidCardId);
  if (card !== null && !CARD_UID_RE.test(card)) return fail(400, "BAD_CARD", "Card number must be 8, 14 or 20 hex characters (a 4, 7 or 10 byte UID).");
  const { data: student } = await db.from("students").select("id, user_id, full_name, student_id_code, campus_id, rfid_card_id").eq("id", input.studentId).maybeSingle();
  const campuses = await campusesOf(session);
  if (!student || (campuses && student.campus_id && !campuses.includes(student.campus_id))) return fail(404, "NOT_FOUND", "Student not found.");

  // p_card NULL = take the card away (assign_rfid_card); generated types cannot mark function arguments nullable.
  const call = async (force: boolean) => db.rpc("assign_rfid_card", { p_student_id: student.id, p_card: card as string, p_force: force });
  let { data, error } = await call(false);
  if (error && isMissingFunction(error)) return assignWithoutRpc(session, student, card, input);
  if (error) return fail(500, "FAILED", "Could not save the card.");
  let row = Array.isArray(data) ? data[0] : null;
  if (row?.outcome === "CONFLICT") {
    const holderOnMyCampus = !campuses || !row.holder_campus_id || campuses.includes(row.holder_campus_id);
    if (!input.forceReassign || !holderOnMyCampus) {
      return {
        ok: false,
        status: 409,
        conflict: true,
        message: holderOnMyCampus
          ? `Card ${card} belongs to ${row.holder_name || "another student"}. Move it to ${student.full_name || "this student"}?`
          : `Card ${card} belongs to a student of another campus. Ask that campus's transport engineer to remove it first.`,
        existingHolder: holderOnMyCampus && row.holder_id ? { id: row.holder_id, fullName: row.holder_name || "Name not set", studentIdCode: null } : null,
      };
    }
    ({ data, error } = await call(true));
    if (error) return fail(500, "FAILED", "Could not save the card.");
    row = Array.isArray(data) ? data[0] : null;
  }
  if (!row || row.outcome === "NOT_FOUND") return fail(404, "NOT_FOUND", "Student not found.");
  const code = await saveStudentIdCode(student, input.studentIdCode);
  await afterChange(session, student, card, row.previous_card ?? student.rfid_card_id, row.holder_id ?? null);
  return {
    ok: true,
    message: card ? `Card ${card} given to ${student.full_name || "the student"}.` : `Card taken back from ${student.full_name || "the student"}.`,
    student: { id: student.id, fullName: student.full_name || "Name not set", studentIdCode: code, rfidCardId: card },
  };
}

/** Before migration 20270203: same rules with single writes (the card is moved before it is given). */
async function assignWithoutRpc(session: Session, student: { id: string; user_id: string | null; full_name: string | null; student_id_code: string | null; campus_id: string | null; rfid_card_id: string | null }, card: string | null, input: AssignInput): Promise<AssignResult> {
  const campuses = await campusesOf(session);
  let holderId: string | null = null;
  if (card) {
    const { data: holders } = await db.from("students").select("id, user_id, full_name, campus_id").eq("rfid_card_id", card).neq("id", student.id).limit(5);
    const holder = (holders || []).find((h) => !student.user_id || h.user_id !== student.user_id);
    if (holder) {
      const mine = !campuses || !holder.campus_id || campuses.includes(holder.campus_id);
      if (!input.forceReassign || !mine) {
        return {
          ok: false,
          status: 409,
          conflict: true,
          message: mine ? `Card ${card} belongs to ${holder.full_name || "another student"}. Move it to ${student.full_name || "this student"}?` : `Card ${card} belongs to a student of another campus. Ask that campus's transport engineer to remove it first.`,
          existingHolder: mine ? { id: holder.id, fullName: holder.full_name || "Name not set", studentIdCode: null } : null,
        };
      }
      holderId = holder.id;
      const clear = await db.from("students").update({ rfid_card_id: null }).eq("rfid_card_id", card).neq("id", student.id);
      if (clear.error) return fail(500, "FAILED", "Could not save the card.");
    }
  }
  const upd = student.user_id ? await db.from("students").update({ rfid_card_id: card }).eq("user_id", student.user_id) : await db.from("students").update({ rfid_card_id: card }).eq("id", student.id);
  if (upd.error) return fail(500, "FAILED", "Could not save the card.");
  const code = await saveStudentIdCode(student, input.studentIdCode);
  await afterChange(session, student, card, student.rfid_card_id, holderId);
  return {
    ok: true,
    message: card ? `Card ${card} given to ${student.full_name || "the student"}.` : `Card taken back from ${student.full_name || "the student"}.`,
    student: { id: student.id, fullName: student.full_name || "Name not set", studentIdCode: code, rfidCardId: card },
  };
}

async function saveStudentIdCode(student: { id: string; student_id_code: string | null }, raw?: string): Promise<string | null> {
  const code = (raw || "").trim().toUpperCase();
  if (!code || code === student.student_id_code || !/^[0-9A-Z/ .-]{1,40}$/.test(code)) return student.student_id_code;
  const { error } = await db.from("students").update({ student_id_code: code }).eq("id", student.id);
  return error ? student.student_id_code : code;
}

async function afterChange(session: Session, student: { id: string; full_name: string | null; campus_id: string | null }, card: string | null, previous: string | null, movedFrom: string | null) {
  await writeAudit(actorFromSession(session), {
    action: card ? "MAP_RFID_CARD" : "UNMAP_RFID_CARD",
    entity: "Student",
    entityId: student.id,
    oldValue: { rfidCardId: previous },
    newValue: { rfidCardId: card, studentName: student.full_name, movedFromStudentId: movedFrom },
  }).catch(() => {});
  if (card && student.campus_id) await dismissUnknownCard(student.campus_id, card);
}

// ── Unknown cards (taps of cards nobody holds) ───────────────────────────────

export async function recordUnknownCard(campusId: string | null, card: { rfidCardId: string; busNumber: string | null; scannedAt: string }): Promise<void> {
  if (!campusId) return;
  const list = (await cacheGet<UnknownCard[]>(UNKNOWN_KEY(campusId))) || [];
  const next = [card, ...list.filter((c) => c.rfidCardId !== card.rfidCardId)].slice(0, UNKNOWN_MAX);
  await cacheSet(UNKNOWN_KEY(campusId), next, UNKNOWN_TTL_S, false);
}

export async function unknownCardsFor(campusIds: string[]): Promise<UnknownCard[]> {
  const lists = await Promise.all(campusIds.map((c) => cacheGet<UnknownCard[]>(UNKNOWN_KEY(c)).catch(() => null)));
  return lists
    .flatMap((l) => l || [])
    .sort((a, b) => Date.parse(b.scannedAt) - Date.parse(a.scannedAt))
    .slice(0, UNKNOWN_MAX);
}

export async function dismissUnknownCard(campusId: string, rfidCardId: string | null): Promise<void> {
  const list = (await cacheGet<UnknownCard[]>(UNKNOWN_KEY(campusId))) || [];
  const next = rfidCardId ? list.filter((c) => c.rfidCardId !== rfidCardId) : [];
  await cacheSet(UNKNOWN_KEY(campusId), next, UNKNOWN_TTL_S, false);
}

/** Campus ids of the caller (for the unknown-card list), all campuses with a list for global roles. */
export async function unknownCardCampuses(session: Session): Promise<string[]> {
  const campuses = await campusesOf(session);
  if (campuses) return campuses;
  const { data } = await db.from("campuses").select("id");
  return ((data || []) as { id: string }[]).map((c) => c.id).filter(isSafeId);
}
