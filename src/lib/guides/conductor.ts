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
  if (locks.gps) ways.push("GPS check-in");
  if (locks.faceId) ways.push("the camera");
  if (locks.dynamicQr) ways.push("the door screen");
  if (locks.rfid) ways.push("RFID cards");
  return ways.length <= 1 ? ways[0] || "" : `${ways.slice(0, -1).join(", ")} or ${ways[ways.length - 1]}`;
}

/**
 * Label of the hub's scan button (same rule as conductorScannerRole in src/lib/attendance/policy.tsx).
 * The QR pass is always a backup (dynamicQr is retired), so the scanner is always the backup tool.
 */
export const scanButtonLabel = (_locks?: ValidationLocksConfig) => "Scan a pass (backup)";

/** Steps of "Scan a pass": the student's bus pass, or a typed student ID / name. */
export function conductorScanSteps(locks: ValidationLocksConfig): string[] {
  const self = selfBoardingWays(locks);
  return [
    ...(self ? [`Students check in with ${self}. The scanner is a backup.`] : []),
    `Tap “${scanButtonLabel(locks)}” at the bottom of the hub, or “Scanner” at the top.`,
    "Tap “Start camera” and point it at the student's bus pass (“Show my bus pass” on their phone).",
    "Quick check: the pass colour changes every second and must match your Scan button.",
    "No phone? Choose “Type code”, enter the student ID or name and tap “Check pass”.",
    "You can only board students booked on your bus. Others are told which bus they are on.",
    "Check the face against the photo, then tap “Matches, board”.",
  ];
}

/**
 * "How it works" for the conductor portal (/conductor/**, ConductorLayoutClient + scanner).

 */
export const conductorGuide: Guide = {
  role: "conductor",
  version: 7,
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
        `${selfBoardingWays(ctx.locks) ? "Students mark themselves on board. " : ""}Use “Scan a pass (backup)” to scan a student's bus pass or check them by ID or name.`,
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
      body: "The roll call asks every student “Are you in the bus?” before you leave. Answers come in live.",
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
      id: "conductor-rfid-warning",
      title: "A card was tapped twice",
      summary: "An amber card “Card already used on this trip” shows at the top of Manifest.",
      steps: [
        "The reader beeps three times when a college ID card is tapped again on the same trip.",
        "The student is not marked twice. Manifest shows their photo, name, student ID, seat and both tap times.",
        "Ask the student for their college ID card. Check the photo and name against the person.",
        "Tap “ID card matches” if it is the card owner. The warning goes away.",
        "Tap “Doesn't match” if it is someone else's card. It is recorded for the transport manager.",
        "No photo on file? The card says “Check ID”: compare the name and student ID instead.",
      ],
      when: (c) => c.locks.rfid,
      tryHref: "/conductor/manifest",
      tryLabel: "Open Manifest",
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
      id: "conductor-roll-call",
      title: "Run the roll call before leaving",
      summary: "Find out who is really in the bus and who is still walking around campus.",
      steps: [
        "The roll call starts by itself a few minutes before departure. You can also tap “Start roll call”.",
        "Every student on the list is asked “Are you in the bus?”. Face scans on the bus count as “In bus”.",
        "The card shows In bus, Coming, Not coming and No reply. Open a group to see names; tap the phone to call.",
        "“Says in bus, far away” means their phone was not near the bus. Check them.",
        "A red head-count warning means the cameras saw fewer people than “In bus” answers.",
        "Tap “Remind” to ask No reply and Coming once more. Tap “Close” when the bus leaves.",
        "The “Alarm” button in Manifest also starts the roll call, or sends the reminder.",
      ],
      tryHref: "/conductor",
      tryLabel: "Open the hub",
      tourId: CONDUCTOR_HUB_TOUR_ID,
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
      title: "Show the live check-in QR",
      summary: "Students of your bus scan it if GPS or Face ID does not work.",
      steps: [
        "Open Live QR from the menu or “Live check-in QR” on the hub.",
        "Tap “Full screen” and hold the phone up at the door. A new code shows every 2 s.",
        "Students tap “Open scanner” under “Scan the conductor's QR” and scan it.",
        "Only students booked on your bus today can use it. Others are told which bus they are on.",
        "Only the conductor or driver of this bus today can open it.",
      ],
      tryHref: "/conductor/bus-qr",
      tryLabel: "Open Live QR",
      tourId: CONDUCTOR_BUS_QR_TOUR_ID,
    },
    {
      id: "conductor-card-check",
      title: "Check bus cards (no phone needed)",
      summary: "When the network is down, compare students' bus passes side by side.",
      steps: [
        "Ask two or more students to show their bus pass together.",
        "Same colour at the same second, and the clock is running.",
        "The photo matches the face.",
        "The card shows your bus number and the student's seat.",
        "Anyone whose card does not match: scan their pass or check their ID.",
      ],
      tryHref: "/conductor",
      tryLabel: "Open the hub",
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
      q: "Roll call answers and wait requests only show when the app is open",
      a: "Turn on “Notifications on this phone” in Settings, or tap “Turn on” on the hub card. On iPhone, install the app first (iOS 16.4 or later).",
    },
    {
      q: "The roll call says “Reminder sent” and I can't remind again",
      a: "Each roll call has one reminder. Call the students with no reply using the phone button.",
    },
    {
      q: "A student said “Not coming today”",
      a: "They are marked absent for this run only and their seat is free. They can still change the answer until you close it.",
    },
    {
      q: "I got a “more people than boarded” alert",
      a: "The bus cameras see more riders than are checked in. Walk the bus and scan anyone not on the boarded list.",
    },
    {
      q: "The scan says “Not allowed”.",
      a: "Do not let the student board on that pass. Ask them to open their bus pass again and scan the new code. If it still fails, check Manifest or call the transport office.",
    },
    {
      q: "The scan says the student is booked on another bus.",
      a: "You can only board students booked on your bus. Send them to the bus named in the message, or ask a transport manager.",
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
      a: "Allow the camera for this site in your phone settings. Until then, choose “Type code” and enter the student ID or name.",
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
