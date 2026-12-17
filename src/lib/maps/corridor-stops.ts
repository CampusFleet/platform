/**
 * Pure helpers for corridor studio stop ordering, campus/depot separation, backtrack detection,
 * depot campus filtering, and InfoWindow HTML escaping. Safe on server and client.
 *
 * Follows GTFS / ODS separation:
 * - Revenue route = boardable stops + campus terminal (in true travel order).
 * - Depot deadhead = pull-out / pull-in leg between depot and outer stop, never mixed into revenue km/min.
 */
import { calculateHaversineDistanceKm } from "@/lib/eta-calculator";
import type { Campus, Route, RouteKind, Stop } from "@/lib/types";

export type RouteDirection = "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME" | "CAMPUS_TO_CAMPUS" | "CIRCULAR";

export interface CoordPoint {
  latitude: number;
  longitude: number;
}

export interface StudioStopLike extends CoordPoint {
  id: string;
  name: string;
  code: string;
  landmark?: string;
  zoneId?: string;
  zoneCode?: string;
  dwellMinutes?: number;
  order: number;
  isBusMergeStop?: boolean;
}

export interface StudioDepotLike extends CoordPoint {
  id: string;
  name: string;
  code: string;
  landmark?: string;
  fleetCapacity?: number;
  campusId?: string;
}

export function isValidCoord(lat: unknown, lng: unknown): boolean {
  const la = Number(lat);
  const ln = Number(lng);
  return Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0);
}

/** Escapes dynamic text before embedding in Google Maps InfoWindow HTML strings. */
export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return ch;
    }
  });
}

export function distanceMetersBetween(a: CoordPoint, b: CoordPoint): number {
  return calculateHaversineDistanceKm(a.latitude, a.longitude, b.latitude, b.longitude) * 1000;
}

/** True when a stop is the campus terminal itself (by ID, code, or within 150 m of the gate). */
export function isCampusTerminalStop(
  stop: { id?: string; code?: string; latitude: number; longitude: number },
  campus: { id: string; code?: string; latitude: number; longitude: number }
): boolean {
  if (!isValidCoord(campus.latitude, campus.longitude)) return false;
  if (stop.id === campus.id || stop.id === `stop-${campus.id}`) return true;
  if (campus.code && stop.code && stop.code.toUpperCase() === campus.code.toUpperCase()) return true;
  return distanceMetersBetween(stop, campus) <= 150;
}

/** Exact ID/code match only so real boarding stops near a depot are never stripped. */
function findMatchingDepotByIdentity<T extends StudioDepotLike>(
  stop: { id?: string; code?: string },
  depots: T[]
): T | null {
  for (const d of depots) {
    if (stop.id === d.id || stop.id === `stop-${d.id}` || d.id === `depot-${stop.id}`) return d;
    if (d.code && stop.code && stop.code.toUpperCase() === d.code.toUpperCase()) return d;
  }
  return null;
}

/** Depots belonging strictly to `campusId` (prevents cross-campus depot selection). */
export function filterDepotsForCampus<T extends { campusId?: string | null }>(depots: T[], campusId: string | null | undefined): T[] {
  if (!campusId) return [];
  return (depots || []).filter((d) => d.campusId === campusId);
}

/**
 * Normalizes a route's stops into intermediate revenue stops (excluding terminal campus stops and
 * any legacy synthetic depot stop rows) and resolves the route's real assigned depot (never defaulting to depots[0]).
 */
export function normalizeStudioRouteStops<D extends StudioDepotLike>(
  route: Pick<Route, "routeKind" | "stops" | "restZoneId" | "destinationCampusId" | "campusId">,
  catalogStops: Stop[],
  campus: Pick<Campus, "id" | "code" | "latitude" | "longitude">,
  campusDepots: D[],
  destinationCampus?: Pick<Campus, "id" | "code" | "latitude" | "longitude"> | null
): {
  stops: StudioStopLike[];
  matchedDepot: D | null;
} {
  const byId = new Map((catalogStops || []).map((s) => [s.id, s]));
  const orderedRaw = [...(route.stops || [])].sort(
    (a, b) => Number(a.stopOrder ?? (a as any).stopSequence ?? 0) - Number(b.stopOrder ?? (b as any).stopSequence ?? 0)
  );

  const mapped: StudioStopLike[] = [];
  for (const rs of orderedRaw) {
    const rawStop =
      rs.stop ||
      byId.get(rs.stopId) ||
      (isValidCoord((rs as any).latitude, (rs as any).longitude)
        ? {
            id: rs.stopId,
            name: (rs as any).name || "Stop",
            code: (rs as any).code || "",
            latitude: Number((rs as any).latitude),
            longitude: Number((rs as any).longitude),
            landmark: (rs as any).landmark || "",
            zoneId: (rs as any).zoneId || undefined,
            zoneCode: (rs as any).zoneCode || "",
            isBusMergeStop: Boolean((rs as any).isBusMergeStop),
          }
        : null);
    if (!rawStop || !isValidCoord(rawStop.latitude, rawStop.longitude)) continue;
    mapped.push({
      id: rawStop.id,
      name: rawStop.name,
      code: rawStop.code,
      latitude: Number(rawStop.latitude),
      longitude: Number(rawStop.longitude),
      landmark: rawStop.landmark || "",
      zoneId: (rawStop as any).zoneId || byId.get(rawStop.id)?.zoneId || undefined,
      zoneCode: rawStop.zoneCode || byId.get(rawStop.id)?.zoneCode || "",
      isBusMergeStop: Boolean(rawStop.isBusMergeStop || (rs as any).isBusMergeStop),
      dwellMinutes: Number(rs.bufferTimeMinutes) > 0 ? Number(rs.bufferTimeMinutes) : 2,
      order: mapped.length + 1,
    });
  }

  let intermediates = mapped;
  let legacyDepot: D | null = null;
  const isC2C = route.routeKind === "INTER_CAMPUS";

  // Strip legacy synthetic depot stops and terminal campus stop(s) from ends.
  if (isC2C) {
    while (intermediates.length > 0 && isCampusTerminalStop(intermediates[0], campus)) {
      intermediates = intermediates.slice(1);
    }
    if (destinationCampus) {
      while (intermediates.length > 0 && isCampusTerminalStop(intermediates[intermediates.length - 1], destinationCampus)) {
        intermediates = intermediates.slice(0, -1);
      }
    }
  } else {
    let trimmed = true;
    while (trimmed && intermediates.length > 0) {
      trimmed = false;
      const firstDepot = findMatchingDepotByIdentity(intermediates[0], campusDepots);
      if (firstDepot) {
        legacyDepot = legacyDepot || firstDepot;
        intermediates = intermediates.slice(1);
        trimmed = true;
        continue;
      }
      const lastDepot = findMatchingDepotByIdentity(intermediates[intermediates.length - 1], campusDepots);
      if (lastDepot) {
        legacyDepot = legacyDepot || lastDepot;
        intermediates = intermediates.slice(0, -1);
        trimmed = true;
        continue;
      }
      if (isCampusTerminalStop(intermediates[0], campus)) {
        intermediates = intermediates.slice(1);
        trimmed = true;
        continue;
      }
      if (isCampusTerminalStop(intermediates[intermediates.length - 1], campus)) {
        intermediates = intermediates.slice(0, -1);
        trimmed = true;
      }
    }
  }

  let matchedDepot: D | null = null;
  if (!isC2C) {
    if (route.restZoneId) {
      matchedDepot = campusDepots.find((d) => d.id === route.restZoneId) || null;
    }
    if (!matchedDepot && legacyDepot) {
      matchedDepot = legacyDepot;
    }
  }

  return {
    stops: intermediates.map((s, idx) => ({ ...s, order: idx + 1 })),
    matchedDepot,
  };
}

/**
 * Separates revenue corridor polyline points from optional depot deadhead leg points.
 * - HOME_TO_CAMPUS: revenue = [...stops, campus]; deadhead = [depot, stops[0]]
 * - CAMPUS_TO_HOME: revenue = [campus, ...stops]; deadhead = [stops[last], depot]
 * - CAMPUS_TO_CAMPUS: revenue = [originCampus, ...stops, destinationCampus] (when destinationCampus given)
 */
export function buildStudioPathPoints(
  campus: CoordPoint | null,
  stops: CoordPoint[],
  direction: RouteDirection,
  depot: CoordPoint | null,
  destinationCampus?: CoordPoint | null
): {
  revenuePoints: { lat: number; lng: number }[];
  depotLegPoints: { lat: number; lng: number }[];
} {
  const toPt = (p: CoordPoint) => ({ lat: Number(p.latitude), lng: Number(p.longitude) });
  const validStops = stops.filter((s) => isValidCoord(s.latitude, s.longitude));
  const validCampus = campus && isValidCoord(campus.latitude, campus.longitude) ? campus : null;
  const validDestCampus = destinationCampus && isValidCoord(destinationCampus.latitude, destinationCampus.longitude) ? destinationCampus : null;
  const validDepot = depot && isValidCoord(depot.latitude, depot.longitude) ? depot : null;

  let revenuePoints: { lat: number; lng: number }[] = [];
  if (direction === "CAMPUS_TO_CAMPUS") {
    if (validCampus && validDestCampus) {
      revenuePoints = [toPt(validCampus), ...validStops.map(toPt), toPt(validDestCampus)];
    } else {
      revenuePoints = validStops.length >= 2 ? validStops.map(toPt) : [...(validCampus ? [toPt(validCampus)] : []), ...validStops.map(toPt)];
    }
  } else if (direction === "CAMPUS_TO_HOME") {
    revenuePoints = [...(validCampus ? [toPt(validCampus)] : []), ...validStops.map(toPt)];
  } else {
    revenuePoints = [...validStops.map(toPt), ...(validCampus ? [toPt(validCampus)] : [])];
  }

  let depotLegPoints: { lat: number; lng: number }[] = [];
  if (validDepot && validStops.length > 0 && direction !== "CAMPUS_TO_CAMPUS") {
    depotLegPoints =
      direction === "CAMPUS_TO_HOME"
        ? [toPt(validStops[validStops.length - 1]), toPt(validDepot)]
        : [toPt(validDepot), toPt(validStops[0])];
  }

  return { revenuePoints, depotLegPoints };
}

export interface BacktrackWarning {
  index: number;
  stopId: string;
  stopName: string;
  prevStopName: string;
  jumpKm: number;
}

/**
 * Flags consecutive stops whose straight-line distance to campus jumps in the wrong direction
 * by more than `toleranceMeters` (default 1000 m to allow hill switchbacks).
 */
export function detectBacktrackStops(
  stops: StudioStopLike[],
  campus: CoordPoint,
  direction: RouteDirection,
  toleranceMeters = 1000
): BacktrackWarning[] {
  if (direction === "CAMPUS_TO_CAMPUS" || direction === "CIRCULAR" || stops.length < 2 || !isValidCoord(campus.latitude, campus.longitude)) {
    return [];
  }
  const warnings: BacktrackWarning[] = [];
  for (let i = 1; i < stops.length; i++) {
    const prevDist = distanceMetersBetween(stops[i - 1], campus);
    const currDist = distanceMetersBetween(stops[i], campus);
    const delta = direction === "CAMPUS_TO_HOME" ? prevDist - currDist : currDist - prevDist;
    if (delta > toleranceMeters) {
      warnings.push({
        index: i,
        stopId: stops[i].id,
        stopName: stops[i].name,
        prevStopName: stops[i - 1].name,
        jumpKm: Math.round((delta / 1000) * 10) / 10,
      });
    }
  }
  return warnings;
}

/** Moves a stop inside `stops` to 1-based `targetOrder` and renumbers 1..N. */
export function reorderStopToPosition<T extends { id: string; order: number }>(
  stops: T[],
  stopId: string,
  targetOrder: number
): T[] {
  const idx = stops.findIndex((s) => s.id === stopId);
  if (idx < 0) return stops;
  const clamped = Math.max(0, Math.min(stops.length - 1, Math.round(targetOrder) - 1));
  if (clamped === idx) return stops.map((s, i) => ({ ...s, order: i + 1 }));
  const next = [...stops];
  const [moved] = next.splice(idx, 1);
  next.splice(clamped, 0, moved);
  return next.map((s, i) => ({ ...s, order: i + 1 }));
}

/** Resolves an existing DB terminal stop for a campus (or returns a draft terminal anchor when none is saved yet). */
export function resolveCampusTerminalStop(
  campus: Pick<Campus, "id" | "name" | "code" | "latitude" | "longitude" | "landmark" | "address" | "geofenceRadiusMeters">,
  currentStops: Stop[]
): { stop: Stop; isDraft: boolean } {
  const existing = (currentStops || []).find((s) => isCampusTerminalStop(s, campus));
  if (existing) return { stop: existing, isDraft: false };
  return {
    stop: {
      id: `campus-stop-${campus.id}`,
      name: `${campus.name} Terminal`,
      code: campus.code,
      latitude: campus.latitude,
      longitude: campus.longitude,
      landmark: campus.landmark || campus.address || `${campus.name} Hub`,
      geofenceRadiusMeters: campus.geofenceRadiusMeters || 100,
      campusId: campus.id,
      zoneCode: "ZONE_B",
    },
    isDraft: true,
  };
}

/** Counts how many corridors reference each stop ID (for shared-stop visibility). */
export function buildStopRouteCountMap(routes: Array<{ stops?: Array<{ stopId: string }> }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of routes || []) {
    const seenInRoute = new Set<string>();
    for (const rs of r.stops || []) {
      if (rs.stopId && !seenInRoute.has(rs.stopId)) {
        seenInRoute.add(rs.stopId);
        counts.set(rs.stopId, (counts.get(rs.stopId) || 0) + 1);
      }
    }
  }
  return counts;
}

/** Finds existing catalog stops within `maxMeters` of `point` so shared roads reuse old stops. */
export function findNearbyCatalogStops<T extends CoordPoint & { id: string; code?: string }>(
  point: CoordPoint,
  catalogStops: T[],
  excludedIds?: Set<string>,
  maxMeters = 250
): Array<{ stop: T; distanceMeters: number }> {
  if (!isValidCoord(point.latitude, point.longitude)) return [];
  const matches: Array<{ stop: T; distanceMeters: number }> = [];
  for (const stop of catalogStops || []) {
    if (excludedIds?.has(stop.id)) continue;
    if (!isValidCoord(stop.latitude, stop.longitude)) continue;
    const d = distanceMetersBetween(point, stop);
    if (d <= maxMeters) {
      matches.push({ stop, distanceMeters: Math.round(d) });
    }
  }
  return matches.sort((a, b) => a.distanceMeters - b.distanceMeters);
}

/** Exact Held-Karp (n <= 10) or Nearest-Neighbor + 2-opt open path outward from `campus`, then oriented by direction. */
export function suggestStopOrder<T extends StudioStopLike>(
  stops: T[],
  campus: CoordPoint,
  direction: RouteDirection,
  depot?: CoordPoint | null
): T[] {
  if (stops.length <= 1 || direction === "CAMPUS_TO_CAMPUS" || direction === "CIRCULAR" || !isValidCoord(campus.latitude, campus.longitude)) {
    return stops.map((s, i) => ({ ...s, order: i + 1 }));
  }

  const n = stops.length;
  const distCampus = stops.map((s) => distanceMetersBetween(campus, s));
  const distMat: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => (i === j ? 0 : distanceMetersBetween(stops[i], stops[j])))
  );
  // Subtle depot tie-breaker only breaks near-identical paths so outer terminus faces depot when helpful.
  const validDepot = depot && isValidCoord(depot.latitude, depot.longitude) ? depot : null;
  const depotBias = stops.map((s) => (validDepot ? 0.05 * distanceMetersBetween(s, validDepot) : 0));

  let outwardIdx: number[] = [];

  if (n <= 10) {
    // Bitmask DP: outward chain starting at campus -> stops[i] -> ... -> stops[last]
    const totalMasks = 1 << n;
    const INF = Number.POSITIVE_INFINITY;
    const dp = new Float64Array(totalMasks * n).fill(INF);
    const parent = new Int16Array(totalMasks * n).fill(-1);

    for (let i = 0; i < n; i++) {
      dp[(1 << i) * n + i] = distCampus[i];
    }

    for (let mask = 1; mask < totalMasks; mask++) {
      for (let last = 0; last < n; last++) {
        if ((mask & (1 << last)) === 0) continue;
        const curCost = dp[mask * n + last];
        if (!Number.isFinite(curCost)) continue;
        for (let nxt = 0; nxt < n; nxt++) {
          if (mask & (1 << nxt)) continue;
          const nextMask = mask | (1 << nxt);
          const cand = curCost + distMat[last][nxt];
          const key = nextMask * n + nxt;
          if (cand < dp[key]) {
            dp[key] = cand;
            parent[key] = last;
          }
        }
      }
    }

    const fullMask = totalMasks - 1;
    let bestEnd = 0;
    let bestCost = INF;
    for (let last = 0; last < n; last++) {
      const c = dp[fullMask * n + last] + depotBias[last];
      if (c < bestCost) {
        bestCost = c;
        bestEnd = last;
      }
    }

    let mask = fullMask;
    let cur = bestEnd;
    while (cur !== -1) {
      outwardIdx.push(cur);
      const prev = parent[mask * n + cur];
      mask ^= 1 << cur;
      cur = prev;
    }
    outwardIdx.reverse();
  } else {
    // Nearest-neighbor starting from campus + 2-opt open-path refinement keeping campus anchor fixed at front.
    const used = new Uint8Array(n);
    let first = 0;
    for (let i = 1; i < n; i++) {
      if (distCampus[i] < distCampus[first]) first = i;
    }
    outwardIdx = [first];
    used[first] = 1;
    while (outwardIdx.length < n) {
      const last = outwardIdx[outwardIdx.length - 1];
      let bestNext = -1;
      let bestDist = Infinity;
      for (let j = 0; j < n; j++) {
        if (!used[j] && distMat[last][j] < bestDist) {
          bestDist = distMat[last][j];
          bestNext = j;
        }
      }
      if (bestNext === -1) break;
      used[bestNext] = 1;
      outwardIdx.push(bestNext);
    }

    const edgeLen = (a: number, b: number) => distMat[a][b];
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          const prevCost =
            (i === 0 ? distCampus[outwardIdx[0]] : edgeLen(outwardIdx[i - 1], outwardIdx[i])) +
            (j === n - 1 ? 0 : edgeLen(outwardIdx[j], outwardIdx[j + 1]));
          const newCost =
            (i === 0 ? distCampus[outwardIdx[j]] : edgeLen(outwardIdx[i - 1], outwardIdx[j])) +
            (j === n - 1 ? 0 : edgeLen(outwardIdx[i], outwardIdx[j + 1]));
          if (newCost + 1 < prevCost) {
            outwardIdx.splice(i, j - i + 1, ...outwardIdx.slice(i, j + 1).reverse());
            improved = true;
          }
        }
      }
    }
  }

  const orderedIdx = direction === "CAMPUS_TO_HOME" ? outwardIdx : [...outwardIdx].reverse();
  return orderedIdx.map((idx, pos) => ({ ...stops[idx], order: pos + 1 }));
}

export type CorridorPattern = RouteKind;

/**
 * Selects the best overnight depot (`rest_zone`) on the campus automatically:
 * - Inter-campus shuttles do not use a local overnight depot (`null`).
 * - Single-depot campuses immediately select that depot.
 * - Multi-depot campuses select the depot closest to the corridor's outer terminus stop.
 */
export function selectNearestCampusDepot<D extends StudioDepotLike>(
  stops: CoordPoint[],
  previewDirectionOrKind: RouteDirection | RouteKind,
  depots: D[],
  campusId: string | null | undefined
): D | null {
  if (previewDirectionOrKind === "CAMPUS_TO_CAMPUS" || previewDirectionOrKind === "INTER_CAMPUS") return null;
  const eligible = filterDepotsForCampus(depots, campusId);
  if (eligible.length === 0) return null;
  if (eligible.length === 1) return eligible[0];

  const validStops = (stops || []).filter((s) => isValidCoord(s.latitude, s.longitude));
  if (validStops.length === 0) return eligible[0];

  const outerStop =
    previewDirectionOrKind === "CAMPUS_TO_HOME"
      ? validStops[validStops.length - 1]
      : validStops[0];

  let best = eligible[0];
  let bestDist = Infinity;
  for (const d of eligible) {
    if (!isValidCoord(d.latitude, d.longitude)) continue;
    const dist = distanceMetersBetween(outerStop, d);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

/**
 * Converts Studio preview state into canonical DB storage:
 * Commuter corridors share one bidirectional row ordered Outer -> Campus (`routeKind: "COMMUTER"`),
 * regardless of whether the admin was previewing Incoming or Outgoing runs.
 */
export function canonicalizeCorridorForSave<T extends StudioStopLike>(
  stops: T[],
  previewDirection: RouteDirection,
  routeKind: RouteKind
): { routeKind: RouteKind; stops: T[] } {
  if (routeKind === "INTER_CAMPUS") {
    return {
      routeKind: "INTER_CAMPUS",
      stops: stops.map((s, idx) => ({ ...s, order: idx + 1 })),
    };
  }
  // COMMUTER: canonical DB sequence is morning pickup order (Outer -> Campus)
  const canonicalStops = previewDirection === "CAMPUS_TO_HOME" ? [...stops].reverse() : [...stops];
  return {
    routeKind: "COMMUTER",
    stops: canonicalStops.map((s, idx) => ({ ...s, order: idx + 1 })),
  };
}
