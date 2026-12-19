import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  addDaysToDate,
  buildFleetHoldWindows,
  computeArrivalHHMM,
  defaultKeepBusBetweenDays,
  diffDays,
  enumerateDatesInclusive,
  planDailyRideOverrides,
  selectInterCampusBusAndCrew,
  selectInterCampusConvoy,
  selectInterCampusRoute,
  splitRidersAcrossBuses,
  type AllocatorBus,
  type AllocatorCrewAssignment,
  type AllocatorRoute,
  type AllocatorRouteStop,
  type AllocatorStaffMember,
  type AllocatorTripSlice,
  type RegularShiftWindow,
} from "@/lib/super-admin/inter-campus-allocator";
import { planBusDays } from "@/lib/fleet/bus-day";
import { isSafeEntityId, isSafeId } from "@/lib/security/safe-id";
import { InterCampusTripCreateSchema, InterCampusTripPreviewSchema } from "@/lib/super-admin/inter-campus-trips";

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

  it("validates returnDate (rejects earlier than departure and spans > 30 days) on POST and preview", async () => {
    mockState.session = { userId: "sa-1", role: "super_admin", email: "sa@campus.edu" };
    mockState.dbRole = "super_admin";

    const earlierReturn = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Bad return date",
          tripDate: "2026-12-20",
          departureTime: "09:30",
          originCampusId: "c-a",
          destinationCampusId: "c-b",
          studentIds: ["stu-1"],
          addReturnTrip: true,
          returnDate: "2026-12-19",
          returnDepartureTime: "15:30",
        }),
      })
    );
    expect(earlierReturn.status).toBe(400);

    const tooLongSpan = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips?preview=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tripDate: "2026-12-20",
          departureTime: "09:30",
          originCampusId: "c-a",
          destinationCampusId: "c-b",
          studentIds: ["stu-1"],
          addReturnTrip: true,
          returnDate: "2027-02-01",
          returnDepartureTime: "15:30",
        }),
      })
    );
    expect(tooLongSpan.status).toBe(400);
  });

  it("blocks non-super-admin roles from POST /api/super-admin/trips?preview=1", async () => {
    mockState.session = { userId: "ta-1", role: "transport_admin", email: "ta@campus.edu" };
    mockState.dbRole = "transport_admin";
    const r = await superAdminTripsPost(
      new NextRequest("http://localhost/api/super-admin/trips?preview=1", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tripDate: "2026-12-20",
          departureTime: "09:30",
          originCampusId: "c-a",
          destinationCampusId: "c-b",
          studentIds: ["stu-1"],
        }),
      })
    );
    expect(r.status).toBe(403);
  });
});

// ─── Multi-Day Return Date & Daily Override Planner Tests ────────────────────

describe("multi-day helpers & fleet hold windows", () => {
  it("computes UTC-safe date math and smart keep-bus defaults", () => {
    expect(diffDays("2026-12-19", "2026-12-19")).toBe(0);
    expect(diffDays("2026-12-19", "2026-12-22")).toBe(3);
    expect(addDaysToDate("2026-12-30", 3)).toBe("2027-01-02");
    expect(enumerateDatesInclusive("2026-12-19", "2026-12-21")).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"]);
    expect(enumerateDatesInclusive("2026-12-19", "2027-03-01")).toEqual([]);
    expect(defaultKeepBusBetweenDays("2026-12-19", "2026-12-19")).toBe(true);
    expect(defaultKeepBusBetweenDays("2026-12-19", "2026-12-20")).toBe(true);
    expect(defaultKeepBusBetweenDays("2026-12-19", "2026-12-21")).toBe(false);
  });

  it("blocks intermediate days and return morning when keeping the bus overnight", () => {
    const held = buildFleetHoldWindows({
      tripDate: "2026-12-19",
      outboundWindow: { startMin: 570, endMin: 630 },
      returnDate: "2026-12-21",
      returnWindow: { startMin: 600, endMin: 660 },
      keepBusBetweenDays: true,
    });
    expect(held).toEqual([
      { date: "2026-12-19", startMin: 570, endMin: 1439 },
      { date: "2026-12-20", startMin: 0, endMin: 1439 },
      { date: "2026-12-21", startMin: 0, endMin: 660 },
    ]);

    const separate = buildFleetHoldWindows({
      tripDate: "2026-12-19",
      outboundWindow: { startMin: 570, endMin: 630 },
      returnDate: "2026-12-21",
      returnWindow: { startMin: 600, endMin: 660 },
      keepBusBetweenDays: false,
    });
    expect(separate).toEqual([{ date: "2026-12-19", startMin: 570, endMin: 630 }]);
  });

  it("excludes a bus held overnight even when its outbound leg already COMPLETED", () => {
    const buses: AllocatorBus[] = [
      { id: 1, busNumber: 1, registrationNo: "UK01-0001", capacity: 30, status: "ACTIVE", campusId: "c-a", currentRouteId: null },
      { id: 2, busNumber: 2, registrationNo: "UK01-0002", capacity: 30, status: "ACTIVE", campusId: "c-a", currentRouteId: null },
    ];
    const existing: AllocatorTripSlice[] = [
      {
        id: "out-1",
        busId: 1,
        driverId: null,
        conductorId: null,
        routeId: "r-ic",
        status: "COMPLETED", // Outbound already arrived on Dec 19, return is still scheduled Dec 21!
        startMin: 570,
        endMin: 630,
        tripDate: "2026-12-19",
        tripKind: "INTER_CAMPUS",
        holdFleetUntilDate: "2026-12-21",
        returnArrivalMin: 960,
        returnStatus: "SCHEDULED",
      },
    ];
    const res = selectInterCampusBusAndCrew({
      originCampusId: "c-a",
      totalRiders: 10,
      datedWindows: [{ date: "2026-12-20", startMin: 600, endMin: 660 }],
      buses,
      existingTripsOnDate: existing,
      crewAssignments: [],
      staffById: new Map(),
      userCampusByUserId: new Map(),
    });
    expect(res.selected?.bus.id).toBe(2);
  });
});

describe("planDailyRideOverrides", () => {
  const regularShifts: RegularShiftWindow[] = [
    { direction: "HOME_TO_CAMPUS", startMin: 7 * 60 + 15, endMin: 8 * 60 + 30 },
    { direction: "CAMPUS_TO_HOME", startMin: 16 * 60 + 30, endMin: 17 * 60 + 45 },
  ];

  it("keeps morning pickup for non-conflicting one-way outbound trip in SMART mode", () => {
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
        overrideMode: "SMART",
        regularShifts,
      })
    ).toEqual([{ date: "2026-12-19", scope: "CAMPUS_TO_HOME" }]);
  });

  it("collapses to FULL_DAY when outbound overlaps morning shift", () => {
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 8 * 60, endMin: 9 * 60 },
        overrideMode: "SMART",
        regularShifts,
      })
    ).toEqual([{ date: "2026-12-19", scope: "FULL_DAY" }]);
  });

  it("handles same-day round trip returning before or after evening shift", () => {
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
        returnDate: "2026-12-19",
        returnWindow: { startMin: 15 * 60 + 30, endMin: 16 * 60 + 25 },
        overrideMode: "SMART",
        regularShifts,
      })
    ).toEqual([{ date: "2026-12-19", scope: "CAMPUS_TO_HOME" }]);

    // Returns at 13:55, well before 16:30 evening bus -> both regular shifts remain usable.
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
        returnDate: "2026-12-19",
        returnWindow: { startMin: 13 * 60, endMin: 13 * 60 + 55 },
        overrideMode: "SMART",
        regularShifts,
      })
    ).toEqual([]);
  });

  it("plans multi-day smart overrides across departure, intermediate away days, and return day", () => {
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
        returnDate: "2026-12-21",
        returnWindow: { startMin: 10 * 60, endMin: 10 * 60 + 55 },
        overrideMode: "SMART",
        regularShifts,
      })
    ).toEqual([
      { date: "2026-12-19", scope: "CAMPUS_TO_HOME" },
      { date: "2026-12-20", scope: "FULL_DAY" },
      { date: "2026-12-21", scope: "HOME_TO_CAMPUS" },
    ]);
  });

  it("supports FULL_DAY override mode across every covered date", () => {
    expect(
      planDailyRideOverrides({
        tripDate: "2026-12-19",
        outboundWindow: { startMin: 9 * 60 + 30, endMin: 10 * 60 + 30 },
        returnDate: "2026-12-21",
        returnWindow: { startMin: 10 * 60, endMin: 10 * 60 + 55 },
        overrideMode: "FULL_DAY",
        regularShifts,
      })
    ).toEqual([
      { date: "2026-12-19", scope: "FULL_DAY" },
      { date: "2026-12-20", scope: "FULL_DAY" },
      { date: "2026-12-21", scope: "FULL_DAY" },
    ]);
  });
});

describe("isSafeEntityId & dotted teacher IDs", () => {
  it("accepts dotted legacy teacher IDs while keeping isSafeId strict for .or() filters", () => {
    expect(isSafeEntityId("teacher-prince.kumar")).toBe(true);
    expect(isSafeEntityId("teacher-ankur.singh.bist")).toBe(true);
    expect(isSafeEntityId("student_uuid-123")).toBe(true);
    expect(isSafeId("teacher-prince.kumar")).toBe(false);

    // Injection & malformed patterns must be rejected.
    for (const bad of ["teacher..kumar", ".hidden", "a,b", "a(b)", "a:b", "a b", 'a"b', "a'b", ""]) {
      expect(isSafeEntityId(bad)).toBe(false);
    }
  });

  it("allows dotted teacher IDs in InterCampusTripCreateSchema and PreviewSchema", () => {
    const preview = InterCampusTripPreviewSchema.safeParse({
      tripDate: "2026-12-20",
      departureTime: "09:30",
      originCampusId: "campus-gehu-bhimtal",
      destinationCampusId: "campus-geu-dehradun",
      studentIds: ["stu-1"],
      teacherIds: ["teacher-prince.kumar", "teacher-ankur.singh.bist"],
    });
    expect(preview.success).toBe(true);

    const create = InterCampusTripCreateSchema.safeParse({
      title: "Placement Drive",
      tripDate: "2026-12-20",
      departureTime: "09:30",
      originCampusId: "campus-gehu-bhimtal",
      destinationCampusId: "campus-geu-dehradun",
      studentIds: ["stu-1"],
      teacherIds: ["teacher-prince.kumar"],
    });
    expect(create.success).toBe(true);

    const bad = InterCampusTripPreviewSchema.safeParse({
      tripDate: "2026-12-20",
      departureTime: "09:30",
      originCampusId: "campus-gehu-bhimtal",
      destinationCampusId: "campus-geu-dehradun",
      teacherIds: ["teacher..bad"],
    });
    expect(bad.success).toBe(false);
  });
});

describe("multi-bus convoy allocation & rider splitting", () => {
  const buses: AllocatorBus[] = [
    { id: 1, busNumber: 1, registrationNo: "UK01-01", capacity: 31, status: "ACTIVE", campusId: "c-bhimtal", currentRouteId: null },
    { id: 2, busNumber: 2, registrationNo: "UK01-02", capacity: 40, status: "ACTIVE", campusId: "c-bhimtal", currentRouteId: null },
    { id: 3, busNumber: 3, registrationNo: "UK01-03", capacity: 42, status: "ACTIVE", campusId: "c-bhimtal", currentRouteId: null },
  ];
  const crew: AllocatorCrewAssignment[] = [
    { busId: 1, driverId: "d1", conductorId: "c1" },
    { busId: 2, driverId: "d2", conductorId: "c2" },
    { busId: 3, driverId: "d3", conductorId: "c3" },
  ];
  const staffById = new Map<string, AllocatorStaffMember>([
    ["d1", { id: "d1", fullName: "Driver 1", role: "driver", isActive: true, userId: "u-d1" }],
    ["c1", { id: "c1", fullName: "Conductor 1", role: "conductor", isActive: true, userId: "u-c1" }],
    ["d2", { id: "d2", fullName: "Driver 2", role: "driver", isActive: true, userId: "u-d2" }],
    ["c2", { id: "c2", fullName: "Conductor 2", role: "conductor", isActive: true, userId: "u-c2" }],
    ["d3", { id: "d3", fullName: "Driver 3", role: "driver", isActive: true, userId: "u-d3" }],
    ["c3", { id: "c3", fullName: "Conductor 3", role: "conductor", isActive: true, userId: "u-c3" }],
  ]);
  const userCampus = new Map<string, string | null>();
  const makeStudents = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `s-${String(i + 1).padStart(3, "0")}`, groupKey: i < n / 2 ? "CSE:4" : "ECE:4" }));
  const makeTeachers = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `teacher-t.${i + 1}` }));

  it("distributes teachers evenly across buses and fills student seats proportionally", () => {
    const split = splitRidersAcrossBuses({
      students: makeStudents(60),
      teachers: makeTeachers(5),
      capacities: [42, 31],
    });
    expect(split[0].teacherIds.length).toBe(3);
    expect(split[1].teacherIds.length).toBe(2);
    expect(split[0].studentIds.length + split[0].teacherIds.length).toBeLessThanOrEqual(42);
    expect(split[1].studentIds.length + split[1].teacherIds.length).toBeLessThanOrEqual(31);
    expect(split[0].studentIds.length + split[1].studentIds.length).toBe(60);
  });

  it("uses 1 single bus when riders fit (strict 100% capacity, no artificial buffer)", () => {
    const res = selectInterCampusConvoy({
      originCampusId: "c-bhimtal",
      students: makeStudents(41),
      teachers: makeTeachers(1),
      datedWindows: [{ date: "2026-12-20", startMin: 600, endMin: 720 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    expect(res.requiredBusCount).toBe(1);
    expect(res.buses[0].bus.busNumber).toBe(3);
    expect(res.buses[0].assignedTotal).toBe(42);
    expect(res.totalCampusActiveBuses).toBe(3);
    expect(res.freeBusCount).toBe(3);
  });

  it("packs 2 buses with tail right-sizing (42+40 -> 42+31) and distinct crew", () => {
    const res = selectInterCampusConvoy({
      originCampusId: "c-bhimtal",
      students: makeStudents(64),
      teachers: makeTeachers(1),
      datedWindows: [{ date: "2026-12-20", startMin: 600, endMin: 720 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    expect(res.requiredBusCount).toBe(2);
    expect(res.buses.map((b) => b.bus.capacity)).toEqual([42, 31]);
    expect(new Set(res.buses.map((b) => b.driver?.id)).size).toBe(2);
    expect(new Set(res.buses.map((b) => b.conductor?.id)).size).toBe(2);
    expect(res.warnings.some((w) => w.includes("chaperone"))).toBe(true);
  });

  it("allocates 3 buses for 100 riders and reports shortfall cleanly when capacity is exceeded", () => {
    const res3 = selectInterCampusConvoy({
      originCampusId: "c-bhimtal",
      students: makeStudents(97),
      teachers: makeTeachers(3),
      datedWindows: [{ date: "2026-12-20", startMin: 600, endMin: 720 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    expect(res3.requiredBusCount).toBe(3);
    expect(res3.buses.reduce((a, b) => a + b.assignedTotal, 0)).toBe(100);
    expect(new Set(res3.buses.map((b) => b.bus.id)).size).toBe(3);

    const short = selectInterCampusConvoy({
      originCampusId: "c-bhimtal",
      students: makeStudents(120),
      teachers: makeTeachers(2),
      datedWindows: [{ date: "2026-12-20", startMin: 600, endMin: 720 }],
      buses,
      existingTripsOnDate: [],
      crewAssignments: crew,
      staffById,
      userCampusByUserId: userCampus,
    });
    expect(short.buses).toHaveLength(0);
    expect(short.reasonIfEmpty).toContain("exceed total capacity");
  });
});
