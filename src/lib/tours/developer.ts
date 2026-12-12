import type { TourStep } from "@/components/tour/TourProvider";
/** Coach-mark tours for the developer portal. Every anchor matches a data-tour on a real element. */
export const DEV_INBOX_TOUR_ID = "developer-inbox-v1";
export const devInboxTourSteps: TourStep[] = [
  {
    anchor: "dev-inbox-filters",
    title: "Find an error",
    description: "Search the message, and show “Open”, “Fixed” or “Ignored” errors from the server or browsers.",
    side: "bottom",
  },
  {
    anchor: "dev-inbox-first",
    title: "Errors by kind",
    description: "Count, roles hit and page for each. Tap one for its request, stack and server log.",
    side: "bottom",
  },
  {
    anchor: "dev-inbox-refresh",
    title: "Refresh",
    description: "New errors also come as a notification, so you rarely need this.",
    side: "bottom",
  },
];
