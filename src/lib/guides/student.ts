import { boardingWays, joinWays } from "@/lib/attendance";
import { HELP_HREF } from "./help-href";
import type { Guide, GuideContext } from "./types";
import {
  STUDENT_BOARD_TOUR_ID,
  STUDENT_HOME_TOUR_ID,
  STUDENT_PASS_TOUR_ID,
  STUDENT_PAYMENTS_TOUR_ID,
  STUDENT_RADAR_TOUR_ID,
  STUDENT_SETTINGS_TOUR_ID,
} from "@/lib/tours/student";

/**
 * Student "How it works" (docs/GUIDE_BRIEF.md). Words match the real screens: CommuteHome, /portal/qr,
 * FullScreenLiveRadarView, PortalPaymentsView, LeaveEarlyForm, OutgoingSeatPrompt, BusDepartureAlertModal,
 * HomeStopSettings and onboarding. Boarding steps follow transport_settings.validation_locks.
 */

const ways = (ctx: GuideContext) => joinWays(boardingWays(ctx.locks));

export const studentGuide: Guide = {
  role: "student",
  version: 3,
  title: "How it works",
  intro: "Your bus pass, boarding, the live map and what to do when plans change.",
  helpHref: HELP_HREF.student,
  welcome: [
    {
      title: "Activate your bus pass",
      body: "Fill in your details, pick your pickup stop, take your pass photo and pay the fee.",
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
      title: "Activate your pass",
      summary: "One-time setup before you can ride.",
      tryHref: "/portal/onboarding",
      tryLabel: "Open pass activation",
      steps: [
        "Open Pass activation. Fill in your name, phone, class and emergency contact.",
        "Search your home address or tap “Use my location”. Drag the pin to your gate if it is off.",
        "Pick a pickup stop from the list. The fee for that stop shows next to it.",
        "Tap “Take pass photo” and follow the camera prompts. Conductors check this photo.",
        { text: "Set up Face ID: tick the consent box, then follow the head-turn prompt.", when: (c) => c.locks.faceId },
        "Tap “Pay and activate” and finish the payment. You come back to the app when it is done.",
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
        if (ctx.locks.faceId) s.push("Face ID: look at the camera above the door as you get on.");
        if (ctx.locks.staticQr) s.push("Bus QR: open Boarding, tap “Open scanner” and scan the QR on the door or your seat.");
        if (ctx.locks.rfid) s.push("RFID: tap your campus card on the reader at the bus door.");
        s.push("If that does not work, tap “Show my backup pass” and show it to the conductor or a transport manager.");
        s.push("My Commute then shows “On board” and your seat.");
        return s;
      },
    },
    {
      id: "show-pass",
      title: "Show your backup pass",
      summary: "A QR code the conductor or a transport manager can scan when nothing else works.",
      tryHref: "/portal/qr/show",
      tryLabel: "Open my backup pass",
      tourId: STUDENT_PASS_TOUR_ID,
      steps: [
        "On My Commute, tap “How to board”, then “Show my backup pass”.",
        "Hold the screen up for the conductor or a transport manager to scan.",
        "The code changes every minute, so a screenshot does not work.",
        "If it says “Not loaded”, wait a few seconds. It tries again by itself.",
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
      id: "departure-alert",
      title: "Answer the departure alarm",
      summary: "What to tap when your bus is about to leave.",
      steps: [
        "If you are not checked in at the final check, the app shows “Your bus is about to leave” with an alarm.",
        "Already on the bus? Tap “Yes, I'm on the bus”.",
        "On your way? Tap “I'm coming, wait 2 minutes”. The crew sees you are coming.",
        "When you get on, tap “I'm on the bus now”.",
        "Tap “Silence alarm” to stop the sound. The alarm only shows while the app is open.",
      ],
    },
    {
      id: "leave-early",
      title: "Leave early on an earlier bus",
      summary: "Ask your teacher for an earlier bus home today.",
      tryHref: "/portal/leave-early",
      tryLabel: "Open Leave early",
      steps: [
        "On My Commute, tap “Need to leave early?”.",
        "Pick the earlier bus under “Which bus?”.",
        "Write a reason (at least 5 characters) and tap “Send to my teacher”.",
        "The request shows “Waiting for teacher”. Tap “Withdraw request” if plans change.",
        "When approved, you are booked on that bus and your usual bus home is released.",
      ],
    },
    {
      id: "seat-home",
      title: "Not taking the bus home",
      summary: "Free your seat home after missing the morning bus.",
      tryHref: "/portal",
      tryLabel: "Open My Commute",
      steps: [
        "If you missed the morning bus, My Commute asks “Need the bus home today?”.",
        "Tap “Not today” to free your seat for someone else.",
        "Tap “Keep my seat” if you still need the bus home.",
        "Answer before the time shown, or the seat goes to someone else.",
      ],
    },
    {
      id: "home-stop",
      title: "Change your home or pickup stop",
      summary: "Moved, or a closer stop suits you better.",
      tryHref: "/portal/settings",
      tryLabel: "Open Settings",
      tourId: STUDENT_SETTINGS_TOUR_ID,
      steps: [
        "Open Settings and find “Home and pickup stop”.",
        "Search your address or tap “Use my location”. Drag the pin to your gate if needed.",
        "Pick a pickup stop from the list.",
        "Tap “Save home and stop”.",
        "After you pay, only stops in your zone can be picked. For another zone, contact the transport office.",
      ],
    },
    {
      id: "crew",
      title: "Contact your bus crew",
      summary: "Call the conductor of today's bus.",
      tryHref: "/portal",
      steps: [
        "Tap the phone button (“Call crew”) in the top bar.",
        "Or tap “Call conductor” on My Commute.",
        "If it says “Conductor not assigned yet”, try again closer to the departure time.",
      ],
    },
  ],
  faqs: [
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
      a: "Open Pass & Fees and pay what is due. If the fee says “Not set”, contact the transport office.",
    },
    {
      q: "Money was taken but my pass is not active.",
      a: "Wait a few minutes and open Pass & Fees again. The payment shows there once it is confirmed. Check before paying twice.",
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
        `${ways(ctx) ? `You can ${ways(ctx)}. ` : ""}If none of that works, open “Show my backup pass” for the conductor or a transport manager, or the conductor can check you in from the passenger list.`,
    },
    {
      q: "What is the backup pass?",
      a: "A QR code on your phone that changes every minute. Only staff scan it: the conductor or a transport manager. It always works, whatever boarding method your bus uses.",
    },
    {
      q: "Why can't I see my seat number?",
      a: "Your seat shows after you check in on the bus.",
    },
  ],
};
