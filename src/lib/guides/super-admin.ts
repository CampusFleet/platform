import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { ADMIN_USERS_TOUR_ID } from "@/lib/tours/admin";

/** "How it works" for the Super Admin portal (src/app/super-admin). Steps match the real screens. */
export const superAdminGuide: Guide = {
  role: "super_admin",
  version: 4,
  title: "Welcome, Super Admin",
  intro: "Add campuses, schedule occasional inter-campus trips, manage shuttle corridors, and assign administrators.",
  helpHref: HELP_HREF.super_admin,
  welcome: [
    { title: "Campuses", body: "Add and remove campuses.", href: "/super-admin/campuses", icon: "route" },
    { title: "Inter-campus trips", body: "Schedule occasional campus-to-campus shuttles with automatic route and bus allocation.", href: "/super-admin/trips", icon: "route" },
    { title: "Inter-campus routes", body: "Connect two campuses with road-snapped shuttle corridors.", href: "/super-admin/routes", icon: "route" },
    { title: "Accounts", body: "Make administrators and assign each one their campus.", href: "/super-admin/accounts", icon: "users" },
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
      id: "inter-campus-trips",
      title: "Schedule an inter-campus trip",
      summary: "Assign students and teachers between two campuses; route, bus and crew are picked automatically.",
      steps: [
        "Open Inter-campus trips and tap “Schedule trip”.",
        "Pick the origin campus, destination campus, date and departure time (plus return trip if needed).",
        "Select the students and teachers riding the shuttle.",
        "Check the auto-allocated route, bus and crew, then tap “Schedule & auto-allocate”.",
      ],
      tryHref: "/super-admin/trips",
      tryLabel: "Open Inter-campus trips",
    },
    {
      id: "inter-campus-routes",
      title: "Create an inter-campus route",
      summary: "Connect two campuses on the map or let inter-campus trip scheduling generate a direct corridor.",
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
  ],
  faqs: [
    {
      q: "Why can't I open the admin or transport portals?",
      a: "Each role uses only its own portal. Administrators run their campuses; you give them the campuses.",
    },
    { q: "Can I change my own role?", a: "No. Nobody changes their own role. Make another super admin first if you need to hand over." },
  ],
};
