import type { TourStep } from "@/components/tour/TourProvider";

/**
 * Coach-mark tours for the transport manager portal.
 * Every anchor matches a data-tour attribute on a real element. Steps whose element is not on screen
 * (no recorder linked, no incidents, Lagaam panel hidden) are skipped by the tour framework.
 */

export const TM_HUB_TOUR_ID = "transport-manager-hub-v2";
export const tmHubTourSteps: TourStep[] = [
  {
    anchor: "tm-hub-module",
    title: "Scan a pass",
    description: "Scan a student's backup QR pass and board them on their own bus today.",
    side: "bottom",
  },
  {
    anchor: "tm-hub-modules",
    title: "Your tools",
    description: "Each card opens one task: live fleet, bus cameras, crew, trips, demand and combining buses.",
    side: "top",
  },
  {
    anchor: "tm-hub-boarding-mode",
    title: "Boarding mode",
    description: "Shows how riders board today. Security alerts appear only with Face ID or All methods.",
    side: "bottom",
  },
];

export const TM_BUSES_TOUR_ID = "transport-manager-buses-v1";
export const tmBusesTourSteps: TourStep[] = [
  {
    anchor: "tm-buses-stats",
    title: "Fleet at a glance",
    description: "How many buses send GPS, have a recorder linked, and have open alerts.",
    side: "bottom",
  },
  {
    anchor: "tm-buses-recorders-show",
    title: "Lagaam recorders",
    description: "Tap “Show” to list the recorders and link each one to its bus. You do this once per bus.",
    side: "bottom",
  },
  {
    anchor: "tm-buses-filters",
    title: "Find a bus",
    description: "Filter by GPS, recorder or alerts, or search by bus, plate, route or driver.",
    side: "bottom",
  },
  {
    anchor: "tm-buses-card",
    title: "Open a bus",
    description: "Tap a bus to see its cameras, live view, recordings, alerts and roster.",
    side: "top",
  },
];

export const TM_BUS_OVERVIEW_TOUR_ID = "transport-manager-bus-overview-v2";
export const tmBusOverviewTourSteps: TourStep[] = [
  {
    anchor: "tm-bus-stats",
    title: "Recorder status",
    description: "Recorder ID, voltage, 4G signal, SD card, Face ID matches and riders boarded today.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-tabs",
    title: "Bus sections",
    description: "Switch between “Overview”, “Live camera”, “Alerts”, “Recordings” and “Roster”.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-cameras",
    title: "Camera health",
    description: "Each camera shows “Signal”, “No signal” or “Not checked”. “Check now” asks the recorder again.",
    side: "top",
  },
  {
    anchor: "conductor-rollcall-card",
    title: "Roll call",
    description: "Answers to “Are you in the bus?” for the run on now, or the next one. The crew runs it.",
    side: "top",
  },
  {
    anchor: "tm-bus-refresh",
    title: "Check again",
    description: "Tap “Refresh” to load the latest recorder and camera status.",
    side: "bottom",
  },
];

export const TM_BUS_LIVE_TOUR_ID = "transport-manager-bus-live-v2";
export const tmBusLiveTourSteps: TourStep[] = [
  {
    anchor: "tm-bus-live-camera",
    title: "Pick a camera",
    description: "Each button is one camera on the recorder, with its signal state.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-live-check",
    title: "Check now",
    description: "“Check now” asks the recorder if it is online and which cameras have a signal.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-live-player",
    title: "Choose the player",
    description: "“Lagaam player” is the same player as the Lagaam website. If it stays black, try “Built-in (HLS)”.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-live-start",
    title: "Start live view",
    description: "“Start live view” plays video from the bus. It uses the bus's 4G data, so use it when needed.",
    side: "top",
  },
  {
    anchor: "tm-bus-live-snapshot",
    title: "Take a snapshot",
    description: "“Take snapshot” gets one picture from this camera. It is cheaper than video and not stored.",
    side: "top",
  },
];

export const TM_BUS_RECORDINGS_TOUR_ID = "transport-manager-bus-recordings-v1";
export const tmBusRecordingsTourSteps: TourStep[] = [
  {
    anchor: "tm-bus-recordings",
    title: "Recordings",
    description: "Lists the video saved on the recorder's disk. The bus must be switched on.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-recordings-day",
    title: "Pick the day",
    description: "Choose the day you want to check. Times are shown in IST.",
    side: "bottom",
  },
  {
    anchor: "tm-bus-recordings-search",
    title: "Search the recorder",
    description: "“Search” lists the recorded times for each camera. Play the video in Lagaam.",
    side: "bottom",
  },
];

export const TM_FLEET_TOUR_ID = "transport-manager-live-fleet-v1";
export const tmFleetTourSteps: TourStep[] = [
  {
    anchor: "tm-fleet-map",
    title: "Fleet map",
    description: "Buses that sent GPS in the last 5 minutes. Tap a bus to open its live run.",
    side: "bottom",
  },
  {
    anchor: "tm-fleet-filter",
    title: "Filter runs",
    description: "Show all runs, or only the ones running, not started or done.",
    side: "bottom",
  },
  {
    anchor: "tm-fleet-run",
    title: "A run",
    description: "Bus, shift, route, crew, riders on board and delay. Tap it for the live map.",
    side: "top",
  },
  {
    anchor: "tm-fleet-bus-monitor",
    title: "Cameras for this bus",
    description: "“Bus monitor and video” opens this bus's recorder, cameras and roster.",
    side: "top",
  },
];

export const TM_SECURITY_TOUR_ID = "transport-manager-security-v1";
export const tmSecurityTourSteps: TourStep[] = [
  {
    anchor: "tm-security-stats",
    title: "Alerts at a glance",
    description: "Open, under review and resolved door-camera alerts from the last 100.",
    side: "bottom",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "tm-security-filters",
    title: "Find an alert",
    description: "Filter by status or severity, or search by bus, stop or type.",
    side: "bottom",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "tm-security-incident",
    title: "An alert",
    description: "The bus, the stop and how often the door camera saw someone not on the roster.",
    side: "top",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "tm-security-acknowledge",
    title: "Acknowledge",
    description: "“Acknowledge” tells others you are handling this alert.",
    side: "top",
    when: (c) => c.locks.faceId,
  },
  {
    anchor: "tm-security-resolve",
    title: "Resolve",
    description: "After checking with the crew, “Resolve” closes the alert with a note.",
    side: "top",
    when: (c) => c.locks.faceId,
  },
];

export const TM_CREW_TOUR_ID = "transport-manager-crew-v1";
export const tmCrewTourSteps: TourStep[] = [
  {
    anchor: "tm-crew-stats",
    title: "Crew at a glance",
    description: "Buses in service, how many are fully crewed, and staff without a bus.",
    side: "bottom",
  },
  {
    anchor: "tm-crew-filters",
    title: "Find a bus",
    description: "Use “Missing crew” to see buses that still need a driver or conductor.",
    side: "bottom",
  },
  {
    anchor: "tm-crew-bus",
    title: "Set the crew",
    description: "Tap a bus to choose its regular “Driver” and “Conductor”. Every run of that bus uses them.",
    side: "top",
  },
];

/** Scan a pass (/transport-manager/scan, ManagerPassScanView). No trip is picked: the student's own bus today is used. */
export const TM_SCAN_TOUR_ID = "transport-manager-scan-v2";
export const tmScanTourSteps: TourStep[] = [
  {
    anchor: "tm-scan-intro",
    title: "Scan any student",
    description: "Board a student on their own bus today from their backup QR pass. No bus to pick.",
    side: "bottom",
  },
  {
    anchor: "tm-scan-scanner",
    title: "Camera or Type code",
    description: "“Camera” scans the pass on the student's phone. “Type code” checks a student ID instead.",
    side: "top",
  },
  {
    anchor: "conductor-scan-start",
    title: "Check, then board",
    description: "Point the camera at the pass. Compare the face with the photo, then tap “Matches, board”.",
    side: "top",
  },
  {
    anchor: "tm-scan-help",
    title: "No bus booked today?",
    description: "The scan says so and boards nobody. Ask the transport office to give the student a bus first.",
    side: "top",
  },
];
