import type { TourStep } from "@/components/tour/TourProvider";
/** Coach-mark tours for the transport engineer portal. Every anchor matches a data-tour on a real element. */
export const ENGINEER_HUB_TOUR_ID = "engineer-hub-v1";
export const engineerHubTourSteps: TourStep[] = [
  {
    anchor: "engineer-hub-modules",
    title: "Your technical setup",
    description: "Cameras, data sources, RFID cards, door cameras and transit settings. Switch bus card readers and door displays on or off. Your campus only.",
    side: "bottom",
  },

];
