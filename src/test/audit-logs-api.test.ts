import { beforeEach, describe, expect, it, vi } from "vitest";

/** GET /api/audit-logs: manage roles only, person search, actor fallback (stored name → users row → "Unknown user"). */

const session = { current: null as any };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));

type Call = { table: string; select?: string; eq: [string, unknown][]; or: string[]; in: [string, unknown[]][]; gte: [string, unknown][]; lt: [string, unknown][] };
const state = {
  calls: [] as Call[],
  auditRows: [] as any[],
  users: [] as any[],
  missingActorColumns: false,
};

function builder(table: string) {
  const call: Call = { table, eq: [], or: [], in: [], gte: [], lt: [] };
  state.calls.push(call);
  const result = () => {
    if (table === "audit_logs") {
      if (state.missingActorColumns && call.select?.includes("actor_name")) {
        return { data: null, error: { code: "42703", message: "column audit_logs.actor_name does not exist" } };
      }
      return { data: state.auditRows, error: null };
    }
    if (table === "users") {
      const ids = call.in.find(([c]) => c === "id")?.[1];
      return { data: ids ? state.users.filter((u) => ids.includes(u.id)) : state.users.map((u) => ({ id: u.id })), error: null };
    }
    return { data: [], error: null };
  };
  const b: any = {
    select: (s: string) => ((call.select = s), b),
    eq: (c: string, v: unknown) => (call.eq.push([c, v]), b),
    in: (c: string, v: unknown[]) => (call.in.push([c, v]), b),
    or: (f: string) => (call.or.push(f), b),
    gte: (c: string, v: unknown) => (call.gte.push([c, v]), b),
    lt: (c: string, v: unknown) => (call.lt.push([c, v]), b),
    order: () => b,
    limit: () => b,
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve(result()).then(resolve, reject),
  };
  return b;
}

vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: { from: (t: string) => builder(t) },
  db: { from: (t: string) => builder(t) },
}));

const get = (qs = "") => new Request(`http://x/api/audit-logs${qs}`) as any;
const auditCalls = () => state.calls.filter((c) => c.table === "audit_logs");

const baseRow = {
  id: "a1",
  action: "PAYMENT_APPROVED",
  entity: "payments",
  entity_id: "pay_1",
  previous_value: { status: "PENDING" },
  new_value: { status: "APPROVED" },
  reason: null,
  created_at: "2026-12-10T04:30:00.123456+00:00",
  user_id: "u1",
  user_role: "transport_admin",
  user_email: null,
};

beforeEach(() => {
  state.calls = [];
  state.auditRows = [];
  state.users = [];
  state.missingActorColumns = false;
});

describe("GET /api/audit-logs access", () => {
  it("needs a session", async () => {
    session.current = null;
    const { GET } = await import("@/app/api/audit-logs/route");
    expect((await GET(get())).status).toBe(401);
  });

  it("refuses roles without an audit page before touching the database", async () => {
    const { GET } = await import("@/app/api/audit-logs/route");
    for (const role of ["student", "teacher", "conductor", "driver", "transport_manager", "developer"]) {
      session.current = { userId: "u9", role };
      expect((await GET(get())).status).toBe(403);
    }
    expect(state.calls).toHaveLength(0);
  });

  it("lets the portals with an audit page read: super_admin, admin, transport admin", async () => {
    const { GET } = await import("@/app/api/audit-logs/route");
    for (const role of ["super_admin", "admin", "transport_admin"]) {
      session.current = { userId: "u1", role };
      expect((await GET(get())).status).toBe(200);
    }
  });

  it("rejects bad filters and accepts super_admin + legacy owner role filters", async () => {
    session.current = { userId: "u1", role: "admin" };
    const { GET } = await import("@/app/api/audit-logs/route");
    expect((await GET(get("?limit=500"))).status).toBe(400);
    expect((await GET(get("?role=super_admin"))).status).toBe(200);
    expect((await GET(get("?role=owner"))).status).toBe(200);
    expect((await GET(get("?role=not_a_role"))).status).toBe(400);
    expect((await GET(get("?from=10-12-2026"))).status).toBe(400);
    expect((await GET(get("?cursor=not-a-cursor"))).status).toBe(400);
  });
});

describe("search filter", () => {
  it("searches stored actor name/email and current users, with unsafe characters stripped", async () => {
    session.current = { userId: "u1", role: "admin" };
    state.users = [{ id: "u1", full_name: "Ravi Kumar", email: "ravi@gehu.ac.in", role: "transport_admin" }];
    const { GET } = await import("@/app/api/audit-logs/route");
    const res = await GET(get("?q=" + encodeURIComponent("ravi),id.eq.x")));
    expect(res.status).toBe(200);
    const audit = auditCalls()[0];
    expect(audit.or).toHaveLength(1);
    const filter = audit.or[0];
    expect(filter).toContain('actor_name.ilike."%raviid.eq.x%"');
    expect(filter).toContain('actor_email.ilike."%raviid.eq.x%"');
    expect(filter).toContain("user_id.in.(u1)");
    expect(filter).not.toContain("),id.eq");
  });

  it("applies role, action and IST date range as plain filters", async () => {
    session.current = { userId: "u1", role: "transport_admin" };
    const { GET } = await import("@/app/api/audit-logs/route");
    await GET(get("?role=conductor&action=PASSENGER_BOARDED_SUCCESS&from=2026-12-10&to=2026-12-10"));
    const audit = auditCalls()[0];
    expect(audit.eq).toEqual(expect.arrayContaining([["user_role", "conductor"], ["action", "PASSENGER_BOARDED_SUCCESS"]]));
    expect(audit.gte).toEqual([["created_at", "2026-12-09T18:30:00.000Z"]]);
    expect(audit.lt).toEqual([["created_at", "2026-12-10T18:30:00.000Z"]]);
  });

  it("pages with a keyset cursor and returns nextCursor when there are more rows", async () => {
    session.current = { userId: "u1", role: "admin" };
    state.auditRows = [baseRow, { ...baseRow, id: "a2" }, { ...baseRow, id: "a3" }];
    const { GET } = await import("@/app/api/audit-logs/route");
    const first = await (await GET(get("?limit=2"))).json();
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    state.calls = [];
    await GET(get(`?limit=2&cursor=${first.nextCursor}`));
    expect(auditCalls()[0].or[0]).toBe(
      'created_at.lt."2026-12-10T04:30:00.123456+00:00",and(created_at.eq."2026-12-10T04:30:00.123456+00:00",id.lt.a2)'
    );
  });
});

describe("actor mapping", () => {
  it("prefers the name stored on the row", async () => {
    session.current = { userId: "u1", role: "admin" };
    state.auditRows = [{ ...baseRow, actor_name: "Ravi Kumar", actor_email: "ravi@gehu.ac.in" }];
    state.users = [{ id: "u1", full_name: "Ravi K (renamed)", email: "new@gehu.ac.in", role: "admin" }];
    const { GET } = await import("@/app/api/audit-logs/route");
    const json = await (await GET(get())).json();
    expect(json.rows[0]).toMatchObject({
      actor: { name: "Ravi Kumar", email: "ravi@gehu.ac.in", role: "transport_admin", userId: "u1" },
      action: "PAYMENT_APPROVED",
      entity: "payments",
      entityId: "pay_1",
      oldValue: { status: "PENDING" },
      newValue: { status: "APPROVED" },
      createdAt: baseRow.created_at,
    });
  });

  it("falls back to the users row, then to Unknown user", async () => {
    session.current = { userId: "u1", role: "admin" };
    state.auditRows = [
      { ...baseRow, id: "a1", actor_name: null, actor_email: null },
      { ...baseRow, id: "a2", user_id: "gone", user_role: null, actor_name: "", actor_email: null },
    ];
    state.users = [{ id: "u1", full_name: "Meena Rawat", email: "meena@gehu.ac.in", role: "transport_admin" }];
    const { GET } = await import("@/app/api/audit-logs/route");
    const json = await (await GET(get())).json();
    expect(json.rows[0].actor).toEqual({ name: "Meena Rawat", email: "meena@gehu.ac.in", role: "transport_admin", userId: "u1" });
    expect(json.rows[1].actor).toEqual({ name: "Unknown user", email: null, role: "unknown", userId: "gone" });
  });

  it("reads without the actor columns before the migration is applied", async () => {
    session.current = { userId: "u1", role: "admin" };
    state.missingActorColumns = true;
    state.auditRows = [{ ...baseRow }];
    state.users = [{ id: "u1", full_name: "Meena Rawat", email: "meena@gehu.ac.in", role: "transport_admin" }];
    const { GET } = await import("@/app/api/audit-logs/route");
    const res = await GET(get("?q=meena"));
    expect(res.status).toBe(200);
    const calls = auditCalls();
    expect(calls).toHaveLength(2);
    expect(calls[1].select).not.toContain("actor_name");
    expect(calls[1].or[0]).not.toContain("actor_name");
    expect((await res.json()).rows[0].actor.name).toBe("Meena Rawat");
  });
});

describe("describeAction", () => {
  it("maps known codes to sentences and title-cases the rest", async () => {
    const { describeAction } = await import("@/lib/audit/actions");
    expect(describeAction("PAYMENT_APPROVED")).toBe("Approved a fee payment");
    expect(describeAction("SOME_NEW_THING")).toBe("Some new thing");
    expect(describeAction(null)).toBe("Unknown action");
  });
});
