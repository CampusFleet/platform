import type { TourStep } from "@/components/tour/TourProvider";

/**
 * Coach-mark tours for the driver portal.
 * Every anchor matches a data-tour attribute on a real element.
 * Short steps: drivers glance at the phone while stopped.
 */

export const DRIVER_HOME_TOUR_ID = "driver-home-v1";

export const driverHomeTourSteps: TourStep[] = [
  {
    anchor: "driver-trip-info",
    title: "Today's trip",
    description: "Your route, shift and bus are shown here. The transport office assigns these.",
    side: "bottom",
  },
  {
    anchor: "driver-start-trip",
    title: "Start sharing your location",
    description: "Tap when you are ready to depart. This starts the trip and shares your bus's GPS so students can track it live.",
    side: "top",
  },
  {
    anchor: "driver-arrive",
    title: "Mark each stop as you arrive",
    description: "Tap when your bus pulls in at the next stop. The app moves the roster forward so the conductor knows who to expect.",
    side: "top",
  },
  {
    anchor: "driver-sos",
    title: "Report a problem (SOS)",
    description: "Sends an alert with your position to the transport office. Use for accidents, medical emergencies or bus breakdowns.",
    side: "top",
  },
  {
    anchor: "driver-end-trip",
    title: "End the trip",
    description: "Tap when all students have alighted. This stops GPS sharing and closes the manifest.",
    side: "top",
  },
];
