import type { TourStep } from "@/components/tour/TourProvider";
/**
 * Coach-mark tours for the conductor portal (/conductor/**).
 * Every anchor matches a data-tour attribute on a real element.
 * The scanner page is full screen: its tour anchors only the parts shown before the camera starts
 * (mode tabs, "Start camera", alarm bar, "Not checked in" list), never the live camera view.
 */

export const CONDUCTOR_HUB_TOUR_ID = "conductor-hub-v3";
export const conductorHubTourSteps: TourStep[] = [
  {
    anchor: "conductor-today-runs",
    title: "Your runs today",
    description: "Every run you work today, in order. The one marked “now” is the current run.",
    side: "bottom",
  },
  {
    anchor: "conductor-hub-bus",
    title: "Today's run",
    description: "Your bus, with the shift, times and route under it. The transport office assigns them.",
    side: "bottom",
  },
  {
    anchor: "conductor-hub-stats",
    title: "Rider counts",
    description: "Riders on the chart, how many boarded, who is not on the bus yet and who has no seat.",
    side: "bottom",
  },
  {
    anchor: "conductor-rollcall-card",
    title: "Roll call",
    description: "Asks every student “Are you in the bus?” before you leave. Use “Start roll call”, “Remind” and “Close”.",
    side: "bottom",
  },
  {
    anchor: "conductor-hub-tools",
    title: "Your tools",
    description: "Open the passenger manifest, seat map, wait requests and attendance audit from here.",
    side: "top",
  },
  {
    anchor: "conductor-hub-scan",
    title: "Scan a pass",
    description: "Opens the backup scanner. Scan a student's backup QR pass, or check them by ID or name.",
    side: "top",
  },
];

export const CONDUCTOR_SCANNER_TOUR_ID = "conductor-scanner-v2";
export const conductorScannerTourSteps: TourStep[] = [
  {
    anchor: "conductor-scan-mode",
    title: "Camera or Type code",
    description: "“Camera” scans a student's backup QR pass. “Type code” checks a student ID or name instead.",
    side: "bottom",
  },
  {
    anchor: "conductor-scan-start",
    title: "Start camera",
    description: "Turns the camera on. Point it at the backup QR pass on the student's phone.",
    side: "top",
  },
  {
    anchor: "conductor-scan-alarm",
    title: "Departure alarm",
    description: "“Sound alarm” rings the phones of riders not on the bus yet. “Stop” ends it.",
    side: "bottom",
  },
  {
    anchor: "conductor-scan-queue",
    title: "Not checked in",
    description: "Riders who have not boarded yet. Tap “Check” next to one to check them without a scan.",
    side: "top",
  },
];

export const CONDUCTOR_MANIFEST_TOUR_ID = "conductor-manifest-v2";
export const conductorManifestTourSteps: TourStep[] = [
  {
    anchor: "conductor-rollcall-tally",
    title: "Roll call answers",
    description: "In bus, Coming, Not coming and No reply. Open a group below to see names and call them.",
    side: "bottom",
  },
  {
    anchor: "conductor-manifest-stops",
    title: "Filter by stop",
    description: "Show riders of one stop. The numbers are boarded out of the riders at that stop.",
    side: "bottom",
  },
  {
    anchor: "conductor-manifest-status",
    title: "Filter by status",
    description: "Show only Awaiting, Boarded, Waitlist or Roaming riders. Search below by name, ID, seat or stop.",
    side: "bottom",
  },
  {
    anchor: "conductor-manifest-board",
    title: "Board",
    description: "Tap “Board” when the rider gets on. An undo button appears next to “Boarded”.",
    side: "top",
  },
  {
    anchor: "conductor-manifest-absent",
    title: "Absent",
    description: "Tap “Absent” for a rider who did not come today.",
    side: "top",
  },
  {
    anchor: "conductor-manifest-alarm",
    title: "Departure alarm",
    description: "“Alarm” rings the phones of riders not on the bus; the number is how many. “Stop alarm” ends it.",
    side: "top",
  },
];

export const CONDUCTOR_SEAT_MAP_TOUR_ID = "conductor-seat-map-v1";
export const conductorSeatMapTourSteps: TourStep[] = [
  {
    anchor: "conductor-seatmap-legend",
    title: "Seat colours",
    description: "Each colour and icon means Boarded, Awaiting, Teacher seat or Free. The counts are live.",
    side: "bottom",
  },
  {
    anchor: "conductor-seatmap-unseated",
    title: "No seat yet",
    description: "Riders on the chart without a seat. Tap one, then tap a free seat to board them there.",
    side: "bottom",
  },
  {
    anchor: "conductor-seatmap-front",
    title: "The bus from above",
    description: "The front door and driver are at the top of the plan, the back of the bus at the bottom.",
    side: "bottom",
  },
  {
    anchor: "conductor-seatmap-seats",
    title: "Tap a seat",
    description: "A taken seat shows the rider and “Mark boarded”. A free seat lets you scan a pass for it.",
    side: "top",
  },
];

export const CONDUCTOR_BUS_QR_TOUR_ID = "conductor-bus-qr-v1";
export const conductorBusQrTourSteps: TourStep[] = [
  {
    anchor: "conductor-busqr-views",
    title: "Choose a QR view",
    description: "“Live screen” for a screen at the door. “Door poster” and “Seat QRs” are for printing.",
    when: (ctx) => ctx.locks.staticQr,
    side: "bottom",
  },
  {
    anchor: "conductor-busqr-code",
    title: "Live door code",
    description: "Students scan this with their phone to check in. It changes every few seconds.",
    when: (ctx) => ctx.locks.staticQr,
    side: "top",
  },
  {
    anchor: "conductor-busqr-fullscreen",
    title: "Full screen",
    description: "Fills the whole screen with the live code, for a phone or tablet at the door.",
    when: (ctx) => ctx.locks.staticQr,
    side: "bottom",
  },
];

export const CONDUCTOR_WAIT_REQUESTS_TOUR_ID = "conductor-wait-requests-v1";
export const conductorWaitRequestsTourSteps: TourStep[] = [
  {
    anchor: "conductor-halt-count",
    title: "Waiting requests",
    description: "How many students are asking the bus to wait right now. A chime plays for each new one.",
    side: "bottom",
  },
  {
    anchor: "conductor-halt-list",
    title: "Each request",
    description: "The student, when they asked and how far they are from the bus.",
    side: "bottom",
  },
  {
    anchor: "conductor-halt-wait",
    title: "Wait",
    description: "Tap “Wait” to hold the bus for 2 minutes. The student is told the bus will wait.",
    side: "top",
  },
  {
    anchor: "conductor-halt-reject",
    title: "Can't wait",
    description: "Tap “Can't wait” if the bus has to leave. The student is told right away.",
    side: "top",
  },
  {
    anchor: "conductor-halt-done",
    title: "Done",
    description: "Tap “Done” once the student is on board to close the request.",
    side: "top",
  },
];
