import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { TA_TRANSIT_TOUR_ID } from "@/lib/tours/transport-admin";

/** "How it works" for the transport engineer portal (src/app/engineer). */
export const engineerGuide: Guide = {
  role: "transport_engineer",
  version: 1,
  title: "Welcome, transport engineer",
  intro: "Set up the bus hardware and technical settings of the campuses your administrator gave you.",
  helpHref: HELP_HREF.transport_engineer,
  welcome: [
    { title: "Bus cameras", body: "Choose what each recorder camera does and mark the seats.", href: "/engineer/cameras", icon: "camera" },
    { title: "Readers and door cameras", body: "Pair ESP32 readers, GPS units and door cameras to buses.", href: "/engineer/esp32", icon: "settings" },
    { title: "Transit settings", body: "Boarding checks, walking distance, ride time and roll call timing.", href: "/engineer/transit", icon: "settings" },
  ],
  tasks: [
    {
      id: "boarding-methods",
      title: "Change how students board",
      summary: "Turn boarding checks on or off for all buses.",
      steps: [
        "Open Transit settings.",
        "Under “Boarding checks”, switch Face ID, RFID smart card or Bus QR (ESP32 display or poster) on or off.",
        "At least one check must stay on. Students can always show their bus pass to the conductor.",
        "Tap “Save settings”. Every bus and student app uses the new checks.",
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
      id: "pair-reader",
      title: "Pair a reader or door camera",
      summary: "A device only sends data for a bus after it is paired.",
      steps: ["Open ESP32 readers and door cameras.", "Pick the bus and enter the device's MAC address.", "Pair it. The device key is shown once: put it in the device."],
      tryHref: "/engineer/esp32",
      tryLabel: "Open ESP32 readers",
    },
    {
      id: "rfid-card",
      title: "Give a student an RFID card",
      summary: "The card lets the student board with the bus reader.",
      steps: ["Open RFID cards and find the student.", "Tap the card on a reader, or type the card number.", "Save. The last tap shows on the screen."],
      tryHref: "/engineer/rfid",
      tryLabel: "Open RFID cards",
    },
  ],
  faqs: [
    { q: "I see no buses.", a: "You only see buses on your assigned campus. Ask your administrator to check your account on Accounts and roles." },
    { q: "An admin changed a setting I set.", a: "Admins can change technical setup only while their campus has no transport engineer. Once you are assigned, only engineers can." },
    { q: "A camera shows nothing in “Watch live”.", a: "Check that the recorder is online in Bus data sources. The live picture needs the recorder to be on." },
  ],
};
