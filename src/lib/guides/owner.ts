import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { ADMIN_APPROVALS_TOUR_ID, ADMIN_USERS_TOUR_ID } from "@/lib/tours/admin";

/** "How it works" for the owner portal (src/app/owner). Steps match the real screens. */
export const ownerGuide: Guide = {
  role: "owner",
  version: 2,
  title: "Welcome, owner",
  intro: "Add campuses, give each one to an administrator, and approve students who travel between campuses.",
  helpHref: HELP_HREF.owner,
  welcome: [
    { title: "Campuses", body: "Add and remove campuses.", href: "/owner/campuses", icon: "route" },
    { title: "Accounts", body: "Make administrators and assign each one their campus.", href: "/owner/accounts", icon: "users" },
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
        "Assign an administrator to the campus on Accounts.",
      ],
      tryHref: "/owner/campuses",
      tryLabel: "Open Campuses",
    },
    {
      id: "make-admin",
      title: "Make someone an administrator or developer",
      summary: "You give the top roles and pick each administrator's campus.",
      steps: [
        "Open Accounts and find the person.",
        "In “Change role”, pick Administrator, Developer or Owner.",
        "For an Administrator, pick their campus.",
        "To take a top role away, pick Student. An administrator then gives them another role.",
      ],
      tryHref: "/owner/accounts",
      tryLabel: "Open Accounts",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "give-campuses",
      title: "Assign or change a person's campus",
      summary: "Owners and developers see all campuses. Every other role has one campus.",
      steps: [
        "Open Accounts and find the administrator or user.",
        "Pick their campus from the Campus dropdown on their row.",
        "A warning lists any campus that has no administrator.",
      ],
      tryHref: "/owner/accounts",
      tryLabel: "Open Accounts",
      tourId: ADMIN_USERS_TOUR_ID,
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
