import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { TA_TRANSIT_TOUR_ID } from "@/lib/tours/transport-admin";

/** "How it works" for the transport engineer portal (src/app/engineer). */
export const engineerGuide: Guide = {
  role: "transport_engineer",
  version: 4,
  title: "Welcome, transport engineer",
  intro: "Look after the bus hardware and technical settings of the campuses your administrator gave you.",
  helpHref: HELP_HREF.transport_engineer,
  welcome: [
    { title: "Bus cameras", body: "Choose what each recorder camera does and mark the seats.", href: "/engineer/cameras", icon: "camera" },
    { title: "RFID readers and cards", body: "Switch each bus's card reader on or off and give students their cards.", href: "/engineer/rfid", icon: "settings" },
    { title: "Door cameras", body: "Pair door and cabin cameras to buses.", href: "/engineer/esp32", icon: "camera" },
    { title: "Transit settings", body: "Boarding checks, walking distance, ride time and roll call timing.", href: "/engineer/transit", icon: "settings" },
  ],
  tasks: [
    {
      id: "boarding-methods",
      title: "Change how students board",
      summary: "Turn boarding checks on or off for a campus, set the GPS distance and pick Face ID buses.",
      steps: [
        "Open Transit settings and pick the campus under “Settings for”.",
        "Under “Boarding checks”, switch GPS check-in, Face ID, RFID smart card or ESP32 door display on or off.",
        "For GPS check-in, set the “Check-in distance (metres)”, from 30 to 300.",
        "For Face ID, choose “All buses”, or “Only these buses” and tap each bus.",
        "At least one check must stay on. The conductor's QR, campus QR, pass scan and card check always work.",
        "Tap “Save settings”. Every bus and student app of that campus uses the new checks.",
      ],
      tryHref: "/engineer/transit",
      tryLabel: "Open Transit settings",
      tourId: TA_TRANSIT_TOUR_ID,
    },
    {
      id: "roll-call-setting",
      title: "Set when the roll call starts",
      summary: "The roll call asks every student on a bus “Are you in the bus?” before it leaves.",
      steps: [
        "Open Transit settings.",
        "Under “Roll call before departure”, choose how many minutes before the shift start it begins (1–30).",
        "A reminder goes out 2 minutes before departure to students who have not answered or are coming.",
        "Tap “Save settings”. Conductors can also start the roll call themselves.",
      ],
      tryHref: "/engineer/transit",
      tryLabel: "Open Transit settings",
      tourId: TA_TRANSIT_TOUR_ID,
    },
    {
      id: "camera-functions",
      title: "Set what a bus camera does",
      summary: "Each recorder camera can do face attendance, head count or seat check.",
      steps: [
        "Open Bus cameras and tap “Cameras” on the bus.",
        "For each camera, switch on the functions it should do.",
        "Tap “Watch live” to check where the camera points.",
        "Tap “Save”.",
      ],
      tryHref: "/engineer/cameras",
      tryLabel: "Open Bus cameras",
    },
    {
      id: "mark-seats",
      title: "Mark the seats for seat check",
      summary: "Seat check needs one box per seat on a picture of the empty bus.",
      steps: [
        "Open Bus cameras, tap “Cameras”, then “Mark seats” on the camera.",
        "Take the picture while the bus is empty.",
        "Drag one box over each seat back, and one “Cabin” box.",
        "Tap “Save seats”.",
      ],
      tryHref: "/engineer/cameras",
      tryLabel: "Open Bus cameras",
    },
    {
      id: "data-source",
      title: "Choose where a bus's position comes from",
      summary: "Recorder, GPS unit or the driver's phone; “Auto” takes the first one that reports.",
      steps: ["Open Bus data sources.", "Find the bus and pick its “Live position” source.", "Link the bus's recorder if it is missing."],
      tryHref: "/engineer/data-sources",
      tryLabel: "Open Bus data sources",
    },
    {
      id: "switch-reader",
      title: "Switch a bus's card reader on or off",
      summary: "The developer installs each bus's card reader. You choose which buses use it and see if it works.",
      steps: [
        "Open RFID readers and cards.",
        "Switch a bus's reader on or off, or use “All buses” to switch every bus at once.",
        "“No reader installed” means the bus has no reader yet. Ask the developer to install it.",
        "Check the status: online, last seen, firmware and reader health.",
        "Students of a bus can link their own card only while its reader is on.",
      ],
      tryHref: "/engineer/rfid",
      tryLabel: "Open RFID readers",
    },
    {
      id: "switch-door-display",
      title: "Switch a bus's door display on or off",
      summary: "A screen at the bus door shows a QR code that changes every 2 seconds. Students scan it when they board.",
      steps: [
        "Open Bus door displays.",
        "Switch a bus's display on or off, or use “All buses” to switch every bus at once.",
        "“No display installed” means the bus has no display yet. Ask the developer to install it.",
        "Check the status: online, last seen and firmware.",
      ],
      tryHref: "/engineer/bus-displays",
      tryLabel: "Open Bus door displays",
    },
    {
      id: "rfid-card",
      title: "Give a student an RFID card",
      summary: "The card lets the student board with the bus reader.",
      steps: [
        "Open RFID readers and cards, then Student cards.",
        "Connect a reader by USB and tap the card, or pick it from the cards a bus reader did not know, or type its number.",
        "Find the student and tap “Give”. Taps while the reader is on USB never mark anyone on board.",
        "Students can also link their own card. You see “Linked by student” and can unlink it.",
      ],
      tryHref: "/engineer/rfid?tab=cards",
      tryLabel: "Open Student cards",
    },
    {
      id: "rfid-buses",
      title: "Choose which buses use RFID",
      summary: "RFID can run on every bus or only on some. It works only on buses with an installed reader.",
      steps: [
        "Open Transit settings.",
        "Under “RFID smart card”, choose “All buses” or “Only these buses” and pick the buses.",
        "Tap “Save settings”. Buses with no reader installed stay off.",
      ],
      tryHref: "/engineer/transit",
      tryLabel: "Open Transit settings",
      tourId: TA_TRANSIT_TOUR_ID,
    },
  ],
  faqs: [
    { q: "I see no buses.", a: "You only see buses on your assigned campus. Ask your administrator to check your account on Accounts and roles." },
    { q: "An admin changed a setting I set.", a: "Admins can change technical setup only while their campus has no transport engineer. Once you are assigned, only engineers can." },
    {
      q: "How close must a student be for GPS check-in?",
      a: "Within the “Check-in distance (metres)” of their own bus's live GPS, 30–300 m (100 m by default). If the bus's GPS is not live, the student scans the conductor's QR instead.",
    },
    {
      q: "Can I try Face ID on a few buses first?",
      a: "Yes. Under Face ID choose “Only these buses” and tap the buses. Face ID is optional at onboarding while it runs on some buses. Pilots are set per campus, not in the shared settings.",
    },
    {
      q: "What is the ESP32 door display?",
      a: "A screen at the bus door that shows a rolling QR. Students scan it with their phone. It only works while “ESP32 door display” is on.",
    },
    {
      q: "Why can't I switch on a bus's reader or display?",
      a: "The bus shows “No reader installed” or “No display installed”. The developer installs devices; ask them to set it up.",
    },
    {
      q: "A student lost their card.",
      a: "Open RFID readers and cards, then Student cards, and unlink the card. The student can then link a new one.",
    },
    {
      q: "What if every check fails on a bus?",
      a: "The backups are always on: the conductor's live QR, the transport manager's campus QR, the bus pass scan and the bus card check.",
    },
    { q: "A camera shows nothing in “Watch live”.", a: "Check that the recorder is online in Bus data sources. The live picture needs the recorder to be on." },
  ],
};
