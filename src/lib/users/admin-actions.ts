import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { createUserId } from "@/lib/id";

/**
 * Account actions for admin screens (server-only). Each one writes to the database and the audit log;
 * screens only update after the server says it worked.
 */

export const INVITABLE_ROLES = ["student", "teacher", "driver", "conductor", "transport_manager", "transport_admin", "admin"] as const;
/** Roles only an admin may give: nobody can create an account above their own level. */
const ADMIN_ONLY_ROLES = new Set(["admin", "transport_admin"]);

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
  campusId: z.string().trim().max(64).optional().or(z.literal("")),
});
export type InviteUserInput = z.infer<typeof InviteUserSchema>;

export type ActionResult<T> = { ok: true; value: T } | { ok: false; status: number; error: string };

/**
 * Pre-registers an account by email. On first sign-in (OTP or Google) `findOrCreateUser` finds this row by
 * email and the person gets the role set here; a student row is created then.
 */
export async function inviteUser(
  actor: { userId: string; role: string },
  input: InviteUserInput
): Promise<ActionResult<{ id: string; email: string; role: string; fullName: string }>> {
  if (ADMIN_ONLY_ROLES.has(input.role) && actor.role !== "admin") {
    return { ok: false, status: 403, error: "Only an admin can create admin or transport admin accounts." };
  }
  const { data: existing, error: lookupErr } = await supabaseAdmin.from("users").select("id, role").eq("email", input.email).maybeSingle();
  if (lookupErr) return { ok: false, status: 500, error: "Could not check existing accounts." };
  if (existing) return { ok: false, status: 409, error: "An account with this email already exists. Change its role instead." };

  const id = createUserId();
  const { error } = await supabaseAdmin.from("users").insert({
    id,
    email: input.email,
    full_name: input.fullName,
    phone: input.phone || null,
    role: input.role,
    campus_id: input.campusId || null,
    provider: "invited",
    created_at: new Date().toISOString(),
  });
  if (error) {
    if (error.code === "23505") return { ok: false, status: 409, error: "An account with this email already exists." };
    return { ok: false, status: 500, error: "Could not create the account." };
  }
  await supabaseAdmin.from("audit_logs").insert({
    user_id: actor.userId,
    user_role: actor.role,
    action: "USER_INVITED",
    entity: "User",
    entity_id: id,
    new_value: { email: input.email, role: input.role },
  });
  return { ok: true, value: { id, email: input.email, role: input.role, fullName: input.fullName } };
}

export const StudentAccessSchema = z.object({
  suspended: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/** Suspends or restores a student's transport access (`students.transport_access_suspended`), which every boarding strategy checks. */
export async function setStudentTransportAccess(
  actor: { userId: string; role: string },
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
  await supabaseAdmin.from("audit_logs").insert({
    user_id: actor.userId,
    user_role: actor.role,
    action: input.suspended ? "STUDENT_ACCESS_SUSPENDED" : "STUDENT_ACCESS_RESTORED",
    entity: "Student",
    entity_id: studentId,
    new_value: { suspended: input.suspended, reason: input.reason || null },
  });
  return { ok: true, value: { suspended: input.suspended } };
}
