import type { TourStep } from "@/components/tour/TourProvider";
/** Coach-mark tours for the transport engineer portal. Every anchor matches a data-tour on a real element. */
export const ENGINEER_HUB_TOUR_ID = "engineer-hub-v1";
export const engineerHubTourSteps: TourStep[] = [
  {
    anchor: "engineer-hub-modules",
    title: "Your technical setup",
    description: "Cameras, data sources, RFID readers and cards, door displays, door cameras and transit settings, for your campus only.",
    side: "bottom",
  },

];
