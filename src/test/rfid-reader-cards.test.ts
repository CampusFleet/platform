import { beforeEach, describe, expect, it, vi } from "vitest";

/** Giving cards (assignCard → assign_rfid_card RPC): own campus only, conflicts across campuses never name the holder. */

const st = {
  student: { id: "st-1", user_id: "u-1", full_name: "Riya Negi", student_id_code: "GEHU-1042", campus_id: "c1", rfid_card_id: null as string | null },
  rpc: [] as any[],
  rpcResults: [] as { data: any; error: any }[],
  updates: [] as any[],
};

vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (_table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: st.student }),
          // Holders of a card (no other holder in these tests).
          neq: () => ({ limit: async () => ({ data: [] }) }),
        }),
      }),
      update: (v: any) => ({ eq: async () => (st.updates.push(v), { error: null }) }),
    }),
    rpc: async (fn: string, args: any) => {
      st.rpc.push({ fn, args });
      return st.rpcResults.shift() ?? { data: [{ outcome: "ASSIGNED", holder_id: null, holder_name: null, holder_campus_id: null, previous_card: null }], error: null };
    },
  },
}));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: false, campusIds: ["c1"] }) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => true), actorFromSession: () => ({}) }));
vi.mock("@/lib/redis", () => ({ cacheGet: async () => [], cacheSet: async () => true }));

import { assignCard } from "@/lib/rfid-reader/cards";

const session = { userId: "eng-1", role: "transport_engineer" };

beforeEach(() => {
  st.student = { id: "st-1", user_id: "u-1", full_name: "Riya Negi", student_id_code: "GEHU-1042", campus_id: "c1", rfid_card_id: null };
  st.rpc = [];
  st.rpcResults = [];
  st.updates = [];
});

describe("assignCard", () => {
  it("gives a card (number normalised) through the RPC", async () => {
    const r = await assignCard(session, { studentId: "st-1", rfidCardId: "21 84 f5 1d" });
    expect(r).toMatchObject({ ok: true, student: { rfidCardId: "2184F51D" } });
    expect(st.rpc[0]).toEqual({ fn: "assign_rfid_card", args: { p_student_id: "st-1", p_card: "2184F51D", p_force: false } });
  });

  it("refuses bad card numbers and students of another campus", async () => {
    expect(await assignCard(session, { studentId: "st-1", rfidCardId: "XYZ" })).toMatchObject({ ok: false, status: 400 });
    st.student.campus_id = "c2";
    expect(await assignCard(session, { studentId: "st-1", rfidCardId: "2184F51D" })).toMatchObject({ ok: false, status: 404 });
  });

  it("asks before moving a card from a student of the same campus, then moves it", async () => {
    st.rpcResults = [{ data: [{ outcome: "CONFLICT", holder_id: "st-9", holder_name: "Aman Rawat", holder_campus_id: "c1", previous_card: null }], error: null }];
    const ask = await assignCard(session, { studentId: "st-1", rfidCardId: "2184F51D" });
    expect(ask).toMatchObject({ ok: false, status: 409, conflict: true, existingHolder: { id: "st-9", fullName: "Aman Rawat" } });
    st.rpcResults = [
      { data: [{ outcome: "CONFLICT", holder_id: "st-9", holder_name: "Aman Rawat", holder_campus_id: "c1", previous_card: null }], error: null },
      { data: [{ outcome: "ASSIGNED", holder_id: "st-9", holder_name: "Aman Rawat", holder_campus_id: "c1", previous_card: null }], error: null },
    ];
    const moved = await assignCard(session, { studentId: "st-1", rfidCardId: "2184F51D", forceReassign: true });
    expect(moved).toMatchObject({ ok: true });
    expect(st.rpc.at(-1).args.p_force).toBe(true);
  });

  it("never moves or names a holder on another campus", async () => {
    st.rpcResults = [{ data: [{ outcome: "CONFLICT", holder_id: "st-7", holder_name: "Someone Else", holder_campus_id: "c2", previous_card: null }], error: null }];
    const r = await assignCard(session, { studentId: "st-1", rfidCardId: "2184F51D", forceReassign: true });
    expect(r).toMatchObject({ ok: false, status: 409, existingHolder: null });
    expect(JSON.stringify(r)).not.toContain("Someone Else");
    expect(st.rpc).toHaveLength(1);
  });

  it("takes a card back", async () => {
    st.student.rfid_card_id = "2184F51D";
    st.rpcResults = [{ data: [{ outcome: "UNLINKED", holder_id: null, holder_name: null, holder_campus_id: null, previous_card: "2184F51D" }], error: null }];
    const r = await assignCard(session, { studentId: "st-1", rfidCardId: null });
    expect(r).toMatchObject({ ok: true, student: { rfidCardId: null } });
    expect(st.rpc[0].args.p_card).toBeNull();
  });

  it("works with single writes until the database has the RPC", async () => {
    st.rpcResults = [{ data: null, error: { code: "PGRST202", message: "Could not find the function public.assign_rfid_card" } }];
    const r = await assignCard(session, { studentId: "st-1", rfidCardId: "2184F51D" });
    expect(r).toMatchObject({ ok: true });
    expect(st.updates).toContainEqual({ rfid_card_id: "2184F51D" });
  });
});
