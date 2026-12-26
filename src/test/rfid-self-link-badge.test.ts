import { describe, expect, it, vi, beforeEach } from "vitest";

/** "Linked by student" on the Cards tab: selfLinkedAt from audit RFID_CARD_SELF_LINKED, only for the current card. */

const st = { audit: [] as any[], auditError: null as any, auditCalls: [] as any[] };

vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (table: string) => {
      const calls: any[] = [];
      const q: any = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") {
              if (table === "audit_logs") st.auditCalls.push(calls);
              const p = Promise.resolve(table === "audit_logs" ? { data: st.audit, error: st.auditError } : { data: [], error: null });
              return p.then.bind(p);
            }
            return (...args: any[]) => (calls.push({ method: prop, args }), q);
          },
        }
      );
      return q;
    },
  },
}));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: false, campusIds: ["c1"] }) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => true), actorFromSession: () => ({}) }));
vi.mock("@/lib/redis", () => ({ cacheGet: async () => [], cacheSet: async () => true }));

import { SELF_LINK_ACTION, selfLinkTimes } from "@/lib/rfid-reader/cards";

beforeEach(() => {
  st.audit = [];
  st.auditError = null;
  st.auditCalls = [];
});

describe("selfLinkTimes", () => {
  it("reads the RFID_CARD_SELF_LINKED rows, newest first, and keeps only the student's current card", async () => {
    st.audit = [
      { new_value: { studentId: "s1", rfidCardId: "2184f51d", busId: 4 }, created_at: "2027-01-20T06:00:00Z" },
      { new_value: { studentId: "s1", rfidCardId: "2184F51D", busId: 4 }, created_at: "2027-01-10T06:00:00Z" },
      { new_value: { studentId: "s2", rfidCardId: "AABBCCDD", busId: 4 }, created_at: "2027-01-19T06:00:00Z" },
      { new_value: null, created_at: "2027-01-19T06:00:00Z" },
    ];
    const m = await selfLinkTimes([
      { id: "s1", rfidCardId: "2184F51D" },
      { id: "s2", rfidCardId: "11223344" }, // the engineer gave another card since
      { id: "s3", rfidCardId: null },
    ]);
    expect(SELF_LINK_ACTION).toBe("RFID_CARD_SELF_LINKED");
    expect(st.auditCalls[0]).toContainEqual({ method: "eq", args: ["action", "RFID_CARD_SELF_LINKED"] });
    expect(Object.fromEntries(m)).toEqual({ s1: "2027-01-20T06:00:00Z" });
  });

  it("no card holders → no query; a read error → no badges", async () => {
    expect((await selfLinkTimes([{ id: "s3", rfidCardId: null }])).size).toBe(0);
    expect(st.auditCalls).toHaveLength(0);
    st.auditError = { message: "boom" };
    expect((await selfLinkTimes([{ id: "s1", rfidCardId: "2184F51D" }])).size).toBe(0);
  });
});
