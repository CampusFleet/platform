import type { TourStep } from "@/components/tour/TourProvider";
import { boardingWays, joinWays } from "@/lib/attendance";
import type { ValidationLocksConfig } from "@/lib/types";

/**
 * Coach-mark tours for the student portal.
 * Every anchor matches a data-tour attribute on a real element.
 * No demo data: students see their own bus, their own stop. Never mention trip ids or codes.
 */

/** My Commute (CommuteHome, /portal). The notifications card shows only until push is on or dismissed. */
export const STUDENT_HOME_TOUR_ID = "student-home-v4";
export function studentHomeTourSteps(locks: ValidationLocksConfig): TourStep[] {
  const ways = boardingWays(locks);
  return [
    {
      anchor: "student-push-card",
      title: "Turn on notifications",
      description: "Lets the roll call and bus alerts reach this phone when the app is closed.",
      side: "bottom",
    },
    {
      anchor: "student-bus-number",
      title: "Your bus today",
      description: "Your bus number, route and shift for today. The transport office assigns them.",
    },
    {
      anchor: "student-departs",
      title: "When it leaves",
      description: "“Departs” is when the bus starts its run. “At your stop” is when it reaches your pickup stop.",
    },
    {
      anchor: "student-reaches",
      title: "When you arrive",
      description: "About when the bus reaches campus or your stop, and the ride time. “Estimated” means it may change.",
    },
    {
      anchor: "student-show-pass",
      title: "Getting on the bus",
      description: ways.length
        ? `Tap “How to board” for the steps. You can ${joinWays(ways)}.`
        : "Tap “How to board” to see how the conductor checks you in.",
    },
  ];
}
/**
 * How to board (/portal/qr). GPS check-in first, then the methods on for the student's bus, then the backups.
 * Steps whose card is not on screen are skipped (at most 5 shown).
 */
export const STUDENT_BOARD_TOUR_ID = "student-board-v5";
export const studentBoardTourSteps: TourStep[] = [
  {
    anchor: "student-board-gps",
    title: "Mark me on the bus",
    description: "Stand at your bus and tap the button. We check your phone's location against your bus's live GPS.",
    when: (c) => c.locks.gps,
  },
  {
    anchor: "student-bus-face-scan",
    title: "Scan your face on the bus",
    description: "Once on the bus, stand on the marked spot, look up at the camera and press the button.",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "student-board-door",
    title: "Scan the bus door screen",
    description: "Tap “Open scanner” and scan the QR on the screen at your bus door.",
    when: (c) => c.locks.dynamicQr,
  },
  {
    anchor: "student-board-conductor-qr",
    title: "Scan the conductor's QR",
    description: "If that does not work, ask your conductor to show the live QR and scan it. It works only for your own bus.",
  },
  {
    anchor: "student-board-pass",
    title: "Show my bus pass",
    description: "The conductor scans it or checks it against other students' cards.",
  },
];
/** Bus pass (/portal/qr/show). Always available; staff scan it. */
export const STUDENT_PASS_TOUR_ID = "student-pass-v3";

export const studentPassTourSteps: TourStep[] = [
  {
    anchor: "student-pass-qr",
    title: "Your bus pass",
    description: "Hold this code up for the conductor or a transport manager. Turn your brightness up if it fails.",
  },
  {
    anchor: "student-pass-timer",
    title: "Live pass",
    description: "The colour changes every second and matches the conductor's Scan button. A screenshot will not work.",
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
  {
    anchor: "student-pass-bus",
    title: "Your bus and seat",
    description: "No phone signal? The conductor compares your card with other students' cards: same colour and clock.",
  },
];

/** Pass and payments (PortalPaymentsView, /portal/payments). */
export const STUDENT_WALLET_TOUR_ID = "student-wallet-v1";

/** Wallet (fares plan F3, /portal/wallet): anchors in PortalWalletView. */
export const studentWalletTourSteps: TourStep[] = [
  { anchor: "student-wallet-balance", title: "Wallet balance", description: "Money you can use for new rides. Fares kept aside for assigned rides are listed under it." },
  { anchor: "student-wallet-add", title: "Add money", description: "Enter ₹50 to ₹5,000 and pay with Razorpay. The money shows when you come back." },
  { anchor: "student-wallet-history", title: "History", description: "Every top-up, ride charge and refund, newest first." },
];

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
