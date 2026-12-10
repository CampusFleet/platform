import type { Route, Stop } from "@/lib/types";

/** Which stops the corridor map's Students layer measures walking distance against. */
export type DemandScope = "ROUTE" | "ALL";

export interface DemandCandidateStop {
  name: string;
  lat: number;
  lng: number;
  /** Route the stop belongs to (shown in the student pin popup in "All routes" mode). */
  routeName?: string;
}

function routeCampusIds(r: Route): string[] {
  return [r.campusId, r.originCampusId, r.destinationCampusId].filter((v): v is string => Boolean(v));
}

/**
 * Stops of every active route serving `campusId`, for the "All routes" scope.
 * Routes with no campus link are included only when no route in the list has one
 * (older data). Stops without valid coordinates are skipped; nothing is invented.
 */
export function networkDemandStops(routes: Route[], campusId: string, stops: Stop[] = []): DemandCandidateStop[] {
  const anyLinked = routes.some((r) => routeCampusIds(r).length > 0);
  const byId = new Map(stops.map((s) => [s.id, s]));
  const out: DemandCandidateStop[] = [];
  for (const r of routes) {
    if (r.isActive === false) continue;
    const ids = routeCampusIds(r);
    if (anyLinked ? !ids.includes(campusId) : false) continue;
    for (const rs of r.stops || []) {
      const s = rs.stop || byId.get(rs.stopId);
      const lat = Number(s?.latitude);
      const lng = Number(s?.longitude);
      if (!s || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
      out.push({ name: s.name, lat, lng, routeName: r.name });
    }
  }
  return out;
}
