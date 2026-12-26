export type UserRole = "super_admin" | "admin" | "student" | "driver" | "conductor" | "transport_manager" | "teacher" | "transport_admin" | "transport_engineer" | "developer";

export type BookingStatus = "CONFIRMED" | "WAITLISTED" | "CANCELLED" | "BOARDED" | "ALIGHTED" | "ABSENT" | "NO_SHOW";

export type RoamingStatus = "CONFIRMED" | "ROAMING" | "ONBOARD_CONFIRMED" | "RUNNING_TO_BUS";

export type TripStatus = "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED" | "DELAYED";

export type ShiftType = "MORNING" | "AFTERNOON" | "EVENING" | "CUSTOM" | string;

export type VehicleStatus = "ACTIVE" | "MAINTENANCE" | "INACTIVE" | "DECOMMISSIONED" | "MERGED" | "STANDBY_DISASSEMBLED";

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "REFUNDED" | "WAIVED";

export type AttendanceMethod = "QR_SCAN" | "BIOMETRIC_DEVICE" | "MANUAL_OVERRIDE" | "BIOMETRIC_FACE_ID";

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: UserRole;
  avatarUrl?: string;
  createdAt: string;
}

export interface UserAccount {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  provider: string;
  phone?: string | null;
  campusId?: string;
  /** @deprecated Use campusId instead */
  campus?: string;
  avatarUrl?: string;
  createdAt: string;
}

export interface Campus {
  id: string;
  name: string;
  code: string;
  address?: string;
  landmark?: string;
  city?: string;
  latitude: number;
  longitude: number;
  geofenceRadiusMeters: number;
  fleetCapacity?: number;
  parkingBays?: number;
  contactPhone?: string;
  contactEmail?: string;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface RestZone {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark?: string;
  fleetCapacity?: number;
  operatingHours?: string;
  campusId?: string;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Stop {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark: string;
  geofenceRadiusMeters: number;
  campusId?: string;
  /** @deprecated Use campusId instead */
  campus?: string;
  isBusMergeStop?: boolean;
  zoneId?: string;
  zoneCode?: string;
}

export interface RouteStop {
  stopId: string;
  stopOrder: number;
  arrivalOffsetMinutes: number;
  bufferTimeMinutes: number;
  stop: Stop;
}

export interface EnrichedPickupStop {
  id: string;
  stopId: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  landmark: string;
  distanceKm: number;
  walkTimeMins: number;
  zoneId?: string;
  zoneCode: string;
  zoneName: string;
  semesterFee: number;
  routeId?: string;
  routeName: string;
  routeCode?: string;
  arrivalOffsetMinutes?: number;
  isPrimary?: boolean;
  isAutoAssigned?: boolean;
  isZoneMatching?: boolean;
}

export type RouteKind = "COMMUTER" | "INTER_CAMPUS";

export interface Route {
  id: string;
  code: string;
  name: string;
  description: string;
  routeKind: RouteKind;
  color: string;
  isActive: boolean;
  stops: RouteStop[];
  totalDistanceKm: number;
  estimatedDurationMins: number;
  campusId?: string;
  originCampusId?: string;
  destinationCampusId?: string;
  restZoneId?: string | null;
}

export interface BusSeat {
  id: string;
  busId: number;
  seatNumber: string; // e.g., "1A", "1B", "2A", "2B"
  deck: "LOWER" | "UPPER";
  isAccessible?: boolean;
}

export interface Bus {
  id: number;
  busNumber: number; // e.g. 2, 51
  registrationNo: string; // e.g. "DL-01-AB-1234"
  model: string; // e.g. "Tata Starbus Ultra 40-Seater"
  capacity: number;
  seatLayout: "2x2" | "2x3" | "3x2" | "NONE" | string;
  totalRows?: number; // Configured length (number of seating rows)
  status: VehicleStatus;
  gpsDeviceId: string;
  rfidDeviceId?: string;
  insuranceExpiry: string;
  maintenanceDueDate: string;
  currentRouteId?: string;
  teacherSeatsCount?: number;
  /** Real seats (buses.seat_map, src/lib/seat-map.ts); null = generated grid. */
  seatMap?: import("./seat-map").SeatMap | null;
}

export interface Shift {
  id: string;
  name: string;
  shiftType: ShiftType;
  direction: TripDirection; // e.g. "HOME_TO_CAMPUS"
  startTime: string; // "07:30"
  endTime: string;   // "09:00"
  bookingCutoffMins: number; // Cutoff prior to departure (e.g. 45 mins)
  isSpecial?: boolean;
  isPlacement?: boolean;
  /** False once retired (switched off because past trips reference it). Omitted counts as active. */
  isActive?: boolean;
  /** New times saved "from tomorrow" (shifts.pending_change, migration 20261227); null fields keep the current value. */
  pendingChange?: ShiftPendingChange | null;
}

export interface ShiftPendingChange {
  /** YYYY-MM-DD the new times apply from. */
  from: string;
  startTime: string | null;
  endTime: string | null;
  bookingCutoffMins: number | null;
}

export interface SpecialShiftAllocation {
  id: string;
  shiftId: string;
  studentId: string;
  tripId?: string;
  notes?: string;
  allocatedBy?: string;
  createdAt?: string;
  /** PENDING = waiting for super admin approval (between campuses); REJECTED stays listed with the reason. */
  status?: "PENDING" | "APPROVED" | "REJECTED";
  decisionReason?: string;
}

export type ShiftDirection = "HOME_TO_CAMPUS" | "CAMPUS_TO_HOME";
export type TripDirection = ShiftDirection | "CAMPUS_TO_CAMPUS";
export type TripScheduleType = "EVERY_DAY" | "MON_FRI" | "ONE_DAY" | "CUSTOM";
export type TripKind = "REGULAR" | "SPECIAL" | "INTER_CAMPUS";

export interface Trip {
  id: string;
  tripCode: string;
  routeId: string;
  busId: number;
  shiftId: string;
  driverId: string;
  conductorId: string;
  tripDate: string; // YYYY-MM-DD
  status: TripStatus;
  startedAt?: string;
  completedAt?: string;
  delayMinutes: number;
  manifestLocked: boolean;
  manifestLockedAt?: string;
  currentStopIndex: number;
  isSpecial?: boolean;
  facilityType?: "REGULAR" | "PLACEMENT_DRIVE" | "EVENT";
  tripKind?: TripKind;
  originCampusId?: string;
  destinationCampusId?: string;
  departureTime?: string;
  arrivalTime?: string;
  title?: string;
  notes?: string;
  returnTripId?: string;
  createdBy?: string;
}

export interface Student {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  department: string;
  semester: string;
  primaryStopId: string;
  primaryRouteId: string;
  emergencyContact: {
    name: string | null;
    relationship: string | null;
    phone: string | null;
  } | null;
  campusId?: string;
  /** @deprecated Use campusId instead */
  campus?: string;
  medicalNote?: string;
  transportAccessSuspended: boolean;
  hasActiveSubscription: boolean;
  subscriptionExpiryDate?: string;
  classId?: string;
  className?: string;
  zoneId?: string;
  zoneCode?: string;
  paymentStatus?: "UNPAID" | "PENDING_APPROVAL" | "PARTIALLY_PAID" | "APPROVED" | "REJECTED";
  totalFeeDue?: number;
  totalFeePaid?: number;
  photoUrl?: string;
  photoLocked?: boolean;
  /** Smart Transit: Student home GPS coordinates */
  homeLatitude?: number;
  homeLongitude?: number;
  homeAddress?: string;
  /** Auto-assigned nearest stop based on home location */
  autoAssignedStopId?: string;
  /** Academic Hierarchy (Course -> Branch -> Specialization -> Class) */
  courseId?: string;
  courseCode?: string;
  courseName?: string;
  branchId?: string;
  branchCode?: string;
  branchName?: string;
  specializationId?: string;
  specializationCode?: string;
  specializationLabel?: string;
  section?: string;
  /** Official Institutional Student ID (e.g. 230111075) */
  studentIdCode?: string;
  rfidCardId?: string;
  /** Railway-inspired intelligent seat preferences */
  seatRowPreference?: "FRONT" | "MIDDLE" | "BACK" | "NO_PREFERENCE";
  seatPositionPreference?: "WINDOW" | "AISLE" | "NO_PREFERENCE";
  preferredPartnerStudentId?: string | null;
  preferredPartnerName?: string | null;
}

export type SeatRowPreference = "FRONT" | "MIDDLE" | "BACK" | "NO_PREFERENCE";
export type SeatPositionPreference = "WINDOW" | "AISLE" | "NO_PREFERENCE";

export interface CommuterSeatPreferences {
  rowPreference: SeatRowPreference;
  positionPreference: SeatPositionPreference;
  partnerStudentId?: string | null;
  partnerName?: string | null;
}

export interface SeatPartnerRequest {
  id: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  busId: string;
  tripId?: string;
  shiftId?: string;
  reservationDate: string;
  status: "PENDING" | "ACCEPTED" | "DECLINED" | "CANCELLED" | "UNLINKED" | "EXPIRED";
  preferredRowZone?: SeatRowPreference;
  allocatedPair?: {
    senderSeat: string;
    receiverSeat: string;
    relation: string;
  } | null;
  createdAt: string;
  respondedAt?: string | null;
}

export interface Guardian {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  phone: string | null;
  relationship: "FATHER" | "MOTHER" | "GUARDIAN";
  linkedStudentIds: string[];
}

export interface Staff {
  id: string;
  userId: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string | null;
  category: "TRANSPORT_OPS" | "DRIVERS" | "CONDUCTORS" | "SUPERVISORS";
  rank: "SENIOR" | "REGULAR" | "PROBATIONARY";
  role: UserRole;
  permissions: string[];
  licenseNo?: string;
  medicalClearanceDate?: string;
  isActive: boolean;
}

export interface Booking {
  id: string;
  bookingCode: string;
  studentId: string;
  tripId: string;
  busId?: number;
  bookingDate?: string;
  boardingStopId: string;
  status: BookingStatus;
  waitlistPosition?: number; // e.g. 1 -> WL-01
  seatNumber?: string;       // e.g. "12B"
  passengerType?: "SEATED" | "STANDING_TILL_MERGE";
  mergeStopId?: string;
  mergeStopName?: string;
  confirmedAt?: string;
  cancelledAt?: string;
  boardedAt?: string;
  roamingStatus?: RoamingStatus;
  runningGraceUntil?: string;
  createdAt: string;
}

export interface BusDepartureAlert {
  id: string;
  tripId: string;
  busId?: number;
  alertType: "BUS_FULL" | "DEPARTURE_CUTOFF" | "MANUAL_RECALL";
  message: string;
  triggeredAt: string;
  triggeredBy: string;
  status: "ACTIVE" | "RESOLVED";
  createdAt?: string;
}

export interface BookingStatusHistory {
  id: string;
  bookingId: string;
  fromStatus: BookingStatus;
  toStatus: BookingStatus;
  reason: string;
  changedBy: string;
  timestamp: string;
}

export interface LiveBusLocation {
  busId: number;
  tripId: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDeg: number;
  lastPingAt: string;
  currentStopId?: string;
  nextStopId?: string;
  estimatedArrivalNextStopMins: number;
  delayMinutes: number;
  busNumber?: string | number;
  driverId?: string;
  driverName?: string;
  accuracy?: number;
  isStale?: boolean;
  ageSeconds?: number;
  source?: string;
}

export interface FleetBusMarkerData {
  busId: number;
  busNumber: number;
  shortLabel: string;
  registrationNo: string;
  routeId?: string;
  routeName?: string;
  tripId?: string;
  tripCode?: string;
  tripStatus?: string;
  latitude: number;
  longitude: number;
  speedKmh: number;
  headingDeg: number;
  state: "CAMPUS_PARKED" | "STANDBY_STARTING_POINT" | "IN_TRANSIT" | "NONE" | string;
  statusText: string;
  /** Seconds since the last GPS fix; the marker turns amber (weak) or red (offline), see telematics/freshness.ts. */
  gpsAgeSeconds?: number;
  driverName?: string;
  conductorName?: string;
  departureTime?: string;
  arrivalTime?: string;
  direction?: TripDirection;
  startingStopName?: string;
  destinationStopName?: string;
}

export type AttendanceLockStatus = "LOCKED" | "UNLOCKED";
export type AttendanceUnlockMethod = "LOCATION_DISTANCE" | "RFID" | "MANUAL_OVERRIDE";

export interface AttendanceLockState {
  studentId: string;
  tripId?: string;
  busId?: number;
  lockStatus: AttendanceLockStatus;
  unlockedBy?: AttendanceUnlockMethod | null;
  unlockedAt?: string | null;
  distanceMeters?: number | null;
  rfidCardId?: string | null;
  allowedThresholdMeters: number;
  canUnlockByLocation?: boolean;
}

export interface AttendanceRecord {
  id: string;
  studentId: string;
  userId?: string;
  userRole?: "driver" | "conductor" | "student" | string;
  userName?: string;
  tripId: string;
  busId?: number;
  bookingId?: string;
  method: AttendanceMethod | "BUS_QR_SCAN" | "MANUAL_SELECT" | "RFID_VERIFIED" | "QR_SCAN_GPS" | "LOCATION_DISTANCE_UNLOCK" | "RFID_UNLOCK";
  verifiedBy: string;
  signatureToken?: string;
  deviceId?: string;
  status: "BOARDED" | "ABSENT" | "NO_SHOW" | "CHECKED_IN";
  notes?: string;
  timestamp: string;
  lockStatus?: AttendanceLockStatus;
  unlockedBy?: AttendanceUnlockMethod | null;
  distanceMeters?: number | null;
  rfidCardId?: string | null;
  unlockTimestamp?: string | null;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  durationMonths: number;
  price: number;
  description: string;
  features: string[];
  corridorTier?: string;
  stoppages?: string[];
}

export interface PaymentRecord {
  id: string;
  receiptNumber: string;
  studentId: string;
  studentName: string;
  planName: string;
  amount: number;
  status: PaymentStatus;
  paymentMethod: "UPI" | "CARD" | "NET_BANKING" | "SCHOLARSHIP_WAIVER";
  transactionRef: string;
  createdAt: string;
}

export interface PaymentSubmission {
  id: string;
  studentId: string;
  studentName: string;
  zoneCode: string;
  amount: number;
  installmentNo: number;
  totalInstallments: number;
  receiptUrl: string;
  transactionId: string;
  autoDetected: boolean;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  createdAt: string;
}

export interface TransitZone {
  id?: string;
  code: string;
  name: string;
  corridorDescription: string;
  semesterFee: number;
  installmentsAllowed: number;
  /** Per-trip fare (one ride) in paise; null / missing = not set. transit_zones.per_trip_fare_paise. */
  perTripFarePaise?: number | null;
  campusId?: string;
  campusName?: string;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Transit zones definition.
 * Primary source of truth is PostgreSQL table `public.transit_zones` synced via `store.getTransitZones()`.
 * The constant below serves as an offline initial fallback before first database sync.
 */
export const TRANSIT_ZONES: TransitZone[] = [
  {
    code: "ZONE_A",
    name: "Zone A: Lamachaur & Kaladhungi Corridor",
    corridorDescription: "Lamachaur Terminal, Amrapali Institute, Kamluvaganja, Bhagwanpur, Fatehpur",
    semesterFee: 14000,
    installmentsAllowed: 3,
  },
  {
    code: "ZONE_B",
    name: "Zone B: Haldwani City & Mukhani Corridor",
    corridorDescription: "Kusumkhera, Mukhani Chauraha, Heera Nagar, Tikonia, Unchapul, Bhakda Laldant",
    semesterFee: 12000,
    installmentsAllowed: 3,
  },
  {
    code: "ZONE_C",
    name: "Zone C: Kathgodam & Bhowali Hills Corridor",
    corridorDescription: "Kathgodam Rly Station, HMT Ranibagh, Jeolikote, Bhowali Chauraha, Panchakki",
    semesterFee: 10000,
    installmentsAllowed: 2,
  },
  {
    code: "ZONE_D",
    name: "Zone D: Campus Local Vicinity",
    corridorDescription: "University Campus Hub, Bhimtal Lake / Daant, Graphic Era IT Park",
    semesterFee: 6000,
    installmentsAllowed: 2,
  },
];

export interface VehicleIssue {
  id: string;
  busId: number;
  busNumber: number;
  reportedBy: string;
  issueType: "DELAY" | "TRAFFIC" | "BREAKDOWN" | "FUEL" | "EMERGENCY" | "TIRE_PUNCTURE";
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  description: string;
  location?: { latitude: number; longitude: number };
  status: "OPEN" | "IN_PROGRESS" | "RESOLVED";
  reportedAt: string;
  resolvedAt?: string;
}

export interface MaintenanceRecord {
  id: string;
  busId: number;
  busNumber: number;
  serviceType: "PERIODIC_INSPECTION" | "BRAKE_OVERHAUL" | "ENGINE_TUNE" | "TIRE_REPLACEMENT" | "AC_SERVICE";
  cost: number;
  odometerKm: number;
  serviceCenter: string;
  serviceDate: string;
  nextDueKm: number;
  nextDueDate: string;
  notes: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  type: "CONFIRMATION" | "WAITLIST_PROMOTION" | "DELAY" | "BOARDING" | "PAYMENT" | "SOS" | "INFO";
  isRead: boolean;
  timestamp: string;
  metadata?: Record<string, any>;
}

export interface AuditLog {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  performedBy: string;
  details: string;
  timestamp: string;
}

// ─── Enhancement Phase 3 Types (Database-backed) ───

export interface ClassItem {
  id: string;
  course: string;
  department?: string;
  semester?: string;
  year: string;
  section: string;
  specialization?: string;
  name: string;
  isActive: boolean;
  createdAt?: string;
  studentCount?: number;
  assignedTeachers?: { id: string; fullName: string; email: string; isPrimary: boolean }[];
  shiftSchedule?: Record<string, { enabled?: boolean; days?: Record<string, boolean> }>;
}

export interface ClassTeacher {
  id: string;
  classId: string;
  teacherId: string;
  isPrimary: boolean;
  assignedAt?: string;
}

export interface ClassShiftRule {
  enabled?: boolean;
  days?: Record<string, boolean>;
}

export interface BusMergePoint {
  id: string;
  routeId: string;
  stopId: string;
  name: string;
  code: string;
  description?: string;
  isActive: boolean;
}

export interface BusMergeSuggestion {
  id: string;
  mergePointId: string;
  routeId: string;
  sourceBusId: number;
  targetBusId: number;
  sourceOccupancy: number;
  targetOccupancy: number;
  targetCapacity: number;
  combinedOccupancy: number;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXECUTED";
  rejectionReason?: string;
  suggestedBy?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt?: string;
}

export interface DispatchConfig {
  id?: string;
  minOccupancyPercent: number;
  maxWaitMinutes: number;
  progressiveDispatchEnabled: boolean;
  updatedAt?: string;
}

export interface AuditLogEntry {
  id: string;
  userId?: string;
  userEmail?: string;
  userRole?: string;
  action: string;
  entity: string;
  entityId?: string;
  previousValue?: any;
  newValue?: any;
  reason?: string;
  createdAt: string;
}

export interface TodayBusArrival {
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  busId: number;
  busNumber: number;
  tripId: string;
  tripCode: string;
  boardingStopId?: string;
  boardingStopName: string;
  boardingTime: string;
  status: "Present";
}

// ─── Maintenance Register Types ───

export type MaintenanceRequestStatus = "OPEN" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";

export interface MaintenanceRequest {
  id: string;
  serialNo: number;
  date: string;
  vehicleNo: string;
  busId: number;
  item: string;
  quantity: number;
  rate: number;
  amount: number;
  defectDescription: string;
  defectImageUrls: string[];
  workDoneDescription: string;
  workDoneImageUrls: string[];
  paymentReceiptUrl: string | null;
  paymentTransactionId: string | null;
  status: MaintenanceRequestStatus;
  requestedBy: string;
  requestedByName: string;
  approvedBy: string | null;
  approvedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  remarks: string;
}

// ─── Language & Preferences Types ───

export type SupportedLanguage = "en" | "hi" | "pa" | "bn" | "ta" | "te" | "mr" | "gu" | "kn" | "ml";

export interface UserPreferences {
  theme: "light" | "dark" | "system";
  primaryLanguage: SupportedLanguage;
  secondaryLanguage: SupportedLanguage | null;
}

export type HaltRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "COMPLETED";

export interface HaltRequest {
  id: string; // usually tripId:studentId
  tripId: string;
  studentId: string;
  studentName: string;
  studentPhoto?: string;
  latitude: number;
  longitude: number;
  status: HaltRequestStatus;
  createdAt: string;
  updatedAt: string;
}

// ─── Smart Transit System Types ───

export type BusReservationStatus = "ASSIGNED" | "SEAT_SELECTED" | "BOARDED" | "ABSENT" | "CANCELLED" | "SWITCHED";
export type BusAssignmentSource = "AI_AUTO" | "MANAGER_OVERRIDE" | "SWITCH_APPROVED" | "MANUAL";
export type SwitchRequestType = "PERMANENT_TRANSFER" | "TEMPORARY_SWAP" | "STOP_CHANGE" | "PREFERENCE_REQUEST";
export type SwitchRequestStatus = "PENDING" | "AUTO_APPROVED" | "NEEDS_REVIEW" | "MANAGER_APPROVED" | "MANAGER_DENIED" | "AUTO_DENIED" | "EXECUTED" | "EXPIRED";
export type SeatSelectionMode = "AT_BOOKING" | "AT_ATTENDANCE";
export type FeasibilityCheck = "PASS" | "WARN" | "FAIL";

/** Bus-level reservation (AI-assigned bus, student picks seat at attendance) */
export interface BusReservation {
  id: string;
  studentId: string;
  tripId?: string;
  busId: number;
  boardingStopId: string;
  shiftId: string;
  reservationDate: string;
  assignedBy: BusAssignmentSource;
  assignmentScore?: number;
  chosenSeat?: string;
  seatChosenAt?: string;
  status: BusReservationStatus;
  boardedAt?: string;
  cancelledAt?: string;
  createdAt: string;
}

/** Switch request with AI evaluation + manager override */
export interface BusSwitchRequest {
  id: string;
  studentId: string;
  currentBusId: number;
  currentStopId: string;
  requestedBusId?: number;
  requestedStopId?: string;
  requestType: SwitchRequestType;
  reason?: string;
  effectiveFrom: string;
  effectiveUntil?: string;
  aiCapacityCheck?: FeasibilityCheck;
  aiDistanceCheck?: FeasibilityCheck;
  aiEfficiencyCheck?: FeasibilityCheck;
  aiComplianceCheck?: FeasibilityCheck;
  aiOverallDecision?: string;
  aiReasoning?: string;
  aiAlternativeBusId?: number;
  aiEvaluatedAt?: string;
  managerDecision?: string;
  managerId?: string;
  managerNotes?: string;
  managerDecidedAt?: string;
  status: SwitchRequestStatus;
  createdAt: string;
  updatedAt: string;
}

/** AI-generated dynamic route plan */
export interface DynamicRoutePlan {
  id: string;
  planDate: string;
  shiftId: string;
  direction: TripDirection;
  busId: number;
  stopSequence: string[];
  demandPerStop: number[];
  totalDemand: number;
  currentReservations: number;
  totalDistanceKm?: number;
  estimatedDurationMins?: number;
  isConsolidated: boolean;
  mergedFromRoutes: string[];
  status: string;
  createdAt: string;
}

/** Legacy single-mode column (transport_settings.attendance_mode). DYNAMIC_QR = ESP32 door display only. */
export type TransitAttendanceMode = "FACE_ID" | "DYNAMIC_QR" | "RFID" | "ALL";

/**
 * Boarding methods a campus has switched on (transport_settings.validation_locks, docs/BOARDING_LAYERS.md).
 * Normalise stored values with `normalizeLocks` (src/lib/attendance/locks.ts); never read the JSON directly.
 * Always-on fallbacks are not locks: conductor's rolling QR, transport manager's campus QR, bus pass scan, bus card check.
 */
export interface ValidationLocksConfig {
  /** GPS check-in: the student's phone near their own allocated bus (the default way to board). Missing in stored settings = on. */
  gps: boolean;
  /** Max phone-to-bus distance for GPS check-in, in metres (GPS_RADIUS_MIN_M–GPS_RADIUS_MAX_M). */
  gpsRadiusM: number;
  faceId: boolean;
  /** Face ID pilot: the buses Face ID runs on. Empty = every bus of the campus (Face ID then required at onboarding). */
  faceIdBusIds: number[];
  rfid: boolean;
  /** RFID buses: the buses whose door reader marks attendance. Empty = every bus of the campus. */
  rfidBusIds: number[];
  /** ESP32 door display: rolling QR on a screen at the bus door. (There is no static QR any more.) */
  dynamicQr: boolean;
  /** Buses that use the door display. Empty = every bus of the campus that has a display set up. */
  dynamicQrBusIds: number[];
}

export const GPS_RADIUS_DEFAULT_M = 100;
export const GPS_RADIUS_MIN_M = 30;
export const GPS_RADIUS_MAX_M = 300;

export const DEFAULT_VALIDATION_LOCKS: ValidationLocksConfig = {
  gps: true,
  gpsRadiusM: GPS_RADIUS_DEFAULT_M,
  faceId: true,
  faceIdBusIds: [],
  rfid: true,
  rfidBusIds: [],
  dynamicQr: true,
  dynamicQrBusIds: [],
};

/** Transport admin configurable settings */
export interface TransportSettings {
  id: string;
  maxWalkDistanceKm: number;
  autoAssignmentEnabled: boolean;
  seatSelectionMode: SeatSelectionMode;
  attendanceMode?: TransitAttendanceMode;
  validationLocks?: ValidationLocksConfig;
  minFillPercent: number;
  maxRideTimeMins: number;
  capacityBufferPercent: number;
  switchAutoApproveBelowPct: number;
  /** Minutes before the shift start that the pre-departure roll call starts by itself (1–30, default 5). */
  rollCallMinutesBefore?: number;
  updatedAt?: string;
  updatedBy?: string;
}

/** Result of AI switch request feasibility evaluation */
export interface SwitchEvaluation {
  capacityCheck: FeasibilityCheck;
  distanceCheck: FeasibilityCheck;
  efficiencyCheck: FeasibilityCheck;
  complianceCheck: FeasibilityCheck;
  overallDecision: "AUTO_APPROVED" | "NEEDS_REVIEW" | "AUTO_DENIED";
  reasoning: string;
  alternativeBusId?: string;
}

/** Biometric Face ID & Dual-Camera Gate Telematics Types */
export interface StudentFaceProfile {
  id: string;
  studentId: string;
  faceEmbedding?: number[]; // 512-dim normalized vector
  qualityScore: number;
  livenessScore: number;
  enrolledAt: string;
  updatedAt: string;
  biometricConsentGiven: boolean;
  consentTimestamp: string;
  isActive: boolean;
  metadata?: Record<string, any>;
}

export type BusGateType = "GATE_IN" | "GATE_OUT" | "GATE_CABIN";

export interface BusGateEvent {
  id: string;
  busId: number;
  tripId?: string | null;
  gateType: BusGateType;
  studentId?: string | null;
  matchedDistance?: number | null;
  confidenceScore?: number | null;
  isAuthorized: boolean;
  latitude: number;
  longitude: number;
  stopName?: string | null;
  createdAt: string;
  metadata?: Record<string, any>;
}

export type SecurityIncidentType =
  | "UNAUTHORIZED_INTRUDER"
  | "WRONG_BUS_BOARDING"
  | "UNREGISTERED_COMMUTER"
  | "LIVENESS_SPOOF_ATTEMPT"
  | "TAILGATING_DETECTED"
  | "UNEXPECTED_EXIT"
  | "UNKNOWN_DEBOARDER";

export type SecuritySeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type IncidentStatus = "ACTIVE" | "ACKNOWLEDGED" | "RESOLVED";

export interface BusSecurityIncident {
  id: string;
  busId: number;
  busNumber?: string;
  busRegistrationNo?: string;
  tripId?: string | null;
  incidentType: SecurityIncidentType;
  severity: SecuritySeverity;
  stopName?: string | null;
  latitude: number;
  longitude: number;
  matchedStudentId?: string | null;
  evidenceUrl?: string | null;
  /** True when a private evidence crop exists (served by /api/biometrics/evidence/:id, audited). */
  hasEvidence?: boolean;
  /** Times this same unknown person was seen (one incident per person, migration 20261125). */
  sightingCount?: number;
  lastSeenAt?: string | null;
  /** Each door crossing, newest first; photo at /api/biometrics/evidence/:id?sighting=:sightingId */
  sightings?: { id: string; door: string | null; capturedAt: string; hasEvidence: boolean }[];
  status: IncidentStatus;
  createdAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  resolutionNotes?: string | null;
  metadata?: Record<string, any>;
}

export interface FaceMatchCandidate {
  studentId: string;
  studentName: string;
  studentIdCode: string;
  primaryRouteId?: string | null;
  distance: number;
  confidence: number;
}

