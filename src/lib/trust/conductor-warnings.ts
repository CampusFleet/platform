import { db } from "@/lib/supabaseClient";
import { crewsBusToday } from "@/lib/gate/ingest";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { busName } from "@/lib/boarding/check-in-copy";
import { addFlag, reviewFlag } from "@/lib/trust/flags";

/**
 * Conductor repeat-tap warnings (docs/STUDENT_TRUST.md, "API" and "Screens"). Server-only.
 * Lists today's (IST) OPEN `RFID_REPEAT_TAP` incidents of a bus so the crew can check the student's ID card, and
 * records their answer. Never returns a score or points.
 */

type Session = { userId: string; role: string };
export type Access<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export type RfidWarning = {
  flagId: string;
  studentId: string;
  fullName: string | null;
  studentIdCode: string | null;
  photoUrl: string | null;
  seatNumber: string | null;
  firstTapAt: string | null;
  tapAt: string;
  count: number;
};

export type WarningResult = "match" | "mismatch";

const IST_MS = 5.5 * 3600_000;
const LIMIT = 50;

/** Start of today in IST (UTC ISO), the cut-off for "today's" warnings. */
export function istDayStartIso(nowMs: number = Date.now()): string {
  const istDay = new Date(nowMs + IST_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${istDay}T00:00:00Z`) - IST_MS).toISOString();
}

/**
 * Same rule as the conductor's live QR (`crewCodeAccess` in src/lib/boarding/code-access.ts): the conductor or
 * driver crewing the bus today (`crewsBusToday`), or a transport manager of its campus (`busOutsideScope`).
 */
export async function rfidWarningAccess(session: Session, busId: number): Promise<Access<{ busId: number }>> {
  const role = String(session.role).toLowerCase();
  if (!["conductor", "driver", "transport_manager"].includes(role)) {
    return { ok: false, status: 403, message: "Only the conductor or driver of a bus, or a transport manager, can see its card warnings." };
  }
  const { data: bus } = await db.from("buses").select("id, bus_number").eq("id", busId).maybeSingle();
  if (!bus) return { ok: false, status: 404, message: "Bus not found." };
  if (role === "transport_manager") {
    if (await busOutsideScope(session, Number(bus.id))) return { ok: false, status: 403, message: "This bus is not on your campus." };
  } else if (!(await crewsBusToday(session.userId, Number(bus.id)))) {
    return { ok: false, status: 403, message: `You are not the conductor or driver of ${busName(String(bus.bus_number ?? bus.id))} today.` };
  }
  return { ok: true, value: { busId: Number(bus.id) } };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : typeof v === "number" ? String(v) : null);

/** Today's OPEN repeat-tap warnings of a bus, newest first. */
export async function listRfidWarnings(busId: number, nowMs: number = Date.now()): Promise<RfidWarning[]> {
  const { data: flags, error } = await db
    .from("student_boarding_flags")
    .select("id, student_id, details, created_at")
    .eq("bus_id", busId)
    .eq("kind", "RFID_REPEAT_TAP")
    .eq("review_status", "OPEN")
    .gte("created_at", istDayStartIso(nowMs))
    .order("created_at", { ascending: false })
    .limit(LIMIT);
  if (error) throw new Error(error.message);
  const rows = flags ?? [];
  if (!rows.length) return [];

  const studentIds = Array.from(new Set(rows.map((f) => f.student_id)));
  const { data: students } = await db.from("students").select("id, full_name, student_id_code, user_id").in("id", studentIds);
  const studentById = new Map((students ?? []).map((s) => [s.id, s] as const));
  const userIds = Array.from(new Set((students ?? []).map((s) => s.user_id).filter((u): u is string => !!u)));
  const { data: users } = userIds.length ? await db.from("users").select("id, photo_url").in("id", userIds) : { data: [] };
  const photoByUser = new Map((users ?? []).map((u) => [u.id, u.photo_url] as const));

  return rows.map((f) => {
    const d = (f.details && typeof f.details === "object" && !Array.isArray(f.details) ? f.details : {}) as Record<string, unknown>;
    const s = studentById.get(f.student_id);
    const count = Number(d.count);
    return {
      flagId: f.id,
      studentId: f.student_id,
      fullName: s?.full_name ?? null,
      studentIdCode: s?.student_id_code ?? null,
      photoUrl: (s?.user_id && photoByUser.get(s.user_id)) || null,
      seatNumber: str(d.seatNumber),
      firstTapAt: str(d.firstTapAt),
      tapAt: str(d.tapAt) ?? f.created_at,
      count: Number.isInteger(count) && count > 1 ? count : 1,
    };
  });
}

/**
 * The crew's answer. Both answers mark the warning CHECKED; "mismatch" also adds an ID_MISMATCH incident on the
 * same booking and bus. A warning that was already answered is left as it is (two crew phones may answer).
 */
export async function answerRfidWarning(session: Session, flagId: string, result: WarningResult): Promise<Access<{ ok: true }>> {
  const { data: flag } = await db
    .from("student_boarding_flags")
    .select("id, student_id, bus_id, booking_id, campus_id, kind, review_status, details")
    .eq("id", flagId)
    .maybeSingle();
  if (!flag || flag.kind !== "RFID_REPEAT_TAP" || flag.bus_id == null) return { ok: false, status: 404, message: "Warning not found." };
  const access = await rfidWarningAccess(session, Number(flag.bus_id));
  if (!access.ok) return access;
  if (flag.review_status !== "OPEN") return { ok: true, value: { ok: true } };

  const reviewed = await reviewFlag(flag.id, "CHECKED", session.userId, result === "match" ? "ID card matches" : "ID card does not match");
  if (!reviewed) return { ok: false, status: 500, message: "Could not save the answer. Try again." };
  if (result === "mismatch") {
    const d = (flag.details && typeof flag.details === "object" && !Array.isArray(flag.details) ? flag.details : {}) as Record<string, unknown>;
    await addFlag({
      studentId: flag.student_id,
      kind: "ID_MISMATCH",
      busId: Number(flag.bus_id),
      bookingId: flag.booking_id ?? null,
      campusId: flag.campus_id ?? null,
      details: { repeatTapFlagId: flag.id, seatNumber: d.seatNumber ?? null, busNumber: d.busNumber ?? null, rfidCardId: d.rfidCardId ?? null },
    });
  }
  return { ok: true, value: { ok: true } };
}
