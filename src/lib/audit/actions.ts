/**
 * Plain-words labels for audit_logs.action codes. Client-safe (no server imports).
 * One place maps a code to a sentence; unknown codes fall back to title case ("SOME_CODE" → "Some code").
 */
export const ACTION_CODES: Record<string, string> = {
  // Accounts
  USER_INVITED: "Invited a new user",
  STUDENT_ACCESS_SUSPENDED: "Suspended a student's bus access",
  STUDENT_PHOTO_REPLACED: "Replaced a student's photo",
  CONSENT_WITHDRAWN_DATA_ERASED: "Withdrew consent and erased face data",
  // Payments
  PAYMENT_APPROVED: "Approved a fee payment",
  PAYMENT_REJECTED: "Rejected a fee payment",
  RAZORPAY_WEBHOOK_PROCESSED: "Recorded an online payment",
  RAZORPAY_CRON_RECONCILED: "Matched online payments with Razorpay",
  REVERIFY_RAZORPAY: "Re-checked a payment with Razorpay",
  // Bookings and boarding
  BOOKING_CANCELLED: "Cancelled a seat booking",
  PASSENGER_BOARDED_SUCCESS: "Boarded a passenger",
  BOARDING_DENIED_SCHEDULED_CLASS: "Refused boarding (student has a class)",
  ONBOARD_CONFIRMED_BY_STUDENT: "Student confirmed they are on the bus",
  SEAT_HOLD_ROAMING_CHECKIN: "Checked in at a different stop",
  STUDENT_PICKUP_STOP_SELECTED: "Chose a pick-up stop",
  STUDENT_RUNNING_TO_BUS: "Said they are running to the bus",
  RIDER_SOS: "Sent an SOS alert",
  // Classes and teachers
  CREATE_CLASS: "Created a class",
  UPDATE_CLASS: "Changed a class",
  DELETE_CLASS: "Deleted a class",
  UPDATE_STUDENT_CLASS: "Changed a student's class",
  ALLOCATE_TEACHER_CLASS: "Assigned a teacher to a class",
  DEALLOCATE_TEACHER_CLASS: "Removed a teacher from a class",
  TEACHER_RIDE_UPDATED: "Changed a teacher's bus ride",
  // Stops, campuses, shifts
  CREATE_STOP: "Added a stop",
  UPDATE_STOP: "Changed a stop",
  DELETE_STOP: "Deleted a stop",
  CREATE_CAMPUS_LOCATION: "Added a campus",
  UPDATE_CAMPUS_LOCATION: "Changed a campus",
  DELETE_CAMPUS_LOCATION: "Deleted a campus",
  SHIFT_TIME_CHANGED: "Changed a shift time",
  SHIFT_CHANGE_SCHEDULED: "Saved a shift time change from tomorrow",
  SHIFT_CHANGE_APPLIED: "Applied a shift time change from the day before",
  SHIFT_CHANGE_CANCELLED: "Dropped a shift time change waiting for tomorrow",
  TERMS_PUBLISHED: "Published new Terms and Conditions and emailed every user",
  TERMS_CANCELLED: "Cancelled a scheduled Terms and Conditions update",
  INTER_CAMPUS_TRIP_CREATED: "Scheduled an inter-campus trip",
  INTER_CAMPUS_RIDERS_UPDATED: "Updated riders on an inter-campus trip",
  INTER_CAMPUS_TRIP_CANCELLED: "Cancelled an inter-campus trip",
  INTER_CAMPUS_DAILY_RIDE_OVERRIDDEN: "Paused regular daily rides for an inter-campus trip",
  INTER_CAMPUS_DAILY_RIDE_RESTORED: "Restored regular daily rides after an inter-campus trip change",
  INTER_CAMPUS_RSVP_ACCEPTED: "Accepted an inter-campus trip invitation",
  INTER_CAMPUS_RSVP_DECLINED: "Declined an inter-campus trip invitation",
  INTER_CAMPUS_CUTOFF_OPTIMIZED: "Optimized inter-campus bus at RSVP cutoff",
  INTER_CAMPUS_AUTO_CANCELLED: "Auto-cancelled inter-campus trip (0 riders confirmed)",
  PASS_BOUGHT_FROM_WALLET: "Bought the semester pass from the wallet",
  // Fleet and dispatch
  UPDATE_TRANSPORT_SETTINGS: "Changed transport settings",
  UPDATE_DISPATCH_CONFIG: "Changed dispatch settings",
  PROGRESSIVE_BUS_DISPATCH: "Dispatched buses",
  RECORD_BUS_MAINTENANCE: "Recorded bus maintenance",
  CREATE_MAINTENANCE_REQUEST: "Raised a repair request",
  UPDATE_MAINTENANCE_REQUEST: "Updated a repair request",
  CREATE_BUS_MERGE_POINT: "Added a bus merge point",
  DELETE_BUS_MERGE_POINT: "Deleted a bus merge point",
  REJECT_BUS_MERGE: "Rejected a bus merge",
  BUS_DEPARTURE_ALERT_TRIGGERED: "Sent a bus departure alert",
  BUS_DEPARTURE_ALERT_DISMISSED: "Dismissed a bus departure alert",
  DAILY_ROLLOVER_SUCCESS: "Ran the daily reset",
  CIBO_TRIP_END_RECONCILED: "Reconciled camera boarding counts after a trip",
  // Cameras, devices, Face ID
  MDVR_LINKED: "Linked a bus camera recorder",
  // Fuel
  FUEL_PRICE_SET: "Set a fuel price",
  FUEL_EVENT_UPDATED: "Changed a refuel or fuel drop",
  FUEL_RECEIPT_SAVED: "Added a fuel bill receipt",
  FUEL_BUS_SETTINGS: "Changed a bus's fuel settings",
  MDVR_CONFIG_UPDATED: "Changed bus camera settings",
  MDVR_CAMERA_TEST: "Tested a bus camera",
  MDVR_CAMERA_FUNCTIONS: "Changed bus camera functions",
  MDVR_LIVE_VIEW: "Opened a live bus camera",
  MDVR_SNAPSHOT: "Took a bus camera snapshot",
  MDVR_RECORDINGS_LIST: "Viewed bus camera recordings",
  GATE_DEVICE_REVOKED: "Revoked a door camera",
  RFID_READER_SET_UP: "Set up a bus RFID reader",
  RFID_READER_SETUP_REJECTED: "Refused an RFID reader setup (the board's proof did not match)",
  RFID_READER_REMOVED: "Removed a bus RFID reader",
  MAP_RFID_CARD: "Gave a student an RFID card",
  UNMAP_RFID_CARD: "Took back a student's RFID card",
  BUS_DISPLAY_SET_UP: "Set up a bus door display",
  BUS_DISPLAY_REMOVED: "Removed a bus door display",
  BUS_DISPLAY_CHECKED: "Checked a bus door display",
  BUS_DISPLAY_SETUP_REJECTED: "A bus door display setup was refused",
  EVIDENCE_VIEWED: "Viewed boarding evidence",
  ENROLLED: "Enrolled a face for Face ID",
  ENROLL_SPOOF_REJECTED: "Rejected a Face ID enrolment (photo of a photo)",
  ENROLL_POSE_REJECTED: "Rejected a Face ID enrolment (bad pose)",
  // Other
  GUIDE_FEEDBACK: "Left feedback on a guide",
};

/** "SOME_CODE" → "Some code". */
export function titleCaseCode(code: string): string {
  const words = code.replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unknown action";
}

/** Plain-words sentence for an action code. */
export function describeAction(code: string | null | undefined): string {
  if (!code) return "Unknown action";
  return ACTION_CODES[code] ?? titleCaseCode(code);
}

/** Readable role name. */
export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  owner: "Owner (legacy)",
  admin: "Admin",
  transport_admin: "Transport admin",
  transport_manager: "Transport manager",
  transport_engineer: "Transport engineer",
  developer: "Developer",
  conductor: "Conductor",
  driver: "Driver",
  teacher: "Teacher",
  student: "Student",
  system: "System",
  unknown: "Unknown role",
};

export function roleLabel(role: string | null | undefined): string {
  if (!role) return "Unknown role";
  return ROLE_LABELS[role] ?? titleCaseCode(role);
}
