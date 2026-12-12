import { beforeEach, describe, expect, it, vi } from "vitest";

const db = { existing: null as any, inserted: [] as any[], updated: null as any, audit: [] as any[] };
vi.mock("@/lib/supabaseClient", () => {
  const from = (table: string) => {
    const q: any = {
      _table: table,
      select: () => q,
      eq: () => q,
      maybeSingle: async () => (table === "users" ? { data: db.existing, error: null } : { data: db.updated, error: null }),
      insert: async (row: any) => {
        if (table === "audit_logs") db.audit.push(row);
        else db.inserted.push(row);
        return { error: null };
      },
      update: () => q,
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});

import { InviteUserSchema, inviteUser, setStudentTransportAccess } from "@/lib/users/admin-actions";

beforeEach(() => {
  db.existing = null;
  db.inserted = [];
  db.updated = null;
  db.audit = [];
});

const input = (role: string) => InviteUserSchema.parse({ fullName: "Ravi Kumar", email: "Ravi@GEHU.ac.in", role, phone: "" });

describe("inviteUser", () => {
  it("creates the account in the database with a lower-cased email and writes an audit row", async () => {
    const r = await inviteUser({ userId: "u1", role: "transport_admin" }, input("driver"));
    expect(r.ok).toBe(true);
    expect(db.inserted[0]).toMatchObject({ email: "ravi@gehu.ac.in", role: "driver", provider: "invited", phone: null });
    expect(db.audit[0]).toMatchObject({ action: "USER_INVITED", user_id: "u1" });
  });
  it("does not let a transport admin create admin-level accounts", async () => {
    for (const role of ["admin", "transport_admin"]) {
      const r = await inviteUser({ userId: "u1", role: "transport_admin" }, input(role));
      expect(r).toMatchObject({ ok: false, status: 403 });
    }
    expect(db.inserted).toHaveLength(0);
  });
  it("refuses a duplicate email", async () => {
    db.existing = { id: "usr_x", role: "student" };
    expect(await inviteUser({ userId: "a", role: "admin" }, input("teacher"))).toMatchObject({ ok: false, status: 409 });
  });
  it("rejects bad input before the database", () => {
    expect(InviteUserSchema.safeParse({ fullName: "R", email: "x", role: "student" }).success).toBe(false);
    expect(InviteUserSchema.safeParse({ fullName: "Ravi", email: "r@x.in", role: "made_up" }).success).toBe(false);
  });
  it("only the owner can create owner, administrator or developer accounts", async () => {
    for (const role of ["owner", "admin", "developer"]) {
      expect(await inviteUser({ userId: "a", role: "admin" }, input(role))).toMatchObject({ ok: false, status: 403 });
    }
    expect(db.inserted).toHaveLength(0);
    expect((await inviteUser({ userId: "o", role: "owner" }, input("admin"))).ok).toBe(true);
  });
});

describe("setStudentTransportAccess", () => {
  it("reports a missing student instead of pretending it worked", async () => {
    db.updated = null;
    expect(await setStudentTransportAccess({ userId: "a", role: "admin" }, "stu_1", { suspended: true })).toMatchObject({ ok: false, status: 404 });
    expect(db.audit).toHaveLength(0);
  });
  it("audits a real change", async () => {
    db.updated = { id: "stu_1" };
    expect(await setStudentTransportAccess({ userId: "a", role: "admin" }, "stu_1", { suspended: true })).toMatchObject({ ok: true });
    expect(db.audit[0]).toMatchObject({ action: "STUDENT_ACCESS_SUSPENDED", entity_id: "stu_1" });
  });
});
