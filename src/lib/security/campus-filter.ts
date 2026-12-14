import type { CampusScope } from "./campus-rules";

/**
 * Keeps only the rows of the admin data set that belong to the caller's campuses (pure; tests in
 * src/test/campus-filter.test.ts). The data set is cached once for everyone and filtered per request.
 *
 * - campuses, classes, stops: by campus_id (stops with no campus are kept when a route in scope uses them).
 * - students: campus_id in scope, or no campus yet. Rest zones: campus in scope or none.
 * - routes: campus_id, origin or destination campus in scope (a campus-to-campus route is in both).
 * - buses, shifts: campus_id in scope; rows without campus_id (before migration 20261217) are kept.
 * - trips: route in scope, or bus in scope. Bookings: trip in scope.
 * - users: campus_id in scope, or staff assigned to a campus in scope (`userCampuses`); people with no campus
 *   at all are kept (crew and new accounts are not tied to a campus yet).
 */
export interface StaffRaw {
  dbTrips: any[] | null;
  dbBuses: any[] | null;
  dbRoutes: any[] | null;
  dbBookings: any[] | null;
  dbStops: any[] | null;
  dbStudents: any[] | null;
  dbStaff: any[] | null;
  dbUsers: any[] | null;
  dbRouteStops: any[] | null;
  dbCampuses: any[] | null;
  dbClasses: any[] | null;
  dbShifts: any[] | null;
  dbRestZones: any[] | null;
}

export function filterStaffRaw<T extends StaffRaw>(raw: T, scope: CampusScope, userCampuses: Map<string, string[]> = new Map()): T {
  if (scope.all) return raw;
  const inScope = new Set(scope.campusIds);
  const has = (c: unknown) => typeof c === "string" && inScope.has(c);
  const keepOwned = (r: any) => r?.campus_id === undefined || r?.campus_id === null ? true : has(r.campus_id);

  const routes = (raw.dbRoutes || []).filter((r) => has(r.campus_id) || has(r.origin_campus_id) || has(r.destination_campus_id));
  const routeIds = new Set(routes.map((r) => r.id));
  const routeStops = (raw.dbRouteStops || []).filter((rs) => routeIds.has(rs.route_id));
  const routeStopIds = new Set(routeStops.map((rs) => rs.stop_id));
  const buses = (raw.dbBuses || []).filter(keepOwned);
  const busIds = new Set(buses.map((b) => b.id));
  const trips = (raw.dbTrips || []).filter((t) => routeIds.has(t.route_id) || (t.bus_id != null && busIds.has(t.bus_id) && !t.route_id));
  const tripIds = new Set(trips.map((t) => t.id));
  const tripShiftIds = new Set(trips.map((t) => t.shift_id).filter(Boolean));

  return {
    ...raw,
    dbCampuses: (raw.dbCampuses || []).filter((c) => has(c.id)),
    dbRoutes: routes,
    dbRouteStops: routeStops,
    dbStops: (raw.dbStops || []).filter((s) => has(s.campus_id) || routeStopIds.has(s.id)),
    // Students without a campus yet (new sign-ups) stay visible so an admin can set their campus.
    dbStudents: (raw.dbStudents || []).filter((s) => !s.campus_id || has(s.campus_id)),
    dbClasses: (raw.dbClasses || []).filter((c) => has(c.campus_id)),
    dbRestZones: (raw.dbRestZones || []).filter(keepOwned),
    dbBuses: buses,
    // A shift is kept when it is on one of your campuses, or a run in your scope uses it (the shift's own campus
    // may differ from the route's, e.g. set to the then-primary campus by migration 20261217).
    dbShifts: (raw.dbShifts || []).filter((sh) => keepOwned(sh) || tripShiftIds.has(sh.id)),
    dbTrips: trips,
    dbBookings: (raw.dbBookings || []).filter((b) => b.trip_id && tripIds.has(b.trip_id)),
    dbUsers: (raw.dbUsers || []).filter((u) => {
      const assigned = userCampuses.get(u.id);
      if (assigned?.length) return assigned.some(has);
      if (u.campus_id) return has(u.campus_id);
      return true;
    }),
  };
}
