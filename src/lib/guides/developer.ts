import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { DEV_INBOX_TOUR_ID } from "@/lib/tours/developer";

/** "How it works" for the developer portal (src/app/developer). */
export const developerGuide: Guide = {
  role: "developer",
  version: 1,
  title: "Welcome, developer",
  intro: "See every error any role hits, with the request that caused it, and track the fix.",
  helpHref: HELP_HREF.developer,
  welcome: [
    { title: "Error inbox", body: "Errors from the server and from browsers, grouped by kind.", href: "/developer", icon: "alert" },
  ],
  tasks: [
    {
      id: "read-error",
      title: "Find out what went wrong",
      summary: "Each error keeps its latest requests: who, which page, the stack and the server log.",
      steps: [
        "Open Errors. “Open” shows errors nobody has handled.",
        "Tap an error to see its details.",
        "Pick an occurrence to see its request, user, role, stack and log lines.",
        "Tap “Copy” to paste it into a bug report.",
      ],
      tryHref: "/developer",
      tryLabel: "Open Errors",
      tourId: DEV_INBOX_TOUR_ID,
    },
    {
      id: "close-error",
      title: "Mark an error fixed or ignored",
      summary: "Fixed errors come back as open if they happen again.",
      steps: ["Open the error.", "Tap “Mark fixed” after the fix is live, or “Ignore” for noise.", "Ignored errors send no more alerts."],
      tryHref: "/developer",
      tryLabel: "Open Errors",
    },
  ],
  faqs: [
    { q: "Why are some values “[removed]”?", a: "Passwords, codes, tokens, keys and cookies are removed before an error is saved. Photos show only their size." },
    { q: "When am I notified?", a: "For a new error, one that comes back after “Mark fixed”, or a spike (10 or more in an hour and five times the hour before). At most once an hour per error." },
    { q: "How long are errors kept?", a: "30 days." },
  ],
};
