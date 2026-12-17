import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { createUserId } from "@/lib/id";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { ALL_ROLES, canGrantRole, ROLE_LABELS } from "@/lib/security/roles";
import { invalidateUserCampusCaches } from "@/lib/security/campus-scope";

/**
 * Account actions for admin screens (server-only). Each one writes to the database and the audit log;
 * screens only update after the server says it worked.
 */

export const INVITABLE_ROLES = ALL_ROLES;

export const InviteUserSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the full name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email."),
  phone: z
    .string()
    .trim()
    .max(20)
    .regex(/^\+?[0-9 ]{7,20}$/, "Enter a valid phone number.")
    .optional()
    .or(z.literal("")),
  role: z.enum(INVITABLE_ROLES),
  // Used only by super_admin inviting an admin; ignored for admin / transport_admin (DB stamps actor's campus).
  campusId: z.string().trim().max(64).optional().or(z.literal("")),
});
export type InviteUserInput = z.infer<typeof InviteUserSchema>;

export type ActionResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/**
 * Pre-registers an account by email atomically via rpc invite_user_scoped.
 * Live DB actor role & campus are verified in Postgres; admin / transport_admin always stamp their own campus.
 */
export async function inviteUser(
  actor: AuditActor,
  input: InviteUserInput
): Promise<ActionResult<{ id: string; email: string; role: string; fullName: string; campusId: string | null; campusName: string | null }>> {
  if (!actor.userId || !canGrantRole(actor.role, input.role)) {
    return { ok: false, status: 403, error: `You cannot create ${ROLE_LABELS[input.role]} accounts.` };
  }

  const id = createUserId();
  const { data, error } = await (supabaseAdmin as any).rpc("invite_user_scoped", {
    p_actor: actor.userId,
    p_id: id,
    p_email: input.email,
    p_full_name: input.fullName,
    p_phone: input.phone || null,
    p_role: input.role,
    p_campus_id: input.campusId || null,
  });
  if (error) {
    if (error.code === "PGRST202") {
      return { ok: false, status: 503, error: "This needs the 20270111 database update. Ask a super admin to run it." };
    }
    return { ok: false, status: 500, error: "Could not create the account." };
  }
  if (!data?.ok) {
    return { ok: false, status: Number(data?.status) || 409, error: String(data?.error || "Could not create the account.") };
  }
  if (data.role === "transport_engineer" && data.campusId) {
    await invalidateUserCampusCaches(id, { campusIds: [String(data.campusId)], newRole: String(data.role) });
  }
  return {
    ok: true,
    value: {
      id: String(data.id),
      email: String(data.email),
      role: String(data.role),
      fullName: String(data.fullName),
      campusId: data.campusId ? String(data.campusId) : null,
      campusName: data.campusName ? String(data.campusName) : null,
    },
  };
}

export const StudentAccessSchema = z.object({
  suspended: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/** Suspends or restores a student's transport access (`students.transport_access_suspended`), which every boarding strategy checks. */
export async function setStudentTransportAccess(
  actor: AuditActor,
  studentId: string,
  input: z.infer<typeof StudentAccessSchema>
): Promise<ActionResult<{ suspended: boolean }>> {
  const { data, error } = await supabaseAdmin
    .from("students")
    .update({ transport_access_suspended: input.suspended })
    .eq("id", studentId)
    .select("id")
    .maybeSingle();
  if (error) return { ok: false, status: 500, error: "Could not update transport access." };
  if (!data) return { ok: false, status: 404, error: "Student not found." };
  await writeAudit(actor, {
    action: input.suspended ? "STUDENT_ACCESS_SUSPENDED" : "STUDENT_ACCESS_RESTORED",
    entity: "Student",
    entityId: studentId,
    newValue: { suspended: input.suspended, reason: input.reason || null },
    reason: input.reason || null,
  });
  return { ok: true, value: { suspended: input.suspended } };
}
