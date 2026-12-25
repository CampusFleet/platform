import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { TM_CREW_TOUR_ID } from "@/lib/tours/transport-manager";
import { boardingWays, joinWays } from "@/lib/attendance";
import {
  TA_BUSES_TOUR_ID,
  TA_BUS_ROUTES_TOUR_ID,
  TA_CAMERAS_TOUR_ID,
  TA_CREATE_CORRIDOR_TOUR_ID,
  TA_SHIFTS_TOUR_ID,
  TA_STUDENTS_TOUR_ID,
  TA_USERS_TOUR_ID,
} from "@/lib/tours/transport-admin";

/** "How it works" for the transport admin desk. Steps match the real screens under src/app/transport-admin. */
export const transportAdminGuide: Guide = {
  role: "transport_admin",
  version: 8,
  title: "Welcome to the transport admin desk",
  intro: "Set up buses and routes, see bus fees, manage student access and accounts, and choose how students board.",
  helpHref: HELP_HREF.transport_admin,
  welcome: [
    {
      title: "Fees and payments",
      body: "Students pay by Razorpay and their pass activates by itself. Set zone fees and see every payment.",
      href: "/transport-admin/billing",
      icon: "money",
    },
    {
      title: "Buses and seat layouts",
      body: "Add each bus with its registration, GPS device and seat layout.",
      href: "/transport-admin/buses",
      icon: "bus",
    },
    {
      title: "Routes and stops",
      body: "Build a route by choosing its start, its end and the stops in between.",
      href: "/transport-admin/routes",
      icon: "route",
    },
    {
      title: "Bus routes board",
      body: "Drag buses onto routes by rider demand, or replace a bus that is not working. Publish tells riders.",
      href: "/transport-admin/bus-routes",
      icon: "bus",
    },
    {
      title: "Boarding checks",
      body: (c) => {
        const ways = boardingWays(c.locks);
        return ways.length ? `Right now students ${joinWays(ways).replace(/\byour\b/g, "their")}. Your transport engineer sets this.` : "Your transport engineer chooses how students check in at the bus door.";
      },
      icon: "settings",
    },
  ],
  tasks: [
    {
      id: "assign-crew",
      title: "Assign a driver and conductor to a bus",
      summary: "The regular crew of a bus is used for all its runs.",
      steps: [
        "Open Bus crew. Use “Missing crew” to see buses that need people.",
        "Tap the bus.",
        "Choose the “Driver” and the “Conductor”.",
        "Tick “Also change today's runs” if the change should start today.",
        "Read “What else changes” if a person moves from another bus.",
        "Tap “Save crew”.",
      ],
      tryHref: "/transport-admin/crew",
      tryLabel: "Open Bus crew",
      tourId: TM_CREW_TOUR_ID,
    },
    {
      id: "bus-cameras",
      title: "Set what each bus camera does",
      summary: "Turn on face attendance or head count per recorder camera.",
      steps: [
        "Open Buses and tap the camera button on the bus.",
        "For each camera, switch on “Face attendance”, “Head count” or both.",
        "Pick how often it takes a picture and how many crew it sees.",
        "Tap “Watch live” to see where a camera points (2 minutes, one camera at a time).",
        "While watching, tap “Test camera” to check people counted and face size.",
        "For “Seat check”: with the bus empty, tap “Mark seats” and draw a box on each seat you can see.",
        "Draw the “Cabin” box too, save, then turn on “Seat check”.",
        "Set the head count tolerance and tap “Save”.",
      ],
      tryHref: "/transport-admin/buses",
      tourId: TA_CAMERAS_TOUR_ID,
    },
    {
      id: "fee-check",
      title: "A student paid but the pass is locked",
      summary: "Razorpay payments activate the pass by themselves. Rarely one needs a check.",
      steps: [
        "Open Fees and payments.",
        "Under “Needs attention”, find the student's payment.",
        "Tap “Check with Razorpay”. If Razorpay confirms it, the pass activates.",
      ],
      tryHref: "/transport-admin/billing",
      tryLabel: "Open Fees and payments",
    },
    {
      id: "fares",
      title: "Offer pay per trip",
      summary: "Let students pay for each ride from a wallet instead of a semester pass.",
      steps: [
        "Open Fees and payments → Fares and plans and pick the campus.",
        "Turn on “Pay per trip” (keep the semester pass on if both should be offered).",
        "Set the base fare, the fare per km, the minimum and the rounding. Check the fare from each stop.",
        "If a stop shows no distance, tap “Work out distances”.",
        "Students choose on their Plan page. A ride not paid by the booking cutoff is released, with no charge.",
      ],
      tryHref: "/transport-admin/billing",
      tryLabel: "Open Fees and payments",
    },
    {
      id: "refunds",
      title: "Refund wallet money",
      summary: "Approve or reject students' requests to get wallet money back.",
      steps: [
        "Open Fees and payments → Wallet and refunds.",
        "Approve: Razorpay sends the money back to the student's own payments, newest first. It cannot be undone.",
        "Reject: give a reason. The money goes back into the student's wallet.",
        "Wallet report: pick the days and tap “Download CSV” for every top-up, ride charge and refund.",
      ],
      tryHref: "/transport-admin/billing",
      tryLabel: "Open Fees and payments",
    },
    {
      id: "add-bus",
      title: "Add a bus and its seat layout",
      summary: "Each bus needs a number, registration, GPS device and seat layout.",
      steps: [
        "Open Bus Fleet and tap “Add bus”.",
        "Fill in “Bus number”, “Registration number” and “GPS device IMEI / ID”.",
        "Under “Seat map”, set “Rows”, or tap a preset such as “2+2 standard”.",
        "Tick “Back bench” if the back row has a middle seat.",
        "Tap each seat the bus does not have (door, driver) to remove it.",
        "Check “Total seats”, then tap “Add bus”. Riders on removed seats get a new seat automatically.",
      ],
      tryHref: "/transport-admin/buses",
      tryLabel: "Open Bus Fleet",
      tourId: TA_BUSES_TOUR_ID,
    },
    {
      id: "build-route",
      title: "Build a route with stops",
      summary: "A route is an ordered list of stops from a start to an end.",
      steps: [
        "Open Routes & Stops and tap “Create route”.",
        "Enter the “Route name” and “Code”.",
        "Choose the start stop and your campus as the destination.",
        "Tap “Insert stop” between two stops, search, and pick a stop.",
        "Use the up and down arrows to fix the order. Check the map preview.",
        "Tap “Create corridor”.",
      ],
      tryHref: "/transport-admin/routes/corridors/create",
      tryLabel: "Create a route",
      tourId: TA_CREATE_CORRIDOR_TOUR_ID,
    },
    {
      id: "allocate-bus",
      title: "Put buses on routes",
      summary: "Each route shows one slot per bus its riders need. Fill the slots from the buses not on a route.",
      steps: [
        "Open Bus Routes Board from the hub.",
        "Red “Bus needed” slots are routes short of buses.",
        "Drag a bus from “Not on a route” onto a slot. On a phone, press and hold the bus, then drag.",
        "Or tap a bus, then tap “Place Bus … here” on a slot.",
        "To take a bus off, drop it on the “Not on a route” panel.",
        "Tap “Publish”, check the list and tap “Publish” again. It starts with tomorrow's plan.",
      ],
      tryHref: "/transport-admin/bus-routes",
      tryLabel: "Open Bus routes",
      tourId: TA_BUS_ROUTES_TOUR_ID,
    },
    {
      id: "replace-bus",
      title: "Replace a bus that is not working",
      summary: "Another bus takes its place for good, starting with its next run.",
      steps: [
        "Open Bus Routes Board and find the route of the bus.",
        "Drag the new bus onto the old one, or tap the new bus and then the old one.",
        "The new bus needs the same or more seats.",
        "The old bus goes to the new bus's old place: “Not on a route” or its route.",
        "Tap “Publish”. The list shows “Bus … replaces Bus …”. Tap “Publish” again.",
        "Riders and crew of the moved runs are told, and My commute shows the new bus.",
      ],
      tryHref: "/transport-admin/bus-routes",
      tryLabel: "Open Bus routes",
      tourId: TA_BUS_ROUTES_TOUR_ID,
    },
    {
      id: "create-shift",
      title: "Create a shift",
      summary: "A shift is a departure window, such as a morning pick-up, with a booking cutoff.",
      steps: [
        "Open Shifts and tap “Create shift”.",
        "Enter the “Shift name” and choose the “Direction”.",
        "Set the “Start time” and “End time”, or tap one of the quick times.",
        "Set “Final boarding chart (minutes before departure)”, then tap “Create shift”.",
        "On the shift card, tap “Schedule trip” to put a bus and route on it.",
      ],
      tryHref: "/transport-admin/shifts",
      tryLabel: "Open Shifts",
      tourId: TA_SHIFTS_TOUR_ID,
    },
    {
      id: "suspend-student",
      title: "Suspend or restore a student's transport",
      summary: "A suspended student cannot board until you restore access.",
      dynamicSteps: (c) => {
        // Staff wording (boardingWays is written to the student).
        const names = [c.locks.gps && "GPS check-in", c.locks.faceId && "Face ID", c.locks.dynamicQr && "ESP32 door display", c.locks.rfid && "RFID card"].filter(Boolean) as string[];
        return [
          "Open Students & Passes and search for the student.",
          "Tap “Suspend”, then “Suspend access”.",
          names.length ? `The student can no longer board: ${joinWays(names)} ${names.length === 1 ? "stops" : "stop"} working for them.` : "The student can no longer board.",
          "To undo it, find the student again and tap “Restore”.",
        ];
      },
      steps: [],
      tryHref: "/transport-admin/academics/students",
      tryLabel: "Open students",
      tourId: TA_STUDENTS_TOUR_ID,
    },
    {
      id: "fuel-add-bill",
      title: "Add a fuel bill",
      summary: "Take a live photo of the bill next to the bus at the pump. Drivers do the same in the Staff app.",
      steps: [
        "Open Fuel and tap “Add fuel bill”.",
        "Choose the bus and allow the camera and location.",
        "Take the photo, then fill in “Litres”, “Amount (₹)” and “Odometer (km)”.",
        "The odometer is filled in when the bus recorder knows it.",
        "Tap “Save bill”. The photo must be taken next to the bus; if you're too far the app says how far.",
      ],
      tryHref: "/transport-admin/fuel?tab=refuels",
      tryLabel: "Open Refuels",
    },
    {
      id: "fuel-pumps",
      title: "Set the approved pumps",
      summary: "Bills taken outside every pump circle are flagged “Away from approved pumps”.",
      steps: [
        "Open Fuel, then Pumps, and tap “Add pump”.",
        "Enter the “Pump name”, then drag the pin or tap “Use my position”.",
        "Set the “Circle (m)” (150 m by default) and tap “Save pump”.",
        "To remove a pump, tap its bin button.",
      ],
      tryHref: "/transport-admin/fuel?tab=pumps",
      tryLabel: "Open Pumps",
    },
    {
      id: "fuel-review-flags",
      title: "Check flagged fuel bills",
      summary: "Warnings such as “Bill and sensor differ” or “Photo used before” are sent to you and shown on the bill.",
      steps: [
        "Open Fuel, then Refuels, and tick “Flagged only”.",
        "Tap a bill to see its photo, place on the map, litres, ₹/L, odometer and warnings.",
        "Ask the driver if something looks wrong and add a “Note”.",
        "Switch on “Reviewed” when it is checked.",
      ],
      tryHref: "/transport-admin/fuel?tab=refuels",
      tryLabel: "Open Refuels",
    },
    {
      id: "fuel-expenses",
      title: "See the month's fuel spend",
      summary: "Spend from bills against your budget, cost per km and the buses that cost most.",
      steps: [
        "Open Fuel, then Expenses, and pick the “Month”.",
        "Enter the “Budget (₹ a month)” and tap “Save”.",
        "Read “Paid on bills”, “Month forecast” and “Cost per km”; buses without bills show an estimate apart.",
        "Tap “CSV” to download the month's bills.",
      ],
      tryHref: "/transport-admin/fuel?tab=expenses",
      tryLabel: "Open Expenses",
    },
    {
      id: "invite-user",
      title: "Invite a user",
      summary: "Give a new staff member, driver, conductor or teacher an account.",
      steps: [
        "Open Staff & Reports and tap “Add user”.",
        "Enter the “Full name” and “Institution email”.",
        "Choose the “Role” and the “Campus”.",
        "Tap “Add user”. The account is created for that email.",
        "To change a role later, use “Change role” on their row.",
      ],
      tryHref: "/transport-admin/system/users",
      tryLabel: "Open user accounts",
      tourId: TA_USERS_TOUR_ID,
    },
  ],
  faqs: [
    {
      q: "I moved buses on Bus routes by mistake.",
      a: "Nothing is saved until “Publish”. Tap “Undo” for the last move or “Discard” for all of them.",
    },
    {
      q: "Publish says a bus is already on a run at that time.",
      a: "The new bus has its own run then. Pick a bus from “Not on a route”, or change that run on the dispatch board.",
    },
    {
      q: "A run had already left when I replaced the bus.",
      a: "A run under way keeps its bus. The new bus takes the next runs that have not left.",
    },
    {
      q: "Does the roll call need a bus camera or recorder?",
      a: "No. It starts from the shift time for every scheduled run. Cameras only add the head-count check.",
    },
    {
      q: "Do I approve Razorpay payments?",
      a: "No. The app asks Razorpay itself when the student comes back, when they open the app, and every 10 minutes. Use “Check with Razorpay” only for a payment under “Needs attention”.",
    },
    {
      q: "A refund was only partly done.",
      a: "Razorpay refused part of it (for example an old payment). That part is back in the student's wallet; they can ask again.",
    },
    {
      q: "A per-trip student says they paid but the bus is not shown.",
      a: "The ride shows once its fare is paid. Ask them to open the app again; the payment is checked with Razorpay then and every 10 minutes.",
    },
    {
      q: "The seat count is wrong after picking a preset.",
      a: "Edit the bus and tap the seats it does not have (door, driver) in the seat map. “Total seats” follows the map.",
    },
    {
      q: "The “Create corridor” button stays grey.",
      a: "A route needs at least a start and an end stop. Choose both first.",
    },
    {
      q: "I switched off a boarding check by mistake.",
      a: "Switch it back on and tap “Save settings”. Until you save, nothing changes on the buses.",
    },
    {
      q: "A student was suspended by mistake.",
      a: "Find the student in Students & Passes and tap “Restore”. No confirm is needed.",
    },
  ],
};
