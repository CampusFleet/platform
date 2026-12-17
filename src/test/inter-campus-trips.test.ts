import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  computeArrivalHHMM,
  selectInterCampusBusAndCrew,
  selectInterCampusRoute,
  type AllocatorBus,
  type AllocatorCrewAssignment,
  type AllocatorRoute,
  type AllocatorRouteStop,
  type AllocatorStaffMember,
  type AllocatorTripSlice,
} from "@/lib/super-admin/inter-campus-allocator";
import { planBusDays } from "@/lib/fleet/bus-day";

// ─── Pure Allocator Tests ────────────────────────────────────────────────────

describe("selectInterCampusRoute", () => {
  const routes: AllocatorRoute[] = [
    {
      id: "r-comm",
      name: "City Commuter",
      code: "C1",
      route_kind: "COMMUTER",
      origin_campus_id: "c-bhimtal",
      destination_campus_id: "c-haldwani",
      is_active: true,
      total_distance_km: 15,
      estimated_duration_mins: 30,
    },
    {
      id: "r-rev",
      name: "Haldwani -> Bhimtal",
      code: "IC-HB",
      route_kind: "INTER_CAMPUS",
      origin_campus_id: "c-haldwani",
      destination_campus_id: "c-bhimtal",
      is_active: true,
      total_distance_km: 24,
      estimated_duration_mins: 50,
    },
    {
      id: "r-direct",
      name: "Bhimtal -> Haldwani",
      code: "IC-BH",
      route_kind: "INTER_CAMPUS",
      origin_campus_id: "c-bhimtal",
      destination_campus_id: "c-haldwani",
      is_active: true,
      total_distance_km: 22,
      estimated_duration_mins: 45,
    },
  ];
  const stops = new Map<string, AllocatorRouteStop[]>([
    [
      "r-direct",
      [
        { route_id: "r-direct", stop_id: "stop-bhimtal", stop_order: 1 },
        { route_id: "r-direct", stop_id: "stop-haldwani", stop_order: 2 },
      ],
    ],
    [
      "r-rev",
      [
        { route_id: "r-rev", stop_id: "stop-haldwani", stop_order: 1 },
        { route_id: "r-rev", stop_id: "stop-bhimtal", stop_order: 2 },
      ],
    ],
  ]);

  it("picks active DIRECT INTER_CAMPUS corridor first and never picks COMMUTER routes", () => {
    const match = selectInterCampusRoute(routes, stops, "c-bhimtal", "c-haldwani");
    expect(match?.mode).toBe("DIRECT");
    expect(match?.route.id).toBe("r-direct");
    expect(match?.boardingStopId).toBe("stop-bhimtal");
    expect(match?.destinationStopId).toBe("stop-haldwani");
  });

  it("reverses an opposite active INTER_CAMPUS corridor when no direct route exists", () => {
    const onlyOpposite = routes.filter((r) => r.id !== "r-direct");
    const match = selectInterCampusRoute(onlyOpposite, stops, "c-bhimtal", "c-haldwani");
    expect(match?.mode).toBe("REVERSED");
    expect(match?.route.id).toBe("r-rev");
    expect(match?.boardingStopId).toBe("stop-bhimtal");
    expect(match?.destinationStopId).toBe("stop-haldwani");
  });
});

describe("selectInterCampusBusAndCrew", () => {
  const buses: AllocatorBus[] = [
    { id: 1, busNumber: 1, registrationNo: "UK01-0001", capacity: 15, status: "ACTIVE", campusId: "c-a", currentRouteId: null },
    { id: 2, busNumber: 2, registrationNo: "UK01-0002", capacity: 28, status: "ACTIVE", campusId: "c-a", currentRouteId: "r-comm" },
    { id: 3, busNumber: 3, registrationNo: "UK01-0003", capacity: 32, status: "ACTIVE", campusId: "c-a", currentRouteId: null },
    { id: 4, busNumber: 4, registrationNo: "UK01-0004", capacity: 50, status: "ACTIVE", campusId: "c-b", currentRouteId: null },
    { id: 5, busNumber: 5, registrationNo: "UK01-0005", capacity: 45, status: "MAINTENANCE", campusId: "c-a", currentRouteId: null },
  ];

  const crew: AllocatorCrewAssignment[] = [
    { busId: 2, driverId: "drv-2", conductorId: "cnd-2" },
    { busId: 3, driverId: "drv-3", conductorId: "cnd-3" },
  ];

  const staffById = new Map<string, AllocatorStaffMember>([
    ["drv-2", { id: "drv-2", fullName: "Driver Two", role: "driver", isActive: true, userId: "u-d2" }],
    ["cnd-2", { id: "cnd-2", fullName: "Conductor Two", role: "conductor", isActive: true, userId: "u-c2" }],
    ["drv-3", { id: "drv-3", fullName: "Driver Three", role: "driver", isActive: true, userId: "u-d3" }],
    ["cnd-3", { id: "cnd-3", fullName: "Conductor Three", role: "conductor", isActive: true, userId: "u-c3" }],
  ]);

  const userCampus = new Map<string, string | null>([
    ["u-d2", "c-a"],
    ["u-c2", "c-a"],
    ["u-d3", "c-a"],
    ["u-c3", "c-a"],
  ]);

  it("picks smallest free ACTIVE origin-campus bus protecting peak commuter buses and ignoring other campuses", () => {
    const res = selectInterCampusBusAndCrew({
      originCampusId: "c-a",
      totalRiders: 20,
      windows: [{ startMin: 10 * 60, endMin: 11 * 60 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
      peakWindowsByRouteId: new Map([["r-comm", [{ startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 }]]]),
    });

    // Bus 1 (15 seats) too small; Bus 2 (28 seats) near peak shift; Bus 4 wrong campus; Bus 5 maintenance -> Bus 3 wins.
    expect(res.selected?.bus.id).toBe(3);
    expect(res.selected?.driver?.id).toBe("drv-3");
    expect(res.selected?.conductor?.id).toBe("cnd-3");
    expect(res.selected?.peakProtected).toBe(true);
  });

  it("excludes buses with overlapping trips including the 20-minute turnaround buffer", () => {
    const existing: AllocatorTripSlice[] = [
      { id: "t-busy", busId: 3, driverId: "drv-3", conductorId: "cnd-3", routeId: "r-comm", status: "SCHEDULED", startMin: 11 * 60 + 10, endMin: 12 * 60 },
    ];
    const res = selectInterCampusBusAndCrew({
      originCampusId: "c-a",
      totalRiders: 20,
      windows: [{ startMin: 10 * 60, endMin: 11 * 60 }],
      buses,
      existingTripsOnDate: existing,
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    // Bus 3 finishes at 11:00 -> within 20m of 11:10 -> excluded, falls back to Bus 2.
    expect(res.selected?.bus.id).toBe(2);
  });

  it("returns actionable message when group exceeds largest active origin bus capacity", () => {
    const res = selectInterCampusBusAndCrew({
      originCampusId: "c-a",
      totalRiders: 40,
      windows: [{ startMin: 10 * 60, endMin: 11 * 60 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    expect(res.selected).toBeNull();
    expect(res.reasonIfEmpty).toContain("32");
  });

  it("computes arrival times safely inside the same operational day", () => {
    expect(computeArrivalHHMM("09:30", 45)).toEqual({
      ok: true,
      startMin: 570,
      endMin: 625,
      departureTime: "09:30",
      arrivalTime: "10:25",
    });
    expect(computeArrivalHHMM("23:30", 45).ok).toBe(false);
  });
});

describe("planBusDays with pre-scheduled inter-campus runs", () => {
  it("prevents regular commuter shifts from stealing a bus reserved for a mid-day inter-campus trip", () => {
    const plan = planBusDays({
      runs: [
        {
          routeId: "r-comm",
          shiftId: "sh-mid",
          direction: "HOME_TO_CAMPUS",
          start: 10 * 60,
          end: 11 * 60,
          campusId: "c-a",
          depotId: null,
        },
        {
          routeId: "r-ic",
          shiftId: "adhoc:trip_1",
          tripId: "trip_1",
          direction: "CAMPUS_TO_CAMPUS",
          start: 10 * 60 + 30,
          end: 11 * 60 + 30,
          campusId: "c-a",
          destinationCampusId: "c-b",
          depotId: null,
          fixedBusId: 10,
        },
      ],
      buses: [
        { id: 10, routeId: "r-comm", campusId: "c-a", homeDepotId: null },
        { id: 11, routeId: null, campusId: "c-a", homeDepotId: null },
      ],
      driveMin: () => 5,
      routeCampus: () => "c-a",
    });

    const regular = plan.assignments.find((a) => a.shiftId === "sh-mid");
    const interCampus = plan.assignments.find((a) => a.shiftId === "adhoc:trip_1");
    expect(regular?.busId).toBe(11);
    expect(interCampus?.busId).toBe(10);
  });
});

// ─── API & Security Mock Harness ─────────────────────────────────────────────

const mockState = vi.hoisted(() => ({
  session: null as { userId: string; role: string; email: string; fullName?: string } | null,
  dbRole: "super_admin" as string,
  actorCampusId: "c-a" as string | null,
  rejectedBodies: [] as unknown[],
  busRows: [] as any[],
}));

vi.mock("@/lib/jwt", () => ({
  getSession: async () => mockState.session,
  getSessionFromRequest: async () => mockState.session,
}));

vi.mock("@/lib/redis", () => ({
  cacheGet: async () => null,
  cacheSet: async () => true,
  cacheDel: async () => true,
  getOrFetchWithCache: async ({ fetchFn }: { fetchFn: () => Promise<unknown> }) => fetchFn(),
}));

vi.mock("@/lib/admin/user-directory", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin/user-directory")>();
  return {
    ...actual,
    currentRoleOf: async () => mockState.dbRole,
  };
});

vi.mock("@/lib/security/campus-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/security/campus-scope")>();
  return {
    ...actual,
    getCampusScope: async () =>
      mockState.dbRole === "super_admin" || mockState.dbRole === "developer"
        ? { all: true as const, campusIds: [] as string[] }
        : { all: false as const, campusIds: mockState.actorCampusId ? [mockState.actorCampusId] : [] },
  };
});

vi.mock("@/lib/supabaseClient", () => {
  const makeChain = () => {
    const chain: any = {
      select: () => chain,
      insert: (v: unknown) => {
        mockState.rejectedBodies.push(v);
        return chain;
      },
      update: () => chain,
      delete: () => chain,
      eq: () => chain,
      neq: () => chain,
      in: () => chain,
      or: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
      then: (res: any) => res({ data: mockState.busRows, error: null }),
    };
    return chain;
  };
  const client = {
    from: () => makeChain(),
    rpc: async () => ({ data: { ok: false, error: "mock" }, error: null }),
  };
  return { db: client, supabaseAdmin: client };
});

import { POST as shiftsPost, PUT as shiftsPut } from "@/app/api/shifts/route";
import { POST as specialAllocPost } from "@/app/api/transport-admin/special-allocations/route";
import { POST as legacyApprovalsPost } from "@/app/api/super-admin/approvals/route";
import { GET as superAdminTripsGet, POST as superAdminTripsPost } from "@/app/api/super-admin/trips/route";

describe("shifts retirement & Super Admin trips API security gates", () => {
  beforeEach(() => {
    mockState.rejectedBodies = [];
    mockState.busRows = [];
    mockState.actorCampusId = "c-a";
  });

  it("rejects creating CAMPUS_TO_CAMPUS or isSpecial shifts on POST /api/shifts", async () => {
    mockState.session = { userId: "ta-1", role: "transport_admin", email: "ta@campus.edu" };
    mockState.dbRole = "transport_admin";

    const r1 = await shiftsPost(
      new NextRequest("http://localhost/api/shifts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Inter-campus 10AM",
          direction: "CAMPUS_TO_CAMPUS",
          startTime: "10:00",
          endTime: "11:00",
        }),
      })
    );
    expect(r1.status).toBe(400);

    const r2 = await shiftsPost(
      new NextRequest("http://localhost/api/shifts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Placement bus",
          direction: "HOME_TO_CAMPUS",
          shiftType: "SPECIAL",
          isSpecial: true,
          startTime: "10:00",
          endTime: "11:00",
        }),
      })
    );
    expect(r2.status).toBe(400);
    expect(mockState.rejectedBodies).toHaveLength(0);

    const r3 = await shiftsPut(
      new NextRequest("http://localhost/api/shifts", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: "sh-1",
          isSpecial: true,
        }),
      })
    );
    expect(r3.status).toBe(400);
  });

  it("returns 410 Gone on retired special-allocations and approvals write endpoints", async () => {
    mockState.session = { userId: "ta-1", role: "transport_admin", email: "ta@campus.edu" };
    mockState.dbRole = "transport_admin";
    const rSpec = await specialAllocPost(
      new NextRequest("http://localhost/api/transport-admin/special-allocations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shiftId: "s1", studentId: "st1" }),
      })
    );
    expect(rSpec.status).toBe(410);

    mockState.session = { userId: "sa-1", role: "super_admin", email: "sa@campus.edu" };
    mockState.dbRole = "super_admin";
    const rApp = await legacyApprovalsPost(
      new NextRequest("http://localhost/api/super-admin/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "00000000-0000-0000-0000-000000000001", approve: true }),
      })
    );
    expect(rApp.status).toBe(410);
  });

  it("blocks non-super-admin roles from /api/super-admin/trips even with stale cookie role", async () => {
    mockState.session = { userId: "adm-1", role: "admin", email: "admin@campus.edu" };
    mockState.dbRole = "admin";
    const rAdmin = await superAdminTripsGet(new NextRequest("http://localhost/api/super-admin/trips"));
    expect(rAdmin.status).toBe(403);

    // Even if cookie still says super_admin after demotion in DB, currentRoleOf check fails closed.
    mockState.session = { userId: "ex-sa", role: "super_admin", email: "ex@campus.edu" };
    mockState.dbRole = "admin";
    const rDemoted = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Seminar",
          tripDate: "2026-12-20",
          departureTime: "10:00",
          originCampusId: "c-a",
          destinationCampusId: "c-b",
          studentIds: ["stu-1"],
        }),
      })
    );
    expect(rDemoted.status).toBe(403);
  });

  it("validates Super Admin trip payloads (rejects same campus or 0 assigned riders)", async () => {
    mockState.session = { userId: "sa-1", role: "super_admin", email: "sa@campus.edu" };
    mockState.dbRole = "super_admin";

    const sameCampus = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Seminar",
          tripDate: "2026-12-20",
          departureTime: "10:00",
          originCampusId: "c-a",
          destinationCampusId: "c-a",
          studentIds: ["stu-1"],
        }),
      })
    );
    expect(sameCampus.status).toBe(400);

    const noRiders = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Empty shuttle",
          tripDate: "2026-12-20",
          departureTime: "10:00",
          originCampusId: "c-a",
          destinationCampusId: "c-b",
          studentIds: [],
          teacherIds: [],
        }),
      })
    );
    expect(noRiders.status).toBe(400);
  });
});
