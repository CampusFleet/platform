import type { TourStep } from "@/components/tour/TourProvider";
import type { ValidationLocksConfig } from "@/lib/types";
/**
 * Coach-mark tours for the transport admin desk.
 * Every anchor matches a data-tour attribute on a real element.
 * Screens that show a phone list and a desktop table have one anchor for each ("-wide" = desktop table);
 * the step list picks the one that is visible at the current screen width.
 */

/** True when the screen is at least `minPx` wide (Tailwind md = 768, lg = 1024). False on the server. */
function isWide(minPx: number): boolean {
  return typeof window !== "undefined" && window.matchMedia(`(min-width: ${minPx}px)`).matches;
}

/** "A", "A and B", "A, B and C". */
function joinAnd(items: string[]): string {
  return items.length <= 1 ? items[0] || "" : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Boarding checks in staff wording (boardingWays is written to the student). */
function checkNames(locks: ValidationLocksConfig): string[] {
  return [locks.faceId && "Face ID", locks.staticQr && "bus QR", locks.rfid && "RFID card"].filter(Boolean) as string[];
}

export const TA_BUSES_TOUR_ID = "transport-admin-buses-v3";
export const taBusesTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-add-bus",
    title: "Add a bus",
    description: "Opens the form for a new bus: number, registration, GPS device and seat layout.",
    side: "bottom",
  },
  {
    anchor: "transport-admin-bus-card",
    title: "One card per bus",
    description: "Shows seats and layout, GPS device, routes, and insurance and maintenance dates.",
  },
  {
    anchor: "transport-admin-bus-allocate",
    title: "Put the bus on a route",
    description: "“Allocate” lets you choose the route this bus serves.",
    side: "top",
  },
  {
    anchor: "transport-admin-bus-cameras",
    title: "Bus cameras",
    description: "The camera button sets what each recorder camera does: face attendance or head count.",
    side: "top",
  },
  {
    anchor: "transport-admin-bus-qr",
    title: "Bus door QR",
    description: "“QR” shows the poster for the bus door and a link to print the seat QR codes.",
    when: (ctx) => ctx.locks.staticQr,
    side: "top",
  },
];

export const TA_ROUTES_TOUR_ID = "transport-admin-routes-v1";
export const taRoutesTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-create-route",
    title: "Create a route",
    description: "Opens the corridor builder, where you set the start, the end and the stops in between.",
    side: "bottom",
  },
  {
    anchor: "transport-admin-campus-card",
    title: "Pick a campus",
    description: "Each card shows a campus with its corridors and commuters. Tap one to see its map.",
  },
  {
    anchor: "transport-admin-corridor-map",
    title: "Corridor map",
    description: "The selected campus's corridors on the road, with student demand and fare zones.",
    side: "top",
  },
];

export const TA_CREATE_CORRIDOR_TOUR_ID = "transport-admin-create-corridor-v1";
export const taCreateCorridorTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-route-details",
    title: "Name the route",
    description: "Enter the “Route name” and “Code”, and choose the “Direction”.",
  },
  {
    anchor: "transport-admin-route-stops",
    title: "Stops in order",
    description: "The list runs from the start stop at the top to the final stop at the bottom.",
  },
  {
    anchor: "transport-admin-insert-stop",
    title: "Add a stop in between",
    description: "“Insert stop” opens a stop search. Use the up and down arrows to fix the order.",
  },
  {
    anchor: "transport-admin-route-map",
    title: "Map preview",
    description: "Shows the route on the map with its distance and time, so you can check the order.",
  },
  {
    anchor: "transport-admin-create-corridor",
    title: "Save the route",
    description: "“Create corridor” saves it. It stays grey until a start and an end are chosen.",
    side: "top",
  },
];

export const TA_CORRIDOR_TOUR_ID = "transport-admin-corridor-v1";
export const taCorridorTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-corridor-stops",
    title: "Stops of this corridor",
    description: "The stops in order. The “Stops” and “Map” tabs above switch the view.",
  },
  {
    anchor: "transport-admin-corridor-edit",
    title: "Change the route",
    description: "“Edit” opens the corridor builder to add, remove or reorder stops.",
    side: "bottom",
  },
  {
    anchor: "transport-admin-corridor-assign-bus",
    title: "Buses on this corridor",
    description: "“Assign bus” adds a bus to this corridor. The X next to a bus removes it.",
  },
];

export const TA_SHIFTS_TOUR_ID = "transport-admin-shifts-v1";
export const taShiftsTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-create-shift",
    title: "Create a shift",
    description: "Opens the form for a shift's name, direction, departure window and booking cutoff.",
    side: "bottom",
  },
  {
    anchor: "transport-admin-shift-filters",
    title: "Filter and search",
    description: "Show one direction only, or search by shift name or time.",
  },
  {
    anchor: "transport-admin-shift-card",
    title: "One card per shift",
    description: "Shows the direction, departure window, booking cutoff and number of trips.",
  },
  {
    anchor: "transport-admin-shift-schedule",
    title: "Schedule a trip",
    description: "“Schedule trip” opens Trips for this shift, where you add a bus and route for a date.",
    side: "top",
  },
];

export const TA_FEES_TOUR_ID = "transport-admin-fees-v1";
export const taFeesTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-fee-stats",
    title: "Payments at a glance",
    description: "“Waiting for review” counts payments you need to check before a pass is issued.",
  },
  {
    anchor: "transport-admin-fee-filters",
    title: "The review queue",
    description: "Tap “To review” for waiting payments, or search by name, roll number, pay_ ID or UTR.",
  },
  {
    anchor: "transport-admin-fee-item",
    title: "A student's payments",
    description: "Tap a student to see each payment with its amount, reference and receipt.",
  },
  {
    anchor: "transport-admin-fee-approve",
    title: "Approve",
    description: "“Approve”, then “Approve payment”, issues the student's pass straight away.",
    side: "top",
  },
  {
    anchor: "transport-admin-fee-reject",
    title: "Reject",
    description: "“Reject” asks you for a reason, and the student is asked to pay again.",
    side: "top",
  },
];

export const TA_STUDENTS_TOUR_ID = "transport-admin-students-v1";
/** Phone cards below 1024 px, table from 1024 px (StaffStudentsView). */
export function taStudentsTourSteps(): TourStep[] {
  const wide = isWide(1024);
  const suspendText = ({ locks }: { locks: ValidationLocksConfig }) => {
    const names = checkNames(locks);
    return names.length
      ? `“Suspend” stops ${joinAnd(names)} boarding for this student. “Restore” undoes it.`
      : "“Suspend” stops this student boarding. “Restore” undoes it.";
  };
  return [
    {
      anchor: "transport-admin-student-search",
      title: "Find a student",
      description: "Search by name, email, student ID or class.",
    },
    wide
      ? {
          anchor: "transport-admin-student-row-wide",
          title: "One row per student",
          description: "Shows class, pickup stop, emergency contact and status, such as “Suspended”.",
        }
      : {
          anchor: "transport-admin-student-row",
          title: "One card per student",
          description: "Shows class, pickup stop, emergency contact and status, such as “Suspended”.",
        },
    wide
      ? { anchor: "transport-admin-student-suspend-wide", title: "Suspend or restore", description: suspendText }
      : { anchor: "transport-admin-student-suspend", title: "Suspend or restore", description: suspendText },
  ];
}

export const TA_USERS_TOUR_ID = "transport-admin-users-v1";
/** Phone cards below 768 px, table from 768 px (StaffUsersView). */
export function taUsersTourSteps(): TourStep[] {
  const wide = isWide(768);
  const roleText = "Pick a new role here. It saves straight away and applies when their page next loads.";
  return [
    {
      anchor: "transport-admin-add-user",
      title: "Invite someone",
      description: "“Add user” creates an account by email for a staff member, driver, conductor or teacher.",
      side: "bottom",
    },
    {
      anchor: "transport-admin-user-stats",
      title: "Who has access",
      description: "How many people have each role, from administrators to students.",
    },
    {
      anchor: "transport-admin-user-filters",
      title: "Find a person",
      description: "Search by name, email or phone, or choose a “Role” to list only those people.",
    },
    wide
      ? { anchor: "transport-admin-change-role-wide", title: "Change a role", description: roleText, side: "left" }
      : { anchor: "transport-admin-change-role", title: "Change a role", description: roleText },
  ];
}

export const TA_TRANSIT_TOUR_ID = "transport-admin-transit-v3";
export const taTransitTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-boarding-checks",
    title: "Boarding checks",
    description: ({ locks }) => {
      const names = checkNames(locks);
      return names.length
        ? `On now: ${joinAnd(names)}. Use the switch on each check to turn it on or off.`
        : "Use the switch on each check to turn it on or off.";
    },
  },
  {
    anchor: "transport-admin-checks-summary",
    title: "How many are on",
    description: "At least one check must stay on. The QR pass is always a backup that staff can scan.",
  },
  {
    anchor: "transport-admin-walk-distance",
    title: "Walking distance",
    description: "How far a student may walk to their stop. Bus switch requests use it too.",
  },
  {
    anchor: "ta-transit-rollcall",
    title: "Roll call before departure",
    description: "How many minutes before the bus leaves students are asked “Are you in the bus?”.",
  },
  {
    anchor: "transport-admin-save-settings",
    title: "Save settings",
    description: "Nothing changes on the buses or student apps until you tap “Save settings”.",
    side: "bottom",
  },
];

/** Camera settings sheet of one bus (opened from the camera button on a bus card). */
export const TA_CAMERAS_TOUR_ID = "transport-admin-cameras-v4";
export const taCamerasTourSteps: TourStep[] = [
  {
    anchor: "transport-admin-camera-channel",
    title: "One card per camera",
    description: "Each recorder camera (CH1–CH4) with its name from Lagaam and whether it has a signal.",
  },
  {
    anchor: "transport-admin-camera-functions",
    title: "Choose its job",
    description: "Face attendance matches students; head count alerts when more people ride than boarded.",
  },
  {
    anchor: "transport-admin-camera-interval",
    title: "How often and crew",
    description: "“Picture every” sets how often it takes a picture. “Crew in view” is how many crew it sees.",
  },
  {
    anchor: "transport-admin-camera-live",
    title: "Watch live",
    description: "Shows this camera live for 2 minutes, to see where it points before you choose its job.",
  },
  {
    anchor: "transport-admin-camera-mark-seats",
    title: "Mark seats",
    description: "Once, with the bus empty: draw a box on each seat. The seat check then warns about seats taken without attendance.",
  },
  {
    anchor: "transport-admin-camera-test",
    title: "Test camera",
    description: "While watching live, checks the picture on screen: people counted and face size. Faces need about 80 px.",
  },
  {
    anchor: "transport-admin-camera-tolerance",
    title: "Head count tolerance",
    description: "Alerts only when the count beats boarded students, crew and this number on 3 pictures in a row.",
  },
];

export const TA_DATA_SOURCES_TOUR_ID = "transport-admin-data-sources-v1";
export const taDataSourcesTourSteps: TourStep[] = [
  {
    anchor: "ta-data-sources-card",
    title: "One card per bus",
    description: "Shows every device that sends data for this bus.",
    side: "bottom",
  },
  {
    anchor: "ta-data-sources-location",
    title: "Where the position comes from",
    description: "“Automatic” uses the best device reporting now. Pick one device to use only that one.",
    side: "bottom",
  },
  {
    anchor: "ta-data-sources-link",
    title: "Link a recorder",
    description: "Connects the bus's video recorder so its cameras and GPS show here.",
    side: "top",
  },
];

/** Bus routes board (/transport-admin/bus-routes, BusRoutesView). The unassigned-bus panel is a side panel on large screens and a button on phones. */
export const TA_BUS_ROUTES_TOUR_ID = "transport-admin-bus-routes-v1";
export function taBusRoutesTourSteps(): TourStep[] {
  const wide = isWide(1024);
  return [
  {
    anchor: "ta-bus-routes-stats",
    title: "Buses and routes at a glance",
    description: "Buses in service, how many are on a route, and routes that still need a bus.",
    side: "bottom",
  },
  {
    anchor: "ta-bus-routes-route",
    title: "One slot per bus needed",
    description: "Slots come from the route's riders. A red “Bus needed” slot is still empty; drop a bus there.",
    side: "bottom",
  },
  {
    anchor: "ta-bus-routes-bus",
    title: "Replace a bus",
    description: "Drop another bus on this one, or tap both. It needs the same or more seats and takes the next runs.",
    side: "top",
  },
  {
    anchor: wide ? "ta-bus-routes-pool-wide" : "ta-bus-routes-pool",
    title: "Buses not on a route",
    description: "Drag a bus from here onto a route. Drop a bus here to take it off its route.",
    side: wide ? "left" : "top",
  },
  {
    anchor: "ta-bus-routes-search",
    title: "Find a route",
    description: "Search by route name. Your moves stay a draft with “Undo” until you tap “Publish”.",
    side: "bottom",
  },
];
}
