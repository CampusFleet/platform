import { beforeEach, describe, expect, it, vi } from "vitest";

// Minimal PostgREST stand-in: campuses, fare_settings and transit_zones.
const state: { zones: any[]; upserts: any[] } = { zones: [], upserts: [] };
function table(name: string) {
  const q: any = {
    select: () => q,
    order: () => (name === "campuses" ? Promise.resolve({ data: [{ id: "c1", name: "Bhimtal" }], error: null }) : q),
    in: () => (name === "transit_zones" ? Promise.resolve({ data: state.zones, error: null }) : Promise.resolve({ data: [], error: null })),
    eq: () => q,
    maybeSingle: () => Promise.resolve({ data: null, error: null }),
    upsert: (row: any) => {
      state.upserts.push(row);
      return Promise.resolve({ error: null });
    },
  };
  return q;
}
vi.mock("@/lib/supabaseClient", () => ({ supabaseAdmin: { from: (n: string) => table(n) }, db: { from: (n: string) => table(n) } }));
vi.mock("@/lib/security/campus-scope", () => ({ getCampusScope: async () => ({ all: false, campusIds: ["c1"] }) }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => undefined), actorFromSession: () => ({}) }));
vi.mock("@/lib/fares/stop-distances", () => ({ computeRouteStopDistances: vi.fn() }));

import { NO_ZONE_FARE_ERROR, saveFares } from "@/lib/fares/settings";

const session = { userId: "u1", role: "transport_admin" };
beforeEach(() => {
  state.zones = [];
  state.upserts = [];
});

describe("saveFares", () => {
  it("refuses pay per trip (409) while no active zone of the campus has a fare", async () => {
    state.zones = [{ id: "z1", campus_id: "c1", code: "ZONE_B", is_active: true, per_trip_fare_paise: null }];
    const r = await saveFares(session, { campusId: "c1", subscriptionEnabled: true, perTripEnabled: true });
    expect(r).toEqual({ ok: false, status: 409, error: NO_ZONE_FARE_ERROR });
    expect(state.upserts).toHaveLength(0);
  });
  it("saves only the two switches when a zone has a fare", async () => {
    state.zones = [{ id: "z1", campus_id: "c1", code: "ZONE_B", is_active: true, per_trip_fare_paise: 4000 }];
    const r = await saveFares(session, { campusId: "c1", subscriptionEnabled: false, perTripEnabled: true });
    expect(r).toEqual({ ok: true });
    expect(state.upserts).toHaveLength(1);
    const row = state.upserts[0];
    expect(row).toMatchObject({ campus_id: "c1", subscription_enabled: false, per_trip_enabled: true, updated_by: "u1" });
    expect(row).not.toHaveProperty("base_fare_paise");
    expect(row).not.toHaveProperty("per_km_paise");
  });
  it("saves the semester pass only without checking zones", async () => {
    const r = await saveFares(session, { campusId: "c1", subscriptionEnabled: true, perTripEnabled: false });
    expect(r).toEqual({ ok: true });
  });
  it("refuses another campus", async () => {
    const r = await saveFares(session, { campusId: "c9", subscriptionEnabled: true, perTripEnabled: false });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });
});
