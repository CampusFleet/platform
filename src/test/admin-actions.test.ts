import { beforeEach, describe, expect, it, vi } from "vitest";

const state = {
  rpcCalls: [] as { name: string; args: any }[],
  rpcResponse: { data: null as any, error: null as any },
  updated: null as any,
  audit: [] as any[],
};

vi.mock("@/lib/supabaseClient", () => {
  const from = (table: string) => {
    const q: any = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: state.updated, error: null }),
      insert: async (row: any) => {
        if (table === "audit_logs") state.audit.push(row);
        return { error: null };
      },
      update: () => q,
    };
    return q;
  };
  const rpc = async (name: string, args: any) => {
    state.rpcCalls.push({ name, args });
    return state.rpcResponse;
  };
  return { supabaseAdmin: { from, rpc } };
});

vi.mock("@/lib/security/campus-scope", () => ({
  invalidateUserCampusCaches: vi.fn(async () => {}),
}));

import { InviteUserSchema, inviteUser, setStudentTransportAccess } from "@/lib/users/admin-actions";

beforeEach(() => {
  state.rpcCalls = [];
  state.rpcResponse = {
    data: { ok: true, id: "usr_new", email: "ravi@gehu.ac.in", role: "driver", fullName: "Ravi Kumar", campusId: "campus-a", campusName: "Campus A" },
    error: null,
  };
  state.updated = null;
  state.audit = [];
});

const input = (role: string, campusId = "") =>
  InviteUserSchema.parse({ fullName: "Ravi Kumar", email: "Ravi@GEHU.ac.in", role, phone: "", campusId });

describe("inviteUser", () => {
  it("delegates atomically to invite_user_scoped with lower-cased email", async () => {
    const r = await inviteUser({ userId: "u1", role: "transport_admin" }, input("driver", "campus-b"));
    expect(r.ok).toBe(true);
    expect(state.rpcCalls).toHaveLength(1);
    expect(state.rpcCalls[0].name).toBe("invite_user_scoped");
    expect(state.rpcCalls[0].args).toMatchObject({
      p_actor: "u1",
      p_email: "ravi@gehu.ac.in",
      p_role: "driver",
      p_campus_id: "campus-b",
    });
  });

  it("does not let a transport admin create admin-level accounts", async () => {
    for (const role of ["admin", "transport_admin", "transport_engineer"]) {
      const r = await inviteUser({ userId: "u1", role: "transport_admin" }, input(role));
      expect(r).toMatchObject({ ok: false, status: 403 });
    }
    expect(state.rpcCalls).toHaveLength(0);
  });

  it("surfaces RPC conflict errors (e.g. duplicate email or unassigned actor)", async () => {
    state.rpcResponse = { data: { ok: false, status: 409, error: "An account with this email already exists." }, error: null };
    expect(await inviteUser({ userId: "a", role: "admin" }, input("teacher"))).toMatchObject({ ok: false, status: 409 });
  });

  it("rejects bad input before the database", () => {
    expect(InviteUserSchema.safeParse({ fullName: "R", email: "x", role: "student" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ fullName: "Ravi", email: "r@x.in", role: "made_up" }).success).toBe(false);
  });

  it("only super_admin can create super_admin, administrator or developer accounts", async () => {
    for (const role of ["super_admin", "admin", "developer"]) {
      expect(await inviteUser({ userId: "a", role: "admin" }, input(role))).toMatchObject({ ok: false, status: 403 });
    }
    expect(state.rpcCalls).toHaveLength(0);
    expect((await inviteUser({ userId: "sa", role: "super_admin" }, input("admin", "campus-a"))).ok).toBe(true);
  });
});

describe("setStudentTransportAccess", () => {
  it("reports a missing student instead of pretending it worked", async () => {
    state.updated = null;
    expect(await setStudentTransportAccess({ userId: "a", role: "admin" }, "stu_1", { suspended: true })).toMatchObject({ ok: false, status: 404 });
    expect(state.audit).toHaveLength(0);
  });
  it("audits a real change", async () => {
    state.updated = { id: "stu_1" };
    expect(await setStudentTransportAccess({ userId: "a", role: "admin" }, "stu_1", { suspended: true })).toMatchObject({ ok: true });
    expect(state.audit[0]).toMatchObject({ action: "STUDENT_ACCESS_SUSPENDED", entity_id: "stu_1" });
  });
});
