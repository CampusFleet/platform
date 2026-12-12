import type { Guide } from "./types";
import { HELP_HREF } from "./help-href";
import { ADMIN_MAINTENANCE_TOUR_ID, ADMIN_USERS_TOUR_ID } from "@/lib/tours/admin";
import { ADMIN_TEAM_TOUR_ID } from "@/lib/tours/admin";

/** "How it works" for the admin portal. Steps match the real screens under src/app/admin. */
export const adminGuide: Guide = {
  role: "admin",
  version: 4,
  title: "Welcome to admin",
  intro: "Manage accounts and your team, edit your campuses and fee zones, keep the repair register and pay staff.",
  helpHref: HELP_HREF.admin,
  welcome: [
    {
      title: "Accounts and roles",
      body: "Find anyone who can sign in and change what they can open.",
      href: "/admin/users",
      icon: "users",
    },
    {
      title: "Maintenance",
      body: "Log repairs and defects, approve them for the workshop and close them with the bill.",
      href: "/admin/maintenance",
      icon: "settings",
    },
    {
      title: "Staff payroll",
      body: "Set pay for drivers, conductors and staff, and pay a cycle.",
      href: "/admin/salary",
      icon: "money",
    },
  ],
  tasks: [
    {
      id: "change-role",
      title: "Change a user's role",
      summary: "A role decides which portal a person sees.",
      steps: [
        "Open Accounts and roles.",
        "Search by name, email or phone, or filter by role.",
        "In “Change role” on their row, pick the new role.",
        "Read the message and tap “Change role”.",
        "They get the new access the next time the page loads.",
      ],
      tryHref: "/admin/users",
      tryLabel: "Open Accounts and roles",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "add-user",
      title: "Add a user",
      summary: "Create an account for a new staff member, driver, conductor or teacher.",
      steps: [
        "Open Accounts and roles and tap “Add user”.",
        "Enter the “Full name” and “Email”.",
        "Choose the “Role” and the “Campus”.",
        "Tap “Add user”.",
      ],
      tryHref: "/admin/users",
      tryLabel: "Open Accounts and roles",
      tourId: ADMIN_USERS_TOUR_ID,
    },
    {
      id: "team-campuses",
      title: "Give campuses to your team",
      summary: "Each person sees and changes only the campuses you give them.",
      steps: [
        "Give the person a role first in Accounts and roles.",
        "Open Team and campuses and tap the person.",
        "Tick their campuses and tap “Save”.",
        "You give your own campuses to engineers, transport admins and managers.",
        "A warning lists your campuses that have no transport admin.",
      ],
      tryHref: "/admin/team",
      tryLabel: "Open Team and campuses",
      tourId: ADMIN_TEAM_TOUR_ID,
    },
    {
      id: "log-maintenance",
      title: "Log a repair or defect",
      summary: "Every repair, spare part or defect goes in the maintenance register.",
      steps: [
        "Open Maintenance and tap “New entry”.",
        "Enter the “Vehicle number” and the “Item, part or task”.",
        "Add “Quantity” and “Rate (₹)”. The amount is worked out for you.",
        "Describe the defect and add photos if you have them.",
        "Tap “Save entry”. It shows as “Open”.",
      ],
      tryHref: "/admin/maintenance",
      tryLabel: "Open Maintenance",
      tourId: ADMIN_MAINTENANCE_TOUR_ID,
    },
    {
      id: "complete-repair",
      title: "Approve and close a repair",
      summary: "Move a repair from open to the workshop, then mark it done with proof.",
      steps: [
        "Open Maintenance. Tap “Open” to see new entries.",
        "Tap “Approve” to send it to the workshop. It shows as “In workshop”.",
        "When the work is done, tap “Complete”.",
        "Write the “Work done”, add photos and “Upload bill”.",
        "Tap “Mark completed”.",
      ],
      tryHref: "/admin/maintenance",
      tryLabel: "Open Maintenance",
      tourId: ADMIN_MAINTENANCE_TOUR_ID,
    },
    {
      id: "fare-zones",
      title: "Set a fare zone",
      summary: "Students pay the semester fee of the zone of their boarding stop.",
      steps: [
        "Open Campuses and zones and go to “Zones and stops”.",
        "Choose the campus.",
        "Tap “New zone”. Enter the “Zone code”, “Semester pass price (₹)” and “Zone name”.",
        "Tick the stops that belong to the zone.",
        "Tap “Create zone”.",
      ],
      tryHref: "/admin/campuses",
      tryLabel: "Open Campuses and zones",
    },
    {
      id: "payroll",
      title: "Pay staff",
      summary: "Pay drivers, conductors and staff for a pay cycle.",
      steps: [
        "Open Staff payroll.",
        "Check pay per person in “Staff” and per role in “Role rates”.",
        "Tap “Pay a cycle”, check who is paid and how much, then confirm.",
        "See past payouts in “History”.",
      ],
      tryHref: "/admin/salary",
      tryLabel: "Open Staff payroll",
    }
  ],
  faqs: [
    {
      q: "Why can't I open the transport admin or manager portal?",
      a: "Each role uses only its own portal. Give the work to a transport admin or manager of the campus on Team and campuses.",
    },
    {
      q: "I changed a role but the person still sees the old portal.",
      a: "The new role applies the next time their page loads. Ask them to reload or sign in again.",
    },
    {
      q: "Can I change my own role?",
      a: "No. Nobody changes their own role. Ask the owner.",
    },
    {
      q: "The vehicle number is not in the list.",
      a: "Type the registration number by hand. The list only suggests buses that are already in the fleet.",
    },
    {
      q: "A repair was logged by mistake.",
      a: "Tap the cancel button on its row, then “Cancel request”. It stays in the register as “Cancelled”.",
    },
    {
      q: "How do I export the register?",
      a: "Tap “Export” on Maintenance. It saves the entries that match your current filters as an Excel file.",
    },
  ],
};
