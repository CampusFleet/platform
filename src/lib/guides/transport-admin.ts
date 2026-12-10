import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { boardingWays, joinWays } from "@/lib/attendance";
import {
  TA_BUSES_TOUR_ID,
  TA_BUS_ROUTES_TOUR_ID,
  TA_CAMERAS_TOUR_ID,
  TA_CREATE_CORRIDOR_TOUR_ID,
  TA_FEES_TOUR_ID,
  TA_SHIFTS_TOUR_ID,
  TA_STUDENTS_TOUR_ID,
  TA_TRANSIT_TOUR_ID,
  TA_USERS_TOUR_ID,
} from "@/lib/tours/transport-admin";

/** "How it works" for the transport admin desk. Steps match the real screens under src/app/transport-admin. */
export const transportAdminGuide: Guide = {
  role: "transport_admin",
  version: 6,
  title: "Welcome to the transport admin desk",
  intro: "Set up buses and routes, approve bus fees, manage student access and accounts, and choose how students board.",
  helpHref: HELP_HREF.transport_admin,
  welcome: [
    {
      title: "Bus fees",
      body: "Check student payments, then approve to issue the pass or reject with a reason.",
      href: "/transport-admin/billing/approvals",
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
        return ways.length ? `Right now students ${joinWays(ways).replace(/\byour\b/g, "their")}. Change this in Transit settings.` : "Choose how students check in at the bus door in Transit settings.";
      },
      href: "/transport-admin/transit",
      icon: "settings",
    },
  ],
  tasks: [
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
      id: "fee-approval",
      title: "Approve or reject a fee payment",
      summary: "A student's pass is issued when you approve their payment.",
      steps: [
        "Open Bus Fees & Reconciliation. Tap “To review” to see payments waiting for you.",
        "Tap “Details” to see the amount, reference and receipt.",
        "For Razorpay payments, tap “Check again with Razorpay” if unsure.",
        "Tap “Approve”, then “Approve payment”. The pass is issued straight away.",
        "Or tap “Reject”, pick a “Reason”, add a note if needed, and tap “Reject payment”.",
      ],
      tryHref: "/transport-admin/billing/approvals",
      tryLabel: "Open payment approvals",
      tourId: TA_FEES_TOUR_ID,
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
        "Enter the “Route name” and “Code”, and choose the “Direction”.",
        "Choose the start stop (or campus) and the final stop (or campus).",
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
        // Staff wording (boardingWays is written to the student: "scan the bus QR").
        const names = [c.locks.faceId && "Face ID", c.locks.staticQr && "bus QR", c.locks.rfid && "RFID card"].filter(Boolean) as string[];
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
    {
      id: "boarding-methods",
      title: "Change how students board",
      summary: "Turn boarding checks on or off for all buses.",
      steps: [
        "Open Smart Transit & Attendance.",
        "Under “Boarding checks”, switch Face ID, RFID smart card or Bus QR (ESP32 display or poster) on or off.",
        "At least one check must stay on. Students can always show their QR pass to the conductor or a manager as a backup.",
        "Tap “Save settings”. Every bus and student app uses the new checks.",
      ],
      tryHref: "/transport-admin/transit",
      tryLabel: "Open Transit settings",
      tourId: TA_TRANSIT_TOUR_ID,
    },
    {
      id: "roll-call-setting",
      title: "Set when the roll call starts",
      summary: "The roll call asks every student on a bus “Are you in the bus?” before it leaves.",
      steps: [
        "Open Smart Transit & Attendance.",
        "Under “Roll call before departure”, choose how many minutes before the shift start it begins (1–30).",
        "A reminder goes out 2 minutes before departure to students who have not answered or are coming.",
        "Tap “Save settings”. Conductors can also start the roll call themselves.",
      ],
      tryHref: "/transport-admin/transit",
      tryLabel: "Open Transit settings",
      tourId: TA_TRANSIT_TOUR_ID,
    },
    {
      id: "bus-qr",
      title: "Print the bus door QR",
      summary: "Students scan this poster or seat sticker to check in.",
      when: (c) => c.locks.staticQr,
      steps: ["Open Bus Fleet.", "On the bus card, tap “QR”.", "Tap “Print bus QR”, or print the seat QR codes."],
      tryHref: "/transport-admin/buses",
      tryLabel: "Open Bus Fleet",
      tourId: TA_BUSES_TOUR_ID,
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
      q: "The payment reference is not on our bank statement.",
      a: "Reject it with the reason “Transaction reference / UTR not found on institution bank account”. The student is asked to pay again.",
    },
    {
      q: "I approved a payment. When does the student's pass work?",
      a: "Straight away. Approving issues their transport pass.",
    },
    {
      q: "A student paid only part of the fee.",
      a: "Only full-term payments are approved. Reject it with the reason “Partial amount submitted”.",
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
