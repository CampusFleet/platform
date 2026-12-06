/** Types shared by the Combine buses screen (TransportManagerMergesView and its tabs). */
export interface MergeSuggestion {
  id: string;
  orchestrationType?: "INTRA_CORRIDOR_DISASSEMBLY" | "ROUTE_STITCH_CONSOLIDATION";
  mergePointId?: string;
  mergePointCode?: string;
  mergePointName?: string;
  routeId: string;
  routeName: string;
  secondaryRouteId?: string;
  secondaryRouteName?: string;
  stitchedRouteName?: string;
  sourceBusId: string;
  sourceBusName: string;
  sourceOccupancy: number;
  targetBusId: string;
  targetBusName: string;
  targetOccupancy: number;
  targetCapacity: number;
  combinedOccupancy: number;
  remainingSeats: number;
  activeStopIds?: string[];
  bypassedStopIds?: string[];
  estimatedDetourMinutes?: number;
  fuelSavedLiters?: number;
  prunedAbsenteeCount?: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  rejectionReason?: string;
  suggestedBy: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface MergePoint {
  id: string;
  code: string;
  name: string;
  routeId: string;
  routeName: string;
  stopId: string;
  stopName: string;
  description?: string;
  isActive: boolean;
}

export interface DispatchConfig {
  min_occupancy_percent: number;
  max_wait_minutes: number;
  progressive_dispatch_enabled: boolean;
}

export interface DispatchBus {
  id: string;
  busNumber: string;
  plateNumber: string;
  routeId: string;
  routeName: string;
  capacity: number;
  occupancy: number;
  occupancyPercent: number;
  status: string;
  meetsOccupancy: boolean;
  isReadyToDispatch: boolean;
  dispatchStatus: "DISPATCHED" | "READY_TO_DISPATCH" | "BOARDING";
}

export interface ReconciliationRun {
  id: string;
  reconciled_date: string;
  total_incoming_attendees: number;
  total_absentees_pruned: number;
  initial_outgoing_passengers: number;
  reconciled_outgoing_passengers: number;
  opportunities_detected: number;
  fuel_saved_liters: number;
  created_at: string;
}

export interface TransportManagerMergesProps {
  initialSuggestions?: MergeSuggestion[];
  initialMergePoints?: MergePoint[];
}
