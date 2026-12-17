import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = {
  session: null as null | { userId: string; role: string; fullName?: string; email?: string },
  existingRoute: null as any,
};

vi.mock("@/lib/jwt", () => ({
  getSessionFromRequest: vi.fn(async () => state.session),
}));

vi.mock("@/lib/supabaseClient", () => {
  const from = (table: string) => {
    const q: any = {
      select: () => q,
      eq: () => q,
      in: () => q,
      order: async () => ({ data: [], error: null }),
      maybeSingle: async () => ({ data: table === "routes" ? state.existingRoute : null, error: null }),
    };
    return q;
  };
  return { db: { from }, supabaseAdmin: { from } };
});

vi.mock("@/lib/security/campus-scope", () => ({
  getCampusScope: vi.fn(async () => ({ all: false, campusIds: ["campus-a"] })),
  getCampusFleet: vi.fn(async () => ({ all: false, busOk: () => true, routeOk: () => true })),
}));

vi.mock("@/lib/admin/fleet", async () => {
  const actual = await vi.importActual<typeof import("@/lib/admin/fleet")>("@/lib/admin/fleet");
  return {
    ...actual,
    saveRoute: vi.fn(async () => ({ id: "rt_mock", distances: null, createdStops: [] })),
    deleteRoute: vi.fn(async () => ({ deleted: true })),
  };
});

import { PUT as taPut, DELETE as taDelete } from "@/app/api/transport-admin/routes/route";
import { GET as superAdminGet, PUT as superAdminPut, DELETE as superAdminDelete } from "@/app/api/super-admin/routes/route";
import { superAdminRouteInput } from "@/lib/super-admin/routes";

beforeEach(() => {
  state.session = null;
  state.existingRoute = null;
});

describe("inter-campus route security & validation", () => {
  it("validates distinct safe campus IDs in superAdminRouteInput", () => {
    expect(
      superAdminRouteInput.safeParse({
        name: "A to A",
        code: "IC-1",
        originCampusId: "campus-a",
        destinationCampusId: "campus-a",
      }).success
    ).toBe(false);

    expect(
      superAdminRouteInput.safeParse({
        name: "Bad ID",
        code: "IC-2",
        originCampusId: "campus-a,or(1=1)",
        destinationCampusId: "campus-b",
      }).success
    ).toBe(false);

    expect(
      superAdminRouteInput.safeParse({
        name: "A to B",
        code: "IC-3",
        originCampusId: "campus-a",
        destinationCampusId: "campus-b",
      }).success
    ).toBe(true);
  });

  it("blocks transport_admin from creating, editing, or deleting INTER_CAMPUS routes", async () => {
    state.session = { userId: "usr-ta", role: "transport_admin" };
    const createRes = await taPut(
      new NextRequest("http://localhost/api/transport-admin/routes", {
        method: "PUT",
        body: JSON.stringify({ name: "Shuttle", routeKind: "INTER_CAMPUS", campusId: "campus-a" }),
      })
    );
    expect(createRes.status).toBe(403);

    state.existingRoute = { id: "rt_ic", campus_id: "campus-a", route_kind: "INTER_CAMPUS" };
    const editRes = await taPut(
      new NextRequest("http://localhost/api/transport-admin/routes", {
        method: "PUT",
        body: JSON.stringify({ id: "rt_ic", name: "Shuttle Edited", routeKind: "COMMUTER" }),
      })
    );
    expect(editRes.status).toBe(403);

    const delRes = await taDelete(new NextRequest("http://localhost/api/transport-admin/routes?id=rt_ic", { method: "DELETE" }));
    expect(delRes.status).toBe(403);
  });

  it("blocks non-super_admin roles from calling /api/super-admin/routes", async () => {
    state.session = { userId: "usr-ta", role: "transport_admin" };
    expect((await superAdminGet(new NextRequest("http://localhost/api/super-admin/routes"))).status).toBe(403);
    expect(
      (
        await superAdminPut(
          new NextRequest("http://localhost/api/super-admin/routes", {
            method: "PUT",
            body: JSON.stringify({ name: "A to B", originCampusId: "campus-a", destinationCampusId: "campus-b" }),
          })
        )
      ).status
    ).toBe(403);
    expect((await superAdminDelete(new NextRequest("http://localhost/api/super-admin/routes?id=rt_ic", { method: "DELETE" }))).status).toBe(403);
  });
});
