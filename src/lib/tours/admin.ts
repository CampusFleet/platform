import type { TourStep } from "@/components/tour/TourProvider";
/**
 * Coach-mark tours for the admin portal.
 * Every anchor matches a data-tour attribute on a real element.
 * Screens with a phone list and a desktop table (from 768 px) have one anchor for each ("-wide" = table);
 * the step list picks the one that is visible at the current screen width.
 */

/** True from Tailwind's md breakpoint (768 px). False on the server. */
function isWide(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches;
}

export const ADMIN_USERS_TOUR_ID = "admin-users-v1";
export function adminUsersTourSteps(): TourStep[] {
  const wide = isWide();
  const roleText = "Pick the new role and confirm with “Change role”. It applies when their page next loads.";
  return [
    {
      anchor: "admin-add-user",
      title: "Add a user",
      description: "“Add user” creates an account for a new staff member, driver, conductor or teacher.",
      side: "bottom",
    },
    {
      anchor: "admin-role-counts",
      title: "People per role",
      description: "How many accounts have each role, from administrators to students.",
    },
    {
      anchor: "admin-user-search",
      title: "Find a person",
      description: "Search by name, email or phone.",
    },
    {
      anchor: "admin-role-filter",
      title: "Show one role",
      description: "Pick a role to list only the accounts that have it.",
    },
    wide
      ? { anchor: "admin-change-role-wide", title: "Change a role", description: roleText, side: "left" }
      : { anchor: "admin-change-role", title: "Change a role", description: roleText },
  ];
}

export const ADMIN_MAINTENANCE_TOUR_ID = "admin-maintenance-v1";
export function adminMaintenanceTourSteps(): TourStep[] {
  const wide = isWide();
  const rowText = "Each entry shows the vehicle, item, defect, amount, photos and status.";
  const actionsText = "“Approve” sends an open entry to the workshop. “Complete” closes it with the work done and bill.";
  return [
    {
      anchor: "admin-maintenance-new",
      title: "Log a repair",
      description: "“New entry” opens the form for the vehicle, part or task, cost and defect photos.",
      side: "bottom",
    },
    {
      anchor: "admin-maintenance-stats",
      title: "The register at a glance",
      description: "Open and in-workshop entries, and what completed repairs have cost.",
    },
    {
      anchor: "admin-maintenance-filters",
      title: "Find an entry",
      description: "Search by bus, item or text, pick a vehicle, or tap a status such as “Open”.",
    },
    wide
      ? { anchor: "admin-maintenance-row-wide", title: "One entry", description: rowText }
      : { anchor: "admin-maintenance-row", title: "One entry", description: rowText },
    wide
      ? { anchor: "admin-maintenance-actions-wide", title: "Move it along", description: actionsText, side: "left" }
      : { anchor: "admin-maintenance-actions", title: "Move it along", description: actionsText, side: "top" },
  ];
}

/** Team and campuses (/admin/team, TeamView). */
export const ADMIN_TEAM_TOUR_ID = "admin-team-v1";
export const adminTeamTourSteps: TourStep[] = [
  {
    anchor: "admin-team-filters",
    title: "Find a person",
    description: "Search by name or email, or show one role.",
    side: "bottom",
  },
  {
    anchor: "admin-team-person",
    title: "Give campuses",
    description: "Tap a person to tick their campuses. They see and change only those campuses.",
    side: "bottom",
  },
  {
    anchor: "admin-team-buses",
    title: "Buses by campus",
    description: "Owner only: each bus belongs to one campus. Pick another campus to move a bus.",
    side: "top",
  },
];

/** Owner approvals (/owner/approvals, ApprovalsView). */
export const ADMIN_APPROVALS_TOUR_ID = "admin-approvals-v1";
export const adminApprovalsTourSteps: TourStep[] = [
  {
    anchor: "admin-approval-card",
    title: "Students waiting for you",
    description: "Each shows the student, the special shift and who asked. “Reject” asks for a reason.",
    side: "bottom",
  },
];
