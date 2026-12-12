import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { ADMIN_APPROVALS_TOUR_ID, ADMIN_TEAM_TOUR_ID, ADMIN_USERS_TOUR_ID } from "@/lib/tours/admin";

/** "How it works" for the owner portal (src/app/owner). Steps match the real screens. */
export const ownerGuide: Guide = {
  role: "owner",
  version: 1,
  title: "Welcome, owner",
  intro: "Add campuses, give each one to an administrator, and approve students who travel between campuses.",
  helpHref: HELP_HREF.owner,
  welcome: [
    { title: "Campuses", body: "Add and remove campuses and choose the primary one.", href: "/owner/campuses", icon: "route" },
    { title: "Administrators", body: "Each administrator runs the campuses you give them.", href: "/owner/team", icon: "users" },
    { title: "Approvals", body: "Students on special shifts between campuses wait for you here.", href: "/owner/approvals", icon: "list" },
  ],
  tasks: [
    {
      id: "add-campus",
      title: "Add a campus",
      summary: "A new campus starts empty. Its administrator sets it up.",
      steps: [
        "Open Campuses and tap “Add campus”.",
        "Enter the name, code and map position.",
        "Tap “Save”.",
        "Give the campus to an administrator on Administrators and campuses.",
      ],
      tryHref: "/owner/campuses",
      tryLabel: "Open Campuses",
    },
    {
      id: "make-admin",
      title: "Make someone an administrator or developer",
      summary: "You give the top roles. Administrators give every other role.",
      steps: [
        "Open Accounts and find the person.",
        "In “Change role”, pick Administrator, Developer or Owner.",
        "Read the message and tap “Change role”.",
      ],
      tryHref: "/owner/accounts",
      tryLabel: "Open Accounts",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "give-campuses",
      title: "Give campuses to administrators",
      summary: "An administrator sees and changes only the campuses you give them.",
      steps: [
        "Open Administrators and campuses and tap the person.",
        "Tick their campuses and tap “Save”.",
        "A warning lists campuses that have no administrator.",
      ],
      tryHref: "/owner/team",
      tryLabel: "Open Administrators and campuses",
      tourId: ADMIN_TEAM_TOUR_ID,
    },
    {
      id: "move-bus-campus",
      title: "Move a bus to another campus",
      summary: "Each bus belongs to one campus.",
      steps: [
        "Open Administrators and campuses.",
        "In “Buses by campus”, pick the new campus for the bus.",
        "A bus with runs today or later cannot move until those runs are on another bus.",
      ],
      tryHref: "/owner/team",
      tryLabel: "Open Administrators and campuses",
      tourId: ADMIN_TEAM_TOUR_ID,
    },
    {
      id: "owner-approvals",
      title: "Approve students between campuses",
      summary: "A student added to a special shift between campuses rides only after you approve.",
      steps: ["Open Approvals. You also get a notification for each request.", "Tap “Approve”, or “Reject” with a reason.", "The person who asked is told."],
      tryHref: "/owner/approvals",
      tryLabel: "Open Approvals",
      tourId: ADMIN_APPROVALS_TOUR_ID,
    },
  ],
  faqs: [
    {
      q: "Why can't I open the admin or transport portals?",
      a: "Each role uses only its own portal. Administrators run their campuses; you give them the campuses.",
    },
    { q: "Can I change my own role?", a: "No. Nobody changes their own role. Make another owner first if you need to hand over." },
  ],
};
