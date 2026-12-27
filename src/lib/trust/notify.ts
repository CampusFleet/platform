import { db } from "@/lib/supabaseClient";
import { redis } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { studentScore } from "./score";
/**
 * "Student needs a call" notification (docs/STUDENT_TRUST.md): once per drop below `contactBelow`.
 * Redis `trust:contact-notified:<studentId>` (SET NX, TTL = windowDays) marks the drop; it is deleted when the score
 * goes back to ≥ contactBelow, so a later drop notifies again. Nothing automatic happens to the student.
 */

export const contactNotifiedKey = (studentId: string) => `trust:contact-notified:${studentId}`;
export const STUDENT_TRUST_LOW = "STUDENT_TRUST_LOW";

/** Never throws. Returns true when the notification was sent by this call. */
export async function checkContactDrop(studentId: string, campusId: string | null): Promise<boolean> {
  try {
    const s = await studentScore(studentId);
    const key = contactNotifiedKey(studentId);
    if (s.score >= s.settings.contactBelow) {
      if (redis) await redis.del(key).catch(() => 0);
      return false;
    }
    // Without Redis we cannot tell whether we already notified: stay quiet rather than notify on every incident.
    if (!redis) return false;
    const claimed = await redis.set(key, "1", { nx: true, ex: s.settings.windowDays * 86_400 }).catch(() => null);
    if (claimed !== "OK") return false;

    const campus = campusId ?? s.campusId;
    if (!campus) return false;
    const [{ data: staff }, { data: student }] = await Promise.all([
      db.from("users").select("id, role").in("role", ["transport_manager", "transport_admin"]).eq("campus_id", campus),
      db.from("students").select("full_name, student_id_code").eq("id", studentId).maybeSingle(),
    ]);
    const name = student?.full_name || "A student";
    const code = student?.student_id_code ? ` (${student.student_id_code})` : "";
    const message = `${name}${code} has a trust score of ${s.score}. Please call them about their boarding.`;
    const q = `?student=${encodeURIComponent(studentId)}`;
    const managers = (staff || []).filter((u) => u.role === "transport_manager").map((u) => u.id);
    const admins = (staff || []).filter((u) => u.role === "transport_admin").map((u) => u.id);
    const title = "Student needs a call";
    await Promise.all([
      notifyUsers(managers, { type: STUDENT_TRUST_LOW, title, message, url: `/transport-manager/student-trust${q}` }).catch(() => ({ inserted: 0 })),
      notifyUsers(admins, { type: STUDENT_TRUST_LOW, title, message, url: `/transport-admin/student-trust${q}` }).catch(() => ({ inserted: 0 })),
    ]);
    return true;
  } catch (e) {
    console.warn("[trust] contact check failed:", (e as Error).message);
    return false;
  }
}
