"use client";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ENGINEER_HUB_TOUR_ID, engineerHubTourSteps } from "@/lib/tours/engineer";

/** Runs the engineer hub tour once (the hub page itself is a server component). */
export function EngineerHubTour() {
  useAutoTour(ENGINEER_HUB_TOUR_ID, engineerHubTourSteps, true);
  return null;
}
