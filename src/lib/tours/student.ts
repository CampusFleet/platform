import type { TourStep } from "@/components/tour/TourProvider";
import { boardingWays, joinWays } from "@/lib/attendance";
import type { ValidationLocksConfig } from "@/lib/types";

/**
 * Coach-mark tours for the student portal.
 * Every anchor matches a data-tour attribute on a real element.
 * No demo data: students see their own bus, their own stop.
 */

export const STUDENT_HOME_TOUR_ID = "student-home-v1";

export function studentHomeTourSteps(locks: ValidationLocksConfig): TourStep[] {
  const ways = boardingWays(locks);
  return [
    {
      anchor: "student-bus-number",
      title: "Your bus today",
      description: "This is your bus number, route and shift. It is set by the transport office when you are assigned a seat.",
    },
    {
      anchor: "student-departs",
      title: "When it leaves",
      description: "The departure time is when the bus leaves the main terminal. The 'At your stop' time is earlier — that's when it reaches you.",
    },
    {
      anchor: "student-pickup-stop",
      title: "Your pickup stop",
      description: "The name and landmark of the stop where the bus will pick you up. You can change it in Settings.",
    },
    {
      anchor: "student-show-pass",
      title: ways.length ? `How to board: ${joinWays(ways)}` : "Board the bus",
      description: ways.length ? `Tap here to open your ${locks.dynamicQr ? "dynamic QR pass" : "boarding pass"}. The conductor scans or checks it at the door.` : "Show this to the conductor when you board.",
      when: (ctx) => ctx.locks.dynamicQr || ctx.locks.staticQr,
    },
    {
      anchor: "student-live-map",
      title: "Track your bus live",
      description: "Opens the live map showing where your bus is right now and how many minutes until it reaches your stop.",
    },
  ];
}
