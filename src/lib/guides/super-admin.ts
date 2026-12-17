import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { ADMIN_APPROVALS_TOUR_ID, ADMIN_USERS_TOUR_ID } from "@/lib/tours/admin";

/** "How it works" for the Super Admin portal (src/app/super-admin). Steps match the real screens. */
export const superAdminGuide: Guide = {
  role: "super_admin",
  version: 3,
  title: "Welcome, Super Admin",
  intro: "Add campuses, manage inter-campus routes, assign administrators, and approve students who travel between campuses.",
  helpHref: HELP_HREF.super_admin,
  welcome: [
    { title: "Campuses", body: "Add and remove campuses.", href: "/super-admin/campuses", icon: "route" },
    { title: "Inter-campus routes", body: "Connect two campuses with road-snapped shuttle corridors.", href: "/super-admin/routes", icon: "route" },
    { title: "Accounts", body: "Make administrators and assign each one their campus.", href: "/super-admin/accounts", icon: "users" },
    { title: "Approvals", body: "Students on special shifts between campuses wait for you here.", href: "/super-admin/approvals", icon: "list" },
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
      tryHref: "/super-admin/campuses",
      tryLabel: "Open Campuses",
    },
    {
      id: "inter-campus-routes",
      title: "Create an inter-campus route",
      summary: "Connect two campuses on the map so transport admins can assign buses and runs.",
      steps: [
        "Open Inter-campus routes and tap “Create route”.",
        "Enter the corridor name and code, then choose the origin and destination campuses.",
        "Optionally tap the road to add intermediate stops between campuses.",
        "Tap “Save corridor”.",
      ],
      tryHref: "/super-admin/routes",
      tryLabel: "Open Inter-campus routes",
    },
    {
      id: "make-admin",
      title: "Make someone an administrator or developer",
      summary: "You give the top roles and pick each administrator's campus.",
      steps: [
        "Open Accounts and find the person.",
        "In “Change role”, pick Administrator, Developer or Super Admin.",
        "For an Administrator, pick their campus.",
        "To take a top role away, pick Student. An administrator then gives them another role.",
      ],
      tryHref: "/super-admin/accounts",
      tryLabel: "Open Accounts",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "give-campuses",
      title: "Assign or change a person's campus",
      summary: "Super admins and developers see all campuses. Every other role has one campus.",
      steps: [
        "Open Accounts and find the administrator or user.",
        "Pick their campus from the Campus dropdown on their row.",
        "A warning lists any campus that has no administrator.",
      ],
      tryHref: "/super-admin/accounts",
      tryLabel: "Open Accounts",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "super-admin-approvals",
      title: "Approve students between campuses",
      summary: "A student added to a special shift between campuses rides only after you approve.",
      steps: ["Open Approvals. You also get a notification for each request.", "Tap “Approve”, or “Reject” with a reason.", "The person who asked is told."],
      tryHref: "/super-admin/approvals",
      tryLabel: "Open Approvals",
      tourId: ADMIN_APPROVALS_TOUR_ID,
    },
  ],
  faqs: [
    {
      q: "Why can't I open the admin or transport portals?",
      a: "Each role uses only its own portal. Administrators run their campuses; you give them the campuses.",
    },
    { q: "Can I change my own role?", a: "No. Nobody changes their own role. Make another super admin first if you need to hand over." },
  ],
};
