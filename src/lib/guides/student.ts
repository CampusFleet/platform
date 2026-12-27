import { boardingWays, joinWays } from "@/lib/attendance";
import { HELP_HREF } from "./help-href";
import type { Guide, GuideContext } from "./types";
import {
  STUDENT_BOARD_TOUR_ID,
  STUDENT_HOME_TOUR_ID,
  STUDENT_PASS_TOUR_ID,
  STUDENT_PAYMENTS_TOUR_ID,
  STUDENT_WALLET_TOUR_ID,
  STUDENT_RADAR_TOUR_ID,
  STUDENT_ROLL_CALL_TOUR_ID,
  STUDENT_SETTINGS_TOUR_ID,
} from "@/lib/tours/student";

/**
 * Student "How it works" (docs/GUIDE_BRIEF.md). Words match the real screens: CommuteHome, /portal/qr,
 * FullScreenLiveRadarView, PortalPaymentsView, LeaveEarlyForm, OutgoingSeatPrompt, RollCallSheet, BusDepartureAlertModal,
 * HomeStopSettings and onboarding. Boarding steps follow transport_settings.validation_locks.
 */

const ways = (ctx: GuideContext) => joinWays(boardingWays(ctx.locks));

export const studentGuide: Guide = {
  role: "student",
  version: 10,
  title: "How it works",
  intro: "Your bus pass, boarding, the live map and what to do when plans change.",
  helpHref: HELP_HREF.student,
  welcome: [
    {
      title: "Get ready to ride",
      body: "Fill in your details, pick your pickup stop and take your pass photo. Then choose the semester pass or pay per trip.",
      href: "/portal/onboarding",
      icon: "pay",
    },
    {
      title: "Your bus each day",
      body: "My Commute shows your bus, when it leaves and when it reaches your stop.",
      href: "/portal",
      icon: "bus",
    },
    {
      title: "Getting on the bus",
      body: (ctx) => (ways(ctx) ? `When you board, ${ways(ctx)}.` : "The conductor checks you in when you board."),
      href: "/portal/qr",
      icon: "scan",
    },
    {
      title: "Where is my bus?",
      body: "Radar shows your bus on the map and about how long until it reaches your stop.",
      href: "/portal/radar",
      icon: "map",
    },
    {
      title: "Need to leave early?",
      body: "Ask your class teacher for an earlier bus home. You get a seat on it if they approve.",
      href: "/portal/leave-early",
      icon: "calendar",
    },
  ],
  tasks: [
    {
      id: "bus-face-scan",
      title: "Scan your face on the bus",
      summary: "Check in with the bus camera after you get on.",
      when: (c) => c.locks.faceId,
      steps: [
        "Get on your bus and stand on the marked spot under the camera.",
        "Open How to board and tap “I'm in front of the camera”.",
        "Look up at the camera during the 3-second countdown.",
        "You see “You are on board” with your bus and seat.",
        "If it says try again, follow the hint (move closer, look up) and tap “Try again”.",
      ],
      tryHref: "/portal/qr",
      tourId: STUDENT_BOARD_TOUR_ID,
    },
    {
      id: "activate",
      title: "Set up your account",
      summary: "One-time setup before you can ride. No payment on this page.",
      tryHref: "/portal/onboarding",
      tryLabel: "Open your details",
      steps: [
        "Open Your details. Fill in your name, phone, class and emergency contact.",
        "Search your home address or tap “Use my location”. Drag the pin to your gate if it is off.",
        "Pick a pickup stop from the list.",
        "Tap “Take pass photo” and follow the camera prompts. Conductors check this photo.",
        { text: "Set up Face ID: tick the consent box, then follow the head-turn prompt.", when: (c) => c.locks.faceId },
        "Tap “Save and continue”. Next you choose how to pay.",
      ],
    },
    {
      id: "plan",
      title: "Choose how to pay",
      summary: "Semester pass or pay per trip, whichever your campus offers.",
      tryHref: "/portal/plan",
      tryLabel: "Open Plan",
      steps: [
        "Open Plan. You see only the options your transport office has switched on.",
        "Semester pass: one payment for the semester. Tap “Pay” and pay; the pass is active when you come back.",
        "Pay per trip: tap “Pay per trip”, then add money to your wallet. Each ride's fare is shown before you choose.",
        "With a semester pass you can switch to pay per trip when the pass ends.",
      ],
    },
    {
      id: "wallet",
      title: "Pay per trip with your wallet",
      summary: "Add money, see what each ride cost, get money back.",
      tryHref: "/portal/wallet",
      tryLabel: "Open Wallet",
      tourId: STUDENT_WALLET_TOUR_ID,
      steps: [
        "Your rides are assigned as usual. When a ride is assigned, its fare is kept aside from your wallet balance.",
        "The fare is charged when you board. If you do not board, the fare is still charged.",
        "Not enough money? My Commute shows “Pay to get your bus details”.",
        "Tap “Pay ₹… for this ride” or “Add money to wallet” before the time shown.",
        "Not paid by then? The ride is released and nothing is charged.",
        "Add money: enter ₹50 to ₹5,000 and pay. The money shows when you come back.",
        "Get money back: enter the amount under “Get money back”. Once approved, it returns to the account you paid from.",
        "Semester pass: open Pass & Fees and pay from your wallet (plus Razorpay for any rest).",
        "When the pass ends, you are back on pay per trip with your wallet.",
      ],
    },
    {
      id: "today",
      title: "Check today's bus",
      summary: "Your bus, times, stop and seat on My Commute.",
      tryHref: "/portal",
      tryLabel: "Open My Commute",
      tourId: STUDENT_HOME_TOUR_ID,
      steps: [
        "Open My Commute. The big number is your bus for this shift.",
        "“Departs” is when the bus starts. “At your stop” is when it should reach you.",
        "“Reaches campus” (or “Reaches your stop” on the way home) is about when you arrive, with the ride time.",
        "Check “Pickup stop”. If it is wrong, change it in Settings.",
        "Your seat shows after you check in on the bus.",
        "If you see “No bus assigned yet”, tap “Check again” a bit later.",
      ],
    },
    {
      id: "board",
      title: "Board the bus",
      summary: "How the bus checks you in.",
      tryHref: "/portal/qr",
      tryLabel: "Open Boarding",
      tourId: STUDENT_BOARD_TOUR_ID,
      steps: [],
      dynamicSteps: (ctx) => {
        const s = ["Be at your pickup stop before the time under “At your stop”."];
        if (ctx.locks.gps) s.push("At your bus, open Boarding and tap “Mark me on the bus”. Allow location.");
        if (ctx.locks.faceId) s.push("Face ID: look at the camera above the door as you get on (only on Face ID buses).");
        if (ctx.locks.rfid) s.push("RFID: tap your college ID card once on the reader at the bus door.");
        if (ctx.locks.dynamicQr) s.push("Bus door screen: at your bus, tap “Open scanner” and scan the QR on the screen at the door. Allow location.");
        s.push("If that does not work, tap “Open scanner” and scan the conductor's live QR. It works only for your own bus.");
        s.push("Or tap “Show my bus pass”. The conductor scans it or checks it against other students' cards.");
        s.push("You see “You're on Bus …” with your seat, and My Commute shows “On board”.");
        return s;
      },
    },
    {
      id: "link-rfid",
      title: "Link your RFID card",
      summary: "Only shows when your bus has an RFID card reader and you have no card yet.",
      when: (ctx) => ctx.locks.rfid,
      tryHref: "/portal",
      tryLabel: "Open My Commute",
      steps: [
        "On My Commute or your bus pass, tap “Link RFID card”.",
        "Within 2 minutes, tap your college ID card on the reader at your bus door.",
        "The card links to you. A card someone else holds does not link.",
        "Tap once each time you board. Never lend your ID card to anyone.",
        "Lost your card? Ask the transport engineer to unlink it, then link a new one.",
      ],
    },
    {
      id: "show-pass",
      title: "Show your bus pass",
      summary: "A QR code the conductor or a transport manager can scan when nothing else works.",
      tryHref: "/portal/qr/show",
      tryLabel: "Open my bus pass",
      tourId: STUDENT_PASS_TOUR_ID,
      steps: [
        "On My Commute, tap “How to board”, then “Show my bus pass”.",
        "Hold the screen up for the conductor or a transport manager to scan.",
        "The colour changes every second and matches the conductor's Scan button, so a screenshot does not work.",
        "Under the card: “Bus 37 · Seat 14”. Staff check the same colour and clock as other students' cards.",
        "If it says “Reconnecting…” or “Not loaded”, wait a few seconds. It tries again by itself.",
      ],
    },
    {
      id: "pay",
      title: "Pay your fee",
      summary: "See what is due, pay it and get a receipt.",
      tryHref: "/portal/payments",
      tryLabel: "Open Pass & Fees",
      tourId: STUDENT_PAYMENTS_TOUR_ID,
      steps: [
        "Open Pass & Fees (under More on a phone).",
        "Check “Semester fee”, “Paid” and “Due”.",
        "Tap the “Pay” button. The payment page opens.",
        "Pay there. You come back here and the app confirms the payment.",
        "Wait for “Payment received. Your pass is active.” The receipt is under Payment history.",
      ],
    },
    {
      id: "track",
      title: "Track your bus on the map",
      summary: "Live location and time to your stop.",
      tryHref: "/portal/radar",
      tryLabel: "Open Radar",
      tourId: STUDENT_RADAR_TOUR_ID,
      steps: [
        "Tap Radar in the bottom bar, or “Live bus map” on My Commute.",
        "“Live” means the bus is sending its location. The panel shows about how many minutes to your stop.",
        "Use “Show bus” or “Show my stop” to move the map.",
        "Running late? Tap “Ask bus to wait”. Allow location so the crew can see where you are.",
        "Tap “Call conductor” if you need to talk to the crew.",
      ],
    },
    {
      id: "roll-call",
      title: "Answer the roll call",
      summary: "Before the bus leaves, tell the conductor if you are in the bus.",
      tryHref: "/portal",
      tryLabel: "Open My Commute",
      tourId: STUDENT_ROLL_CALL_TOUR_ID,
      steps: [
        "A few minutes before your bus leaves you get “Roll call: are you in the bus?”.",
        "Turn on notifications (the card on My Commute, or Settings) so it reaches you when the app is closed.",
        "Seated? Tap “I'm in the bus”. Allow location so we can check you are near the bus.",
        "On your way? Tap “Coming, 2 min”. The conductor sees you are coming.",
        "Not taking the bus? Tap “Not coming today” and confirm. Your seat goes to someone else.",
        "You can change your answer until the bus leaves. Tap the “Roll call” button at the bottom.",
      ],
    },
  ],
  faqs: [
    {
      q: "I answered “Not coming today” by mistake",
      a: "Open the roll call again and tap “I'm in the bus” or “Coming, 2 min” before the bus leaves. You get a seat when you board.",
    },
    {
      q: "The roll call says my phone is far from the bus",
      a: "Your location did not match the bus. If you are on board, show yourself to the conductor.",
    },
    {
      q: "I did not get the roll call notification",
      a: "In Settings, turn on “Notifications on this phone”, or tap “Turn on” on My Commute. On iPhone, install the app from the Home Screen first (iOS 16.4 or later).",
    },
    {
      q: "Why does my time say estimated?",
      a: "Either the bus is running late, or the route has no set time for your stop yet, so we estimate it from the road distance.",
    },
    {
      q: "Scan my face says “You need to be on the bus”",
      a: "We check that your phone is next to the bus. Turn on location, get on the bus and try again.",
      when: (c) => c.locks.faceId,
    },
    {
      q: "Scan my face keeps saying try again",
      a: "Stand on the marked spot, take off a mask or cap and look up at the camera. After 3 tries use another way to board.",
      when: (c) => c.locks.faceId,
    },
    {
      q: "My pass is not active. What do I do?",
      a: "Open Plan and choose the semester pass or pay per trip. If the fee says “Not set”, contact the transport office.",
    },
    {
      q: "My Commute says “Pay to get your bus details”.",
      a: "You pay per trip and your wallet does not cover this ride. Pay for the ride or add money before the time shown. The bus number and seat appear once it is paid.",
    },
    {
      q: "I paid but my wallet did not change.",
      a: "Open Wallet again. The app checks your payment with Razorpay each time it opens, and every 10 minutes by itself. Check before paying twice.",
    },
    {
      q: "Money was taken but my pass is not active.",
      a: "Open Plan or Pass & Fees again. The app checks your payment with Razorpay each time, and every 10 minutes by itself. Check before paying twice.",
    },
    {
      q: "It says “No bus assigned yet”.",
      a: "Seats are given from the boarding chart before each shift. Tap “Check again” later and make sure your pickup stop is right in Settings.",
    },
    {
      q: "I am late for the bus.",
      a: "Open Radar and tap “Ask bus to wait”, or call the conductor. The crew decides if they can wait.",
    },
    {
      q: "The map says “Bus GPS offline”.",
      a: "The bus is not sending its location right now. The stop list still shows planned times. Call the conductor if you are unsure.",
    },
    {
      q: "My pickup stop is wrong.",
      a: "Change it in Settings under “Home and pickup stop”. After you pay, only stops in your zone can be picked.",
    },
    {
      q: "Boarding did not work at the door.",
      a: (ctx) =>
        `${ways(ctx) ? `You can ${ways(ctx)}. ` : ""}If none of that works, scan the conductor's live QR, or open “Show my bus pass” for the conductor or a transport manager.`,
    },
    {
      q: "“Mark me on the bus” says I'm too far",
      a: "Go to your own bus and try again. If the bus's GPS is not live, scan the conductor's QR instead.",
      when: (c) => c.locks.gps,
    },
    {
      q: "The door screen says I'm not at the bus",
      a: "Scan the door screen only when you are standing at your bus, with location allowed. Fake location apps do not work.",
      when: (c) => c.locks.dynamicQr,
    },
    {
      q: "The reader beeps three times when I tap my ID card",
      a: "Your card was already used on this trip. Show your college ID card to the conductor.",
      when: (c) => c.locks.rfid,
    },
    {
      q: "My college ID card does not work on the reader",
      a: "The reader works with chip ID cards (13.56 MHz). If yours does not link, ask the transport office.",
      when: (c) => c.locks.rfid,
    },
    {
      q: "The scanner says door posters and seat stickers are retired",
      a: "Printed bus and seat QRs no longer work. Scan the conductor's live QR, or the screen at the bus door if your bus has one.",
    },
    {
      q: "What is the bus pass?",
      a: "A QR code on your phone that changes every minute. Only staff scan it: the conductor or a transport manager. It always works, whatever boarding method your bus uses.",
    },
    {
      q: "Why can't I see my seat number?",
      a: "Your seat shows after you check in on the bus.",
    },
  ],
};
