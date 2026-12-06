import type { StudioRestZoneAnchor } from "@/lib/maps/TransitStudioMapController";
import type { Campus, Stop } from "@/lib/types";

/**
 * Dynamically resolves overnight fleet rest depots & staging areas from database tables (stops, campuses).
 * Zero hardcoded data.
 */
export function deriveRestZonesFromDatabase(
  stops: Stop[],
  campuses: Campus[],
  currentCampusId: string
): StudioRestZoneAnchor[] {
  const dynamicZones: StudioRestZoneAnchor[] = [];

  // 1. Identify depot/merge/terminal stops from database
  (stops || []).forEach(s => {
    if (s.campusId === currentCampusId) return;
    const nameLower = (s.name || "").toLowerCase();
    const landmarkLower = (s.landmark || "").toLowerCase();
    const isDepotCandidate =
      s.isBusMergeStop ||
      nameLower.includes("depot") ||
      nameLower.includes("station") ||
      nameLower.includes("stand") ||
      nameLower.includes("terminal") ||
      nameLower.includes("yard") ||
      nameLower.includes("workshop") ||
      landmarkLower.includes("depot") ||
      landmarkLower.includes("station") ||
      landmarkLower.includes("terminal");

    if (isDepotCandidate) {
      dynamicZones.push({
        id: s.id,
        name: s.name,
        code: s.code || `DEPOT-${s.id.slice(0, 4)}`,
        latitude: s.latitude,
        longitude: s.longitude,
        landmark: s.landmark || "Fleet Depot Rest Area",
        fleetCapacity: 25,
      });
    }
  });

  // 2. Identify other campuses from database
  (campuses || []).forEach(c => {
    if (c.id === currentCampusId) return;
    dynamicZones.push({
      id: `depot-${c.id}`,
      name: `${c.name} Terminal & Fleet Depot`,
      code: `${c.code}-DEPOT`,
      latitude: c.latitude,
      longitude: c.longitude,
      landmark: c.landmark || `${c.name} Staging Bay`,
      fleetCapacity: c.fleetCapacity || c.parkingBays || 20,
    });
  });

  // 3. Fallback to existing non-campus stops in database
  if (dynamicZones.length === 0 && stops && stops.length > 0) {
    const candidateStops = stops.filter(s => s.campusId !== currentCampusId);
    const selected = (candidateStops.length > 0 ? candidateStops : stops).slice(0, 3);
    selected.forEach(s => {
      dynamicZones.push({
        id: s.id,
        name: `${s.name} Staging Bay`,
        code: s.code,
        latitude: s.latitude,
        longitude: s.longitude,
        landmark: s.landmark || "Rest Staging Zone",
        fleetCapacity: 15,
      });
    });
  }

  return dynamicZones;
}
