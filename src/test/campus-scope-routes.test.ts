import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { filterStaffRaw } from "@/lib/security/campus-filter";

/**
 * Every staff API route must limit data to the caller's campuses (roles plan O5): it uses a helper from
 * src/lib/security/campus-scope.ts / campus-views.ts, or a loader that applies it, or is listed here
 * with the reason it is not campus data.
 */
const STAFF_API_DIRS = ["transport-manager", "transport-admin", "staff", "payments", "merges", "dispatch", "bookings", "fleet", "admin"];
const SCOPE_MARKERS = /campus-scope|campus-views|getStaffServerData|loadStaffData|getClientState|lib\/admin\/user-directory|lib\/fares\/settings|lib\/fares\/refunds|lib\/fares\/wallet-report|lib\/transport-admin\/trip-history|lib\/fleet\/places|lib\/fleet\/day-store|lib\/fleet\/live-merge-server|lib\/fleet\/standby-server|lib\/fuel\/server|lib\/fuel\/bills-server|lib\/trust\/staff/;
const NOT_CAMPUS_DATA: Record<string, string> = {
  "transport-admin/users/route.ts": "invites via invite_user_scoped RPC (live DB role + campus)",
  "transport-admin/special-allocations/route.ts": "retired endpoint (returns 410 Gone, zero DB access)",
  "dispatch/halt-requests/route.ts": "crew of the trip only (canActOnTrip)",
  "dispatch/route.ts": "one dispatch config for all campuses (moves to the engineer portal, O11)",
  "fleet/settings/route.ts": "default transit settings; campus rows come with the engineer portal (O11)",
  "merges/points/route.ts": "merge points per stop; lists are filtered in /api/merges",
  "payments/razorpay/create-link/route.ts": "a student's own payment link",
  "payments/razorpay/verify-link/route.ts": "a student's own payment",
  "staff/salary/profile/route.ts": "the caller's own salary profile",
  "staff/salary/admin/route.ts": "payroll is for the whole organisation (staff are not tied to a campus)",
  "staff/salary/admin/disburse/route.ts": "payroll is for the whole organisation",
  "staff/salary/admin/role-defaults/route.ts": "payroll is for the whole organisation",
  "staff/salary/admin/staff-config/route.ts": "payroll is for the whole organisation",
};

function routes(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...routes(p));
    else if (name === "route.ts") out.push(p);
  }
  return out;
}

describe("campus scope on staff routes", () => {
  it("every staff route uses the campus scope or says why not", () => {
    const base = join(process.cwd(), "src/app/api");
    const missing: string[] = [];
    for (const d of STAFF_API_DIRS) {
      for (const file of routes(join(base, d))) {
        const rel = file.slice(base.length + 1);
        if (NOT_CAMPUS_DATA[rel]) continue;
        if (!SCOPE_MARKERS.test(readFileSync(file, "utf8"))) missing.push(rel);
      }
    }
    expect(missing).toEqual([]);
  });

  it("filters the admin data set to the caller's campuses", () => {
    const raw = {
      dbCampuses: [{ id: "A" }, { id: "B" }],
      dbRoutes: [{ id: "rA", campus_id: "A" }, { id: "rB", campus_id: "B" }, { id: "rAB", origin_campus_id: "A", destination_campus_id: "B" }],
      dbRouteStops: [{ route_id: "rA", stop_id: "s1" }, { route_id: "rB", stop_id: "s2" }],
      dbStops: [{ id: "s1", campus_id: null }, { id: "s2", campus_id: "B" }],
      dbStudents: [{ id: "st1", campus_id: "A" }, { id: "st2", campus_id: "B" }, { id: "st3", campus_id: null }],
      dbClasses: [{ id: "c1", campus_id: "B" }],
      dbRestZones: [],
      dbBuses: [{ id: 1, campus_id: "A" }, { id: 2, campus_id: "B" }],
      dbShifts: [{ id: "sh", campus_id: "A" }],
      dbTrips: [{ id: "t1", route_id: "rA", bus_id: 1 }, { id: "t2", route_id: "rB", bus_id: 2 }],
      dbBookings: [{ id: "b1", trip_id: "t1" }, { id: "b2", trip_id: "t2" }],
      dbUsers: [{ id: "u1", campus_id: "A" }, { id: "u2", campus_id: "B" }, { id: "u3" }],
      dbStaff: [],
    };
    const f = filterStaffRaw(raw as any, { all: false, campusIds: ["A"] });
    expect(f.dbCampuses!.map((c: any) => c.id)).toEqual(["A"]);
    expect(f.dbRoutes!.map((r: any) => r.id)).toEqual(["rA", "rAB"]);
    expect(f.dbStops!.map((s: any) => s.id)).toEqual(["s1"]);
    expect(f.dbStudents!.map((s: any) => s.id)).toEqual(["st1", "st3"]);
    expect(f.dbClasses).toEqual([]);
    expect(f.dbBuses!.map((b: any) => b.id)).toEqual([1]);
    expect(f.dbTrips!.map((t: any) => t.id)).toEqual(["t1"]);
    expect(f.dbBookings!.map((b: any) => b.id)).toEqual(["b1"]);
    expect(f.dbUsers!.map((u: any) => u.id)).toEqual(["u1", "u3"]);
    expect(filterStaffRaw(raw as any, { all: true })).toBe(raw);
  });
});

describe("shifts of runs in scope", () => {
  it("keeps a shift that a run on your route uses, even when the shift's campus is another", () => {
    const raw = {
      dbCampuses: [{ id: "A" }], dbRoutes: [{ id: "rA", campus_id: "A" }], dbRouteStops: [], dbStops: [], dbStudents: [], dbClasses: [], dbRestZones: [],
      dbBuses: [], dbShifts: [{ id: "sh1", campus_id: "B" }, { id: "sh2", campus_id: "B" }],
      dbTrips: [{ id: "t1", route_id: "rA", shift_id: "sh1" }], dbBookings: [], dbUsers: [], dbStaff: [],
    };
    const f = filterStaffRaw(raw as any, { all: false, campusIds: ["A"] });
    expect(f.dbShifts!.map((s: any) => s.id)).toEqual(["sh1"]);
  });

  it("shows a transport admin only INTER_CAMPUS routes touching their campus", () => {
    const raw = {
      dbCampuses: [{ id: "A" }, { id: "B" }, { id: "C" }],
      dbRoutes: [
        { id: "rA", route_kind: "COMMUTER", campus_id: "A" },
        { id: "ic-ab", route_kind: "INTER_CAMPUS", campus_id: "A", origin_campus_id: "A", destination_campus_id: "B" },
        { id: "ic-bc-stale", route_kind: "INTER_CAMPUS", campus_id: "A", origin_campus_id: "B", destination_campus_id: "C" },
      ],
      dbRouteStops: [],
      dbStops: [],
      dbStudents: [],
      dbClasses: [],
      dbRestZones: [],
      dbBuses: [],
      dbShifts: [],
      dbTrips: [],
      dbBookings: [],
      dbUsers: [],
      dbStaff: [],
    };
    const scopeA = filterStaffRaw(raw as any, { all: false, campusIds: ["A"] });
    expect(scopeA.dbRoutes!.map((r: any) => r.id)).toEqual(["rA", "ic-ab"]);
    const scopeB = filterStaffRaw(raw as any, { all: false, campusIds: ["B"] });
    expect(scopeB.dbRoutes!.map((r: any) => r.id)).toEqual(["ic-ab", "ic-bc-stale"]);
  });
});
