import type { TourStep } from "@/components/tour/TourProvider";
import { boardingWays, joinWays } from "@/lib/attendance";
import type { ValidationLocksConfig } from "@/lib/types";

/**
 * Coach-mark tours for the student portal.
 * Every anchor matches a data-tour attribute on a real element.
 * No demo data: students see their own bus, their own stop. Never mention trip ids or codes.
 */

/** My Commute (CommuteHome, /portal). */
export const STUDENT_HOME_TOUR_ID = "student-home-v3";

export function studentHomeTourSteps(locks: ValidationLocksConfig): TourStep[] {
  const ways = boardingWays(locks);
  return [
    {
      anchor: "student-bus-number",
      title: "Your bus today",
      description: "Your bus number, route and shift for today. The transport office assigns them.",
    },
    {
      anchor: "student-departs",
      title: "When it leaves",
      description: "“Departs” is when the bus starts its run. “At your stop” is when it should reach you.",
    },
    {
      anchor: "student-pickup-stop",
      title: "Your pickup stop",
      description: "Where the bus picks you up. If it is wrong, change it in Settings.",
    },
    {
      anchor: "student-show-pass",
      title: "Getting on the bus",
      description: ways.length
        ? `Tap “How to board” for the steps. You can ${joinWays(ways)}.`
        : "Tap “How to board” to see how the conductor checks you in.",
    },
    {
      anchor: "student-live-map",
      title: "Track your bus live",
      description: "Opens the map with your bus and about how many minutes until it reaches your stop.",
    },
  ];
}

/** How to board (/portal/qr). Cards exist only for methods the transport office switched on. */
export const STUDENT_BOARD_TOUR_ID = "student-board-v3";

export const studentBoardTourSteps: TourStep[] = [
  {
    anchor: "student-board-face",
    title: "Face ID at the door",
    description: "Look at the camera above the door as you get on. Nothing to show or scan.",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "student-bus-face-scan",
    title: "Scan your face on the bus",
    description: "Once on the bus, stand on the marked spot, look up at the camera and press the button.",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "student-bus-face-scan-button",
    title: "Press when you are ready",
    description: "After a 3-second countdown we check your face and show your bus and seat.",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "student-board-scan",
    title: "Scan the bus QR",
    description: "Tap “Open scanner” and scan the QR on the bus door or your seat.",
    when: (c) => c.locks.staticQr,
  },
  {
    anchor: "student-board-rfid",
    title: "Tap your RFID card",
    description: "Hold your campus card on the reader at the bus door.",
    when: (c) => c.locks.rfid,
  },
  {
    anchor: "student-board-fallback",
    title: "If that does not work",
    description: "The conductor can still check you in from the passenger list using your pass photo.",
  },
  {
    anchor: "student-board-pass",
    title: "Your backup pass",
    description: "“Show my backup pass” opens a QR code. Show it to the conductor or a transport manager.",
  },
];

/** Backup QR pass (/portal/qr/show). Always available; staff scan it. */
export const STUDENT_PASS_TOUR_ID = "student-pass-v2";

export const studentPassTourSteps: TourStep[] = [
  {
    anchor: "student-pass-qr",
    title: "Your backup pass",
    description: "Hold this code up for the conductor or a transport manager. Turn your brightness up if it fails.",
  },
  {
    anchor: "student-pass-timer",
    title: "The code changes",
    description: "A new code appears every minute, so a screenshot will not work. Show the live screen.",
  },
  {
    anchor: "student-pass-photo",
    title: "Your pass photo",
    description: "Staff check this photo against your face. It is the photo from pass activation.",
  },
  {
    anchor: "student-pass-name",
    title: "Your name and student ID",
    description: "If either is wrong, tell the transport office before you travel.",
  },
];

/** Pass and payments (PortalPaymentsView, /portal/payments). */
export const STUDENT_PAYMENTS_TOUR_ID = "student-payments-v1";

export const studentPaymentsTourSteps: TourStep[] = [
  {
    anchor: "student-pay-status",
    title: "Pass status",
    description: "Shows if your bus pass is active and how many days are left.",
  },
  {
    anchor: "student-pay-pass",
    title: "Semester pass",
    description: "When your pass ends, your zone, your pickup stop and your route.",
  },
  {
    anchor: "student-pay-fees",
    title: "Fees",
    description: "“Semester fee”, what you have “Paid” and what is still “Due”.",
  },
  {
    anchor: "student-pay-button",
    title: "Pay what is due",
    description: "The “Pay” button opens the payment page. You come back here when it is done.",
  },
  {
    anchor: "student-pay-history",
    title: "Payment history",
    description: "Every payment with its receipt number. Check here before paying twice.",
  },
];

/** Live bus map (FullScreenLiveRadarView, /portal/radar). */
export const STUDENT_RADAR_TOUR_ID = "student-radar-v1";

export const studentRadarTourSteps: TourStep[] = [
  {
    anchor: "student-radar-status",
    title: "Is the bus live?",
    description: "“Live” means the bus is sending its location. “Bus GPS offline” means it is not right now.",
    side: "bottom",
  },
  {
    anchor: "student-radar-summary",
    title: "Time to your stop",
    description: "Your shift, route and about how many minutes until the bus reaches your stop.",
    side: "top",
  },
  {
    anchor: "student-radar-map-buttons",
    title: "Move the map",
    description: "Use “Show bus”, “Show my stop”, “Show me” or “Whole route” to move the map.",
    side: "left",
  },
  {
    anchor: "student-radar-wait",
    title: "Running late?",
    description: "“Ask bus to wait” sends your location to the crew. They decide if they can wait.",
    side: "top",
  },
  {
    anchor: "student-radar-stops",
    title: "Stops and planned times",
    description: "Every stop on your route with its planned time. Tap a stop to see it on the map.",
    side: "top",
  },
];

/** Settings: home and pickup stop, seat and shift preferences (/portal/settings). */
export const STUDENT_SETTINGS_TOUR_ID = "student-settings-v1";

export const studentSettingsTourSteps: TourStep[] = [
  {
    anchor: "student-settings-home",
    title: "Home and pickup stop",
    description: "Search your address or tap “Use my location”, then pick a pickup stop from the list.",
  },
  {
    anchor: "student-settings-save-stop",
    title: "Save your stop",
    description: "Tap “Save home and stop” after a change. After you pay, only stops in your zone work.",
  },
  {
    anchor: "student-settings-seat",
    title: "Seat preferences",
    description: "Pick a row, window or aisle, and a seat partner. Tap “Save preferences” to keep them.",
  },
  {
    anchor: "student-settings-shift",
    title: "Shift preferences",
    description: "Ask for an earlier pick-up or a later drop-off than your class default, then save.",
  },
];

/** Roll call sheet (RollCallSheet, opens over any /portal page when the conductor or the app asks "Are you in the bus?"). */
export const STUDENT_ROLL_CALL_TOUR_ID = "student-rollcall-v1";
export const studentRollCallTourSteps: TourStep[] = [
  {
    anchor: "student-rollcall-bus",
    title: "Roll call for your bus",
    description: "Your bus and when it leaves. The conductor checks who is in the bus before it goes.",
    side: "bottom",
  },
  {
    anchor: "student-rollcall-in-bus",
    title: "I'm in the bus",
    description: "Tap this once you are seated. Your location is checked against the bus if you allow it.",
    side: "top",
  },
  {
    anchor: "student-rollcall-coming",
    title: "Coming, 2 min",
    description: "Tells the conductor you are on your way. The bus is asked to wait 2 minutes.",
    side: "top",
  },
  {
    anchor: "student-rollcall-not-coming",
    title: "Not coming today",
    description: "Marks you absent for this bus only and frees your seat. You can change it until the bus leaves.",
    side: "top",
  },
];
