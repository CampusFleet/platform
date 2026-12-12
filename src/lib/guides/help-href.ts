import type { GuideRole } from "./types";

/** Help page of each portal (same place in the account menu everywhere, WCAG 3.2.6). */
export const HELP_HREF: Record<GuideRole, string> = {
  student: "/portal/help",
  teacher: "/teacher/help",
  driver: "/driver/help",
  conductor: "/conductor/help",
  transport_manager: "/transport-manager/help",
  transport_admin: "/transport-admin/help",
  admin: "/admin/help",
  transport_engineer: "/engineer/help",
  developer: "/developer/help",
};
export const helpHrefFor = (role: string | null | undefined) =>
  role === "owner" ? HELP_HREF.admin : HELP_HREF[(role as GuideRole) ?? "student"] ?? HELP_HREF.student;
