import type { ValidationLocksConfig } from "@/lib/types";
import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import {
  CONDUCTOR_BUS_QR_TOUR_ID,
  CONDUCTOR_HUB_TOUR_ID,
  CONDUCTOR_MANIFEST_TOUR_ID,
  CONDUCTOR_SCANNER_TOUR_ID,
  CONDUCTOR_SEAT_MAP_TOUR_ID,
  CONDUCTOR_WAIT_REQUESTS_TOUR_ID,
} from "@/lib/tours/conductor";

/** How students mark themselves on board without the conductor, one phrase per method that is switched on. */
export function selfBoardingWays(locks: ValidationLocksConfig): string {
  const ways: string[] = [];
  if (locks.faceId) ways.push("the cabin camera");
  if (locks.staticQr) ways.push("the bus QR");
  if (locks.rfid) ways.push("their RFID card");
  return ways.length <= 1 ? ways[0] || "" : `${ways.slice(0, -1).join(", ")} or ${ways[ways.length - 1]}`;
}

/** Label of the hub's scan button (same rule as conductorScannerRole in src/lib/attendance/policy.tsx). */
export const scanButtonLabel = (locks: ValidationLocksConfig) =>
  locks.dynamicQr && !locks.faceId && !locks.staticQr && !locks.rfid ? "Scan a pass" : "Scan a pass (backup)";

/** Steps of "Scan a pass": camera scan when QR passes are on, typed code (backup) otherwise. */
export function conductorScanSteps(locks: ValidationLocksConfig): string[] {
  if (locks.dynamicQr) {
    return [
      `Tap “${scanButtonLabel(locks)}” at the bottom of the hub, or “Scanner” at the top.`,
      "Tap “Start camera” and allow the camera.",
      "Point the camera at the QR pass on the student's phone.",
      "If the camera does not work, choose “Type code”, enter the pass code or student ID and tap “Check pass”.",
      "Check the face against the photo, then tap “Matches, board”.",
    ];
  }
  const self = selfBoardingWays(locks);
  return [
    ...(self ? [`Students board by themselves with ${self}. Use the scanner only as a backup.`] : []),
    "Tap “Scan a pass (backup)” at the bottom of the hub.",
    "Choose “Type code”, enter the student ID or name and tap “Check pass”.",
    "Or tap “Check” next to the student in the “Not checked in” list.",
    "Check the face against the photo, then tap “Matches, board”.",
  ];
}

/**
 * "How it works" for the conductor portal (/conductor/**, ConductorLayoutClient + scanner).

 */
export const conductorGuide: Guide = {
  role: "conductor",
  version: 2,
  title: "How the conductor app works",
  intro: "Check passes at the door, keep the passenger list right, and call riders back before the bus leaves.",
  helpHref: HELP_HREF.conductor,
  welcome: [
    {
      title: "Your run is set for you",
      body: "The transport manager assigns your bus. The hub shows today's run, who is on the chart and who has boarded.",
      href: "/conductor",
      icon: "bus",
    },
    {
      title: "Check passes at the door",
      body: (ctx) =>
        ctx.locks.dynamicQr
          ? `Tap “${scanButtonLabel(ctx.locks)}”, point the camera at the student's QR pass, then check the face against the photo.`
          : "Students mark themselves on board. Use “Scan a pass (backup)” to check a student by ID or name.",
      href: "/conductor/scanner",
      icon: "scan",
    },
    {
      title: "Keep the passenger list right",
      body: "In Manifest, tap “Board” or “Absent” for each rider. Filter by stop or status to find people fast.",
      href: "/conductor/manifest",
      icon: "list",
    },
    {
      title: "See every seat",
      body: "The seat map shows taken and free seats. Tap a seat to see who sits there or to board a student.",
      href: "/conductor/seat-map",
      icon: "seat",
    },
    {
      title: "Call riders back before you leave",
      body: "The departure alarm rings the phones of riders who are not on the bus yet.",
      href: "/conductor/manifest",
      icon: "alert",
    },
  ],
  tasks: [
    {
      id: "conductor-hub",
      title: "Check today's run",
      summary: "See your bus, shift and how many riders have boarded.",
      steps: [
        "Open the hub. The title shows your bus, with the shift, times and route under it.",
        "The badge says “Not started”, “On the road” or “Completed”.",
        "The tiles count riders: On chart, Boarded, Not boarded and No seat yet.",
        "If you work more than one run today, the strip on top shows them. The current run is picked for you.",
      ],
      tryHref: "/conductor",
      tryLabel: "Open the hub",
      tourId: CONDUCTOR_HUB_TOUR_ID,
    },
    {
      id: "conductor-scan",
      title: "Scan a pass",
      summary: "Check that each student may ride this bus before they board.",
      steps: [],
      dynamicSteps: (ctx) => conductorScanSteps(ctx.locks),
      tryHref: "/conductor/scanner",
      tryLabel: "Open the scanner",
      tourId: CONDUCTOR_SCANNER_TOUR_ID,
    },
    {
      id: "conductor-identity",
      title: "Check the face before boarding",
      summary: "After a valid pass, make sure the person is the pass owner.",
      steps: [
        "The panel “Check the face against the photo” shows the photo on file, seat and department.",
        "Tap “Matches, board” only if the person matches the photo.",
        "Tap “Not a match” if it is someone else. They are not allowed to board on that pass.",
        "No photo on file: ask for the college ID card, check the face, then tap “ID checked, board”.",
        "Tap “Hold seat” for a student who wants to walk around campus. Their phone rings before the bus leaves.",
      ],
      tryHref: "/conductor/scanner",
      tryLabel: "Open the scanner",
    },
    {
      id: "conductor-manifest",
      title: "Use the passenger manifest",
      summary: "The list of every rider on this run, with photo, stop and status.",
      steps: [
        "Open Manifest.",
        "Filter by stop, or by status: Awaiting, Boarded, Waitlist or Roaming.",
        "Search by name, ID, seat or stop.",
        "Tap “Board” when a rider gets on. Tap “Absent” for a rider who did not come.",
        "Made a mistake? Tap the undo button next to “Boarded”.",
        "Tap the phone button to call a rider.",
      ],
      tryHref: "/conductor/manifest",
      tryLabel: "Open Manifest",
      tourId: CONDUCTOR_MANIFEST_TOUR_ID,
    },
    {
      id: "conductor-seat-map",
      title: "Use the seat map",
      summary: "See which seats are taken and put students without a seat on a free one.",
      steps: [
        "Open Seat Map. Colours and icons show Boarded, Awaiting, Teacher and Free seats.",
        "Tap a taken seat to see the rider. Tap “Mark boarded” if they are on the bus.",
        "Tap a free seat to “Scan a pass for this seat” or give it to a waitlisted student.",
        "Under “No seat yet”, tap a student, then tap a free seat to board them there.",
      ],
      tryHref: "/conductor/seat-map",
      tryLabel: "Open Seat Map",
      tourId: CONDUCTOR_SEAT_MAP_TOUR_ID,
    },
    {
      id: "conductor-alarm",
      title: "Call riders back (departure alarm)",
      summary: "Ring the phones of riders who are not on the bus yet.",
      steps: [
        "In Manifest, tap “Alarm” at the bottom. The number is how many riders are not on the bus.",
        "Change the message if you want, then tap “Ring” to send it.",
        "Riders answer “I'm in the bus” or “Running to the bus”. Running holds the bus for 2 minutes.",
        "The scanner also has “Sound alarm” at the top.",
        "Tap “Stop alarm” when the bus leaves.",
      ],
      tryHref: "/conductor/manifest",
      tryLabel: "Open Manifest",
    },
    {
      id: "conductor-wait-requests",
      title: "Answer wait requests",
      summary: "Late students can ask the bus to wait for them.",
      steps: [
        "Open “Wait requests” from the hub, or “SOS / Halt” in the menu.",
        "Each request shows the student, when they asked and how far they are from the bus.",
        "Tap “Wait” to hold the bus, or “Can't wait”.",
        "Tap “Done” when the student is on board.",
        "Tap “Map” to see where they are, or “Call” to phone them.",
      ],
      tryHref: "/conductor/late-requests",
      tryLabel: "Open wait requests",
      tourId: CONDUCTOR_WAIT_REQUESTS_TOUR_ID,
    },
    {
      id: "conductor-bus-qr",
      title: "Show the bus door QR",
      summary: "Students scan this code with their phone to check in.",
      when: (ctx) => ctx.locks.staticQr,
      steps: [
        "Open Bus QR.",
        "Choose “Live screen” to show a changing code on a screen at the door. Tap “Full screen”.",
        "Or choose “Door poster” or “Seat QRs” and tap “Print”.",
      ],
      tryHref: "/conductor/bus-qr",
      tryLabel: "Open Bus QR",
      tourId: CONDUCTOR_BUS_QR_TOUR_ID,
    },
    {
      id: "conductor-audit",
      title: "Check the attendance audit",
      summary: "Every scan, card tap and manual mark on this run.",
      steps: [
        "Open Audit.",
        "Filter by method or search for a student.",
        "Tap “Refresh” to load the newest records.",
      ],
      tryHref: "/conductor/audit",
      tryLabel: "Open Audit",
    },
  ],
  faqs: [
    {
      q: "I got a “more people than boarded” alert",
      a: "The bus cameras see more riders than are checked in. Walk the bus and scan anyone not on the boarded list.",
    },
    {
      q: "The scan says “Not allowed”.",
      a: (ctx) =>
        ctx.locks.dynamicQr
          ? "Do not let the student board on that pass. Ask them to open their pass again and scan the new code. If it still fails, call the transport office."
          : "Do not let the student board. Check that they are on this run in Manifest, or call the transport office.",
    },
    {
      q: "The scan says “Already boarded”.",
      a: "This pass was used earlier on this shift. Compare the person with the pass owner's photo shown with the message.",
    },
    {
      q: "It says the student has a class right now.",
      a: "The student is not allowed to board while their class is on. The message names the class.",
    },
    {
      q: "The camera does not start.",
      a: "Allow the camera for this site in your phone settings. Until then, choose “Type code” and enter the pass code, student ID or name.",
      when: (ctx) => ctx.locks.dynamicQr,
    },
    {
      q: "There is no photo on file for the student.",
      a: "Ask for the college ID card and check the face. Then tap “ID checked, board”.",
    },
    {
      q: "The scan says there is no connection.",
      a: "Check the network and scan again. You can also mark the student with “Board” in Manifest.",
    },
    {
      q: "It says “No trip assigned today”.",
      a: "The transport manager has not assigned you to a bus for today, or your login is not linked to a conductor profile. Call the transport office.",
    },
  ],
};
