/**
 * Which portal a notification belongs to (client-safe, no I/O; tests in src/test/notification-audience.test.ts).
 *
 * - "commuter": student / teacher bus updates (seat, chart, roll call, boarding, fees). Shown in /portal and /teacher.
 * - "staff": crew and office alerts (recorder alarms, head count, gate, rider SOS). Shown in conductor, driver,
 *   transport manager and transport admin portals.
 * The admin hub asks for "all". A type that is not in the map (or a row without a type) shows everywhere.
 */
export type NotificationAudience = "commuter" | "staff";
export type InboxAudience = NotificationAudience | "all";

export const NOTIFICATION_TYPE_AUDIENCE: Readonly<Record<string, NotificationAudience>> = {
  // Commuter: written by Postgres triggers (20261117, 20261118, 20261121) and TS routes.
  CHART_READY: "commuter",
  SEAT_CONFIRM: "commuter",
  SEAT_RELEASED: "commuter",
  SEAT_MOVED: "commuter",
  SHIFT_CHANGED: "commuter",
  BUS_ASSIGNMENT: "commuter",
  INTER_CAMPUS_TRIP: "commuter",
  ROLL_CALL: "commuter",
  BUS_ARRIVING: "commuter",
  BOARDING: "commuter",
  CONFIRMATION: "commuter",
  COMPANION_INVITE: "commuter",
  BILLING: "commuter",
  RIDE_PAYMENT: "commuter",
  WALLET_REFUND: "commuter",
  // Staff
  MDVR_ALARM: "staff",
  HEADCOUNT_ALERT: "staff",
  GATE_ALERT: "staff",
  SOS: "staff",
  BUS_CHANGE_CREW: "staff",
  INTER_CAMPUS_CREW: "staff",
  SPECIAL_SHIFT_APPROVAL: "staff",
  SPECIAL_SHIFT_DECIDED: "staff",
  DEV_ERROR: "staff",
  DEV_FEEDBACK: "staff",
  SECURITY_ALERT: "staff",
};
// Not mapped on purpose (show everywhere): LEAVE_EARLY (students get the decision, teachers or managers the
// request), ALERT (payment rejected, but the type is generic), and any type added later.

export const INBOX_AUDIENCES: readonly InboxAudience[] = ["commuter", "staff", "all"];

export function audienceOfType(type: string | null | undefined): NotificationAudience | null {
  if (!type) return null;
  return Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPE_AUDIENCE, type) ? NOTIFICATION_TYPE_AUDIENCE[type] : null;
}

/** True when a row of this type belongs in the given inbox. Unknown types are visible in every inbox. */
export function isVisibleInAudience(type: string | null | undefined, audience: InboxAudience): boolean {
  if (audience === "all") return true;
  const own = audienceOfType(type);
  return own === null || own === audience;
}

/** Types that must be left out of this inbox (the other audience's types). Empty for "all". */
export function hiddenTypesFor(audience: InboxAudience): string[] {
  if (audience === "all") return [];
  return Object.entries(NOTIFICATION_TYPE_AUDIENCE)
    .filter(([, a]) => a !== audience)
    .map(([t]) => t)
    .sort();
}

/** The bell's inbox for the portal being viewed: student / teacher → commuter; crew and office → staff; admin hub → all. */
export function inboxAudienceForPortal(portalRole: string | null | undefined): InboxAudience {
  switch (portalRole) {
    case "student":
    case "teacher":
      return "commuter";
    case "conductor":
    case "driver":
    case "transport_manager":
    case "transport_admin":
    case "transport_engineer":
    case "developer":
      return "staff";
    default:
      return "all";
  }
}
