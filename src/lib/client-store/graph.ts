import {
  buildStopGraph,
  computeNetworkStats,
  recommendBestRoute,
  type NetworkStats,
  type RouteRecommendation,
  type StopGraph,
} from "../route-optimizer";
import type { Campus, Route, RouteStop, Stop } from "../types";

/**
 * Pure helpers behind store.recommendRoute / store.getNetworkStats.
 * Campuses are added to the stop network as terminal stops so routes end at the campus.
 */

export interface NetworkInput {
  stops: Stop[];
  routes: Route[];
  campuses: Campus[];
}

/**
 * The campus to use when nothing says which one: the given campus, else the only campus. With several
 * campuses and no hint there is no default (there is no "primary" campus any more).
 */
export function defaultCampusOf(campuses: Campus[], campusId?: string | null): Campus | undefined {
  if (campusId) {
    const c = campuses.find((x) => x.id === campusId);
    if (c) return c;
  }
  return campuses.length === 1 ? campuses[0] : undefined;
}

function campusAsStop(c: Campus): Stop {
  return {
    id: c.id,
    name: c.name,
    code: c.code,
    latitude: c.latitude,
    longitude: c.longitude,
    landmark: c.landmark || c.address || c.name,
    geofenceRadiusMeters: c.geofenceRadiusMeters || 150,
    campusId: c.id,
    zoneCode: "ZONE_CAMPUS",
  };
}

/** All stops plus one terminal stop per campus (no campuses → just the stops). */
export function stopsIncludingCampuses({ stops, campuses }: NetworkInput): Stop[] {
  const existingIds = new Set(stops.map((s) => s.id));
  return [...stops, ...campuses.filter((c) => !existingIds.has(c.id)).map(campusAsStop)];
}

/** Commuter corridors end at their campus terminal; inter-campus shuttles manage both campus nodes explicitly. */
export function routesWithCampusTerminus({ routes, campuses }: NetworkInput): Route[] {
  const fallback = defaultCampusOf(campuses);
  return routes.map((r) => {
    if (!r.isActive || !r.stops || r.stops.length === 0) return r;
    const target =
      ((r as any).destinationCampusId ? campuses.find((c) => c.id === (r as any).destinationCampusId) : null) ||
      ((r as any).campusId ? campuses.find((c) => c.id === (r as any).campusId) : null) ||
      fallback;
    if (!target) return r;
    if (r.routeKind === "INTER_CAMPUS") return r;
    const sorted = [...r.stops].sort((a, b) => a.stopOrder - b.stopOrder);
    const last = sorted[sorted.length - 1];
    if (!last || last.stopId === target.id) return r;
    const terminus: RouteStop = {
      stopId: target.id,
      stopOrder: last.stopOrder + 1,
      arrivalOffsetMinutes: (last.arrivalOffsetMinutes || 0) + 15,
      bufferTimeMinutes: 5,
      stop: campusAsStop(target),
    };
    return { ...r, stops: [...r.stops, terminus] };
  });
}

export function buildNetworkGraph(input: NetworkInput): StopGraph {
  return buildStopGraph(routesWithCampusTerminus(input), stopsIncludingCampuses(input));
}

/** Nearest stops to a home location with the shortest ride to the campus; [] when no campus is known. */
export function recommendRoutes(
  input: NetworkInput,
  graph: StopGraph,
  homeLat: number,
  homeLng: number,
  campusId: string | undefined
): RouteRecommendation[] {
  if (!campusId) return [];
  return recommendBestRoute(homeLat, homeLng, campusId, stopsIncludingCampuses(input), routesWithCampusTerminus(input), graph);
}

export function networkStats(graph: StopGraph): NetworkStats {
  return computeNetworkStats(graph);
}
