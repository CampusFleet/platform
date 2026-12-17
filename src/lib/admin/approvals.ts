import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { notifyUsers } from "@/lib/notifications/notify";

/**
 * Super Admin approvals (server-only): students added to a special shift that travels between campuses
 * (rpc request_special_allocation marks them PENDING; migration 20261218).
 */
export interface PendingApproval {
  id: string;
  studentName: string;
  studentCampus: string | null;
  shiftName: string;
  shiftCampus: string | null;
  notes: string | null;
  requestedBy: string | null;
  requestedAt: string | null;
}

const db = supabaseAdmin as any;

export async function listPendingApprovals(): Promise<{ ready: boolean; items: PendingApproval[] }> {
  const { data, error } = await db
    .from("special_shift_allocations")
    .select("id, notes, created_at, requested_by, student_id, shift_id")
    .eq("status", "PENDING")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) return { ready: false, items: [] };
  const rows = (data || []) as any[];
  const studentIds = Array.from(new Set(rows.map((r) => r.student_id)));
  const shiftIds = Array.from(new Set(rows.map((r) => r.shift_id)));
  const userIds = Array.from(new Set(rows.map((r) => r.requested_by).filter(Boolean)));
  const [students, shifts, users, campuses] = await Promise.all([
    studentIds.length ? db.from("students").select("id, full_name, campus_id").in("id", studentIds) : { data: [] },
    shiftIds.length ? db.from("shifts").select("id, name, campus_id").in("id", shiftIds) : { data: [] },
    userIds.length ? db.from("users").select("id, full_name, email").in("id", userIds) : { data: [] },
    db.from("campuses").select("id, name"),
  ]);
  const by = (list: any[] | null) => new Map((list || []).map((x: any) => [x.id, x]));
  const st = by(students.data), sh = by(shifts.data), us = by(users.data), ca = by(campuses.data);
  return {
    ready: true,
    items: rows.map((r) => ({
      id: r.id,
      studentName: st.get(r.student_id)?.full_name || "Name not set",
      studentCampus: ca.get(st.get(r.student_id)?.campus_id)?.name ?? null,
      shiftName: sh.get(r.shift_id)?.name || "Special shift",
      shiftCampus: ca.get(sh.get(r.shift_id)?.campus_id)?.name ?? null,
      notes: r.notes,
      requestedBy: us.get(r.requested_by)?.full_name || us.get(r.requested_by)?.email || null,
      requestedAt: r.created_at,
    })),
  };
}

export const decisionInput = z.object({
  id: z.string().uuid(),
  approve: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

export async function decideApproval(superAdminId: string, input: z.infer<typeof decisionInput>) {
  const { data, error } = await db.rpc("decide_special_allocation", {
    p_actor: superAdminId,
    p_id: input.id,
    p_approve: input.approve,
    p_reason: input.reason ?? "",
  });
  if (error) {
    if (error.code === "PGRST202") return { ok: false as const, status: 503, error: "This needs the 20261218 database update." };
    console.error("[approvals] decide failed:", error.code || error.message);
    return { ok: false as const, status: 500, error: "Could not save the decision." };
  }
  if (!data?.ok) return { ok: false as const, status: 409, error: String(data?.error || "Could not save the decision.") };
  if (data.requestedBy) {
    const [{ data: s }, { data: sh }] = await Promise.all([
      db.from("students").select("full_name").eq("id", data.studentId).maybeSingle(),
      db.from("shifts").select("name").eq("id", data.shiftId).maybeSingle(),
    ]);
    const who = s?.full_name || "The student";
    await notifyUsers([data.requestedBy], {
      title: input.approve ? "Approved by Super Admin" : "Rejected by Super Admin",
      message: input.approve
        ? `${who} can now travel on ${sh?.name || "the special shift"}.`
        : `${who} was not approved for ${sh?.name || "the special shift"}: ${input.reason}`,
      type: "SPECIAL_SHIFT_DECIDED",
      url: "/transport-admin/trips",
    });
  }
  return { ok: true as const, status: data.status as string };
}
