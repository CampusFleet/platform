import type { TourStep } from "@/components/tour/TourProvider";
/**
 * Coach-mark tours for the driver portal (/driver, DriverConsole + DriverGateCameraConsole).
 * Every anchor matches a data-tour attribute on a real element.
 * Short steps: drivers glance at the phone while stopped.
 */
export const DRIVER_HOME_TOUR_ID = "driver-home-v1";
/** Trip card, runs, one main action (Start, or Arrived/End while running) and SOS: at most 5 steps show at once. */
export const driverHomeTourSteps: TourStep[] = [
  {
    anchor: "driver-trip-info",
    title: "Today's trip",
    description: "Your bus, route and shift times. The transport office assigns them; you do not pick a bus.",
    side: "bottom",
  },
  {
    anchor: "driver-today-runs",
    title: "Your runs today",
    description: "Every run you drive today, in order. The one marked “now” is the current trip.",
    side: "bottom",
  },
  {
    anchor: "driver-start-trip",
    title: "Start trip",
    description: "Tap “Start trip” when you leave. Students can see the bus on the map while the trip runs.",
    side: "top",
  },
  {
    anchor: "driver-arrive",
    title: "Arrived at the next stop",
    description: "Tap it when you stop there. Within 150 m of the stop the list also moves on by itself.",
    side: "top",
  },
  {
    anchor: "driver-end-trip",
    title: "End trip",
    description: "Tap “End trip” at the last stop. Location sharing stops and the trip is marked completed.",
    side: "top",
  },
  {
    anchor: "driver-sos",
    title: "SOS · Report a problem",
    description: "Tell the transport office about a breakdown, a blocked road or an emergency. Your position is sent too.",
    side: "top",
  },
];

export const DRIVER_CABIN_CAMERA_TOUR_ID = "driver-cabin-camera-v1";
/** Cabin camera card (only when Face ID boarding is on and the camera is not on standby). */
export const driverCabinCameraTourSteps: TourStep[] = [
  {
    anchor: "driver-cabin-camera",
    title: "Cabin camera",
    description: "Marks students on and off the bus by face. The counts show riders on board and how full the bus is.",
    when: (ctx) => ctx.locks.faceId,
    side: "top",
  },
  {
    anchor: "driver-camera-action",
    title: "Start camera, then Scan now",
    description: "“Start camera” turns the phone camera on. “Scan now” checks the face in the frame right away.",
    when: (ctx) => ctx.locks.faceId,
    side: "top",
  },
  {
    anchor: "driver-camera-direction",
    title: "Getting on or getting off",
    description: "Says which way people are going. Switch it to “Getting off” at drop stops.",
    when: (ctx) => ctx.locks.faceId,
    side: "top",
  },
  {
    anchor: "driver-camera-auto",
    title: "Auto scan",
    description: "With “Auto scan on” a steady face is checked by itself. Turn it off to scan each person by hand.",
    when: (ctx) => ctx.locks.faceId,
    side: "top",
  },
];
