import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import {
  TM_BUS_LIVE_TOUR_ID,
  TM_BUS_OVERVIEW_TOUR_ID,
  TM_BUS_RECORDINGS_TOUR_ID,
  TM_FLEET_TOUR_ID,
  TM_SCAN_TOUR_ID,
  TM_SECURITY_TOUR_ID,
} from "@/lib/tours/transport-manager";

/** "How it works" for the transport manager portal. Steps match the real screens under src/app/transport-manager. */
export const transportManagerGuide: Guide = {
  role: "transport_manager",
  version: 5,
  title: "Welcome to the transport manager console",
  intro: "Watch the fleet, link bus recorders, check cameras, handle door alerts and set who drives each bus.",
  helpHref: HELP_HREF.transport_manager,
  welcome: [
    {
      title: "Live fleet",
      body: "See every running bus on one screen: position, speed and delay.",
      href: "/transport-manager/live",
      icon: "map",
    },
    {
      title: "Bus monitor",
      body: "Link each bus recorder once, then check its cameras and watch them live.",
      href: "/transport-manager/buses",
      icon: "camera",
    },
    {
      title: "Security alerts",
      body: "Door cameras flag people who are not on the bus roster. Acknowledge, then resolve with a note.",
      href: "/transport-manager/security",
      icon: "alert",
      when: (c) => c.locks.faceId,
    },
  ],
  tasks: [
    {
      id: "link-recorder",
      title: "Link a Lagaam recorder to a bus",
      summary: "Done once per bus by the transport admin, so its GPS, alarms and cameras show up.",
      steps: [
        "Recorders are linked in Transport admin → Bus Data Sources.",
        "On the bus's card, tap “Link recorder” and pick the recorder. “Name matches this bus” marks the right one.",
        "Ask your transport admin if a bus shows “No recorder linked”.",
      ],
    },
    {
      id: "camera-health",
      title: "Check a bus's cameras",
      summary: "See which cameras send a picture and when the recorder was last checked.",
      steps: [
        "Open Bus monitor and tap the bus.",
        "Stay on the “Overview” tab and find “Cameras (from the recorder)”.",
        "Each camera shows “Signal”, “No signal” or “Not checked”. “Check now” asks the recorder again.",
        "“Not recording” means the camera is not saving video to the recorder.",
        "Tap “Refresh” at the top to check again.",
      ],
      tryHref: "/transport-manager/buses",
      tryLabel: "Open Bus monitor",
      tourId: TM_BUS_OVERVIEW_TOUR_ID,
    },
    {
      id: "roll-call",
      title: "See a bus's roll call",
      summary: "Who said they are in the bus, coming, not coming, or did not answer.",
      steps: [
        "Open Bus monitor and tap the bus.",
        "On the “Overview” tab, the “Roll call” card shows the answers for the run that is on now.",
        "Open a group to see names. “Says in bus, far away” means the phone was not near the bus.",
        "A head-count warning means the cameras counted fewer people than “In bus” answers.",
        "Only the conductor or driver of the bus starts, reminds or closes it. It also starts by itself.",
      ],
      tryHref: "/transport-manager/buses",
      tryLabel: "Open Bus monitor",
      tourId: TM_BUS_OVERVIEW_TOUR_ID,
    },
    {
      id: "live-view",
      title: "Watch a bus camera live",
      summary: "Look inside a bus when something needs checking.",
      steps: [
        "Open the bus in Bus monitor and go to the “Live camera” tab.",
        "Tap a camera at the top. Its video starts by itself. The bus must be switched on.",
        "Tap “Take picture” to keep what is on screen, then “Save picture”.",
        "Video uses the bus's 4G data and stops by itself after 10 minutes.",
      ],
      tryHref: "/transport-manager/buses",
      tryLabel: "Open Bus monitor",
      tourId: TM_BUS_LIVE_TOUR_ID,
    },
    {
      id: "security-incident",
      title: "Handle a security alert",
      summary: "Door cameras raise an alert when someone not on the roster boards.",
      when: (c) => c.locks.faceId,
      steps: [
        "Open Security, or tap “Open security” on the red alert banner.",
        "Read the bus, the stop and how many times the person was seen.",
        "Tap “Acknowledge” so others know you are on it.",
        "Check with the crew. Then tap “Resolve”.",
        "Write what happened. Tick “False alert” if it was a rider the camera missed.",
        "Tap “Resolve and close”.",
      ],
      tryHref: "/transport-manager/security",
      tryLabel: "Open Security",
      tourId: TM_SECURITY_TOUR_ID,
    },
    {
      id: "scan-pass",
      title: "Scan a student's bus pass",
      summary: "Board any student on their own bus today, without picking a bus.",
      steps: [
        "Open Scan a pass from the hub.",
        "Ask the student to open “Show my bus pass” on their phone.",
        "Tap “Start camera” and point it at the pass, or choose “Type code” and enter the student ID.",
        "Check the photo, the fee status, and the bus and seat shown for today.",
        "Tap “Matches, board”. The student is boarded on that bus.",
        "If it says no bus is booked today, nobody is boarded. Give the student a bus first.",
      ],
      tryHref: "/transport-manager/scan",
      tryLabel: "Open Scan a pass",
      tourId: TM_SCAN_TOUR_ID,
    },
    {
      id: "dispatch",
      title: "Change today's runs",
      summary: "Swap the bus or crew of a single run, add a run or cancel one.",
      steps: [
        "Open Today's trips and pick the day and shift.",
        "On a run, change the “Bus”, “Driver” or “Conductor”, then tap “Save”.",
        "A warning shows if a person is already on another run that day.",
        "Tap “Add run” for an extra run, or “Cancel run” to cancel one.",
      ],
      tryHref: "/transport-manager/trips",
      tryLabel: "Open Today's trips",
    },
    {
      id: "live-fleet",
      title: "Watch the fleet",
      summary: "See where every running bus is and whether it is late.",
      steps: [
        "Open Live fleet.",
        "Use “Filter runs” to find a bus or route.",
        "Tap a bus in Bus monitor for its recorder, cameras and roster.",
      ],
      tryHref: "/transport-manager/live",
      tryLabel: "Open Live fleet",
      tourId: TM_FLEET_TOUR_ID,
    },
    {
      id: "recordings",
      title: "Watch a recording",
      summary: "Play video the recorder saved on a day.",
      steps: [
        "Open the bus in Bus monitor and go to the “Recordings” tab.",
        "Pick the “Day” and tap “Search”.",
        "Each camera lists its recorded times. Tap a time to play it.",
        "Use the bar or ±10 s to jump. Recordings have sound: tap the speaker.",
      ],
      tryHref: "/transport-manager/buses",
      tryLabel: "Open Bus monitor",
      tourId: TM_BUS_RECORDINGS_TOUR_ID,
    },
    {
      id: "combine",
      title: "Combine lightly used buses",
      summary: "Check seat demand and approve or reject suggested merges.",
      steps: [
        "Open Combine buses and look through the suggestions.",
        "Approve a merge, or reject it and give a reason.",
      ],
      tryHref: "/transport-manager/combine-buses",
      tryLabel: "Open Combine buses",
    },
  ],
  faqs: [
    {
      q: "A student said “Not coming today” in the roll call",
      a: "They are marked absent for that run only and their seat is freed. Other days and runs are not changed.",
    },
    {
      q: "What is a “more people than boarded” alert?",
      a: "Bus cameras counted more people than students marked on board, 3 pictures in a row while moving. Check who has not scanned.",
    },
    {
      q: "The recorder is not in the list.",
      a: "Recorders are linked by the transport admin in Bus Data Sources. If it says “Lagaam is not set up”, the Lagaam sign-in is missing. Ask your admin.",
    },
    {
      q: "A camera says “No signal”.",
      a: "The recorder gets no picture from that camera. Pick another camera, and ask the workshop to check the cable on that channel.",
    },
    {
      q: "Live view does not start.",
      a: "The bus must be switched on and have 4G. Tap “Check now”: if it says offline, wait until the bus has signal.",
    },
    {
      q: "The alert banner keeps making a sound.",
      a: "Tap the sound button on the banner to mute it, then acknowledge the alert. The banner hides once no alert is open.",
      when: (c) => c.locks.faceId,
    },
    {
      q: "The camera flagged a student who has a pass.",
      a: "Resolve the alert and tick “False alert”. This keeps the Face ID accuracy numbers honest.",
      when: (c) => c.locks.faceId,
    },
    {
      q: "Which bus is a scanned student boarded on?",
      a: "Their own booking today: the run under way, else the next scheduled one. Conductors can only board students booked on their own bus.",
    },
    {
      q: "The student has no phone for the bus pass.",
      a: "Choose “Type code” on Scan a pass and enter their student ID, then check the face against the photo.",
    },
    {
      q: "I gave a driver a new bus. What happens to the old one?",
      a: "Before you save, “What else changes” tells you which bus loses that person. Give that bus a new driver too.",
    },
    {
      q: "A run is already under way. Can I change its crew?",
      a: "No. A run that has started keeps its crew until it ends. Your change applies to the next runs.",
    },
  ],
};
