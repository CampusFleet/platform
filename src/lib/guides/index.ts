import type { Guide, GuideRole } from "./types";
import { studentGuide } from "./student";
import { teacherGuide } from "./teacher";
import { driverGuide } from "./driver";
import { conductorGuide } from "./conductor";
import { transportManagerGuide } from "./transport-manager";
import { transportAdminGuide } from "./transport-admin";
import { adminGuide } from "./admin";
import { engineerGuide } from "./engineer";
import { developerGuide } from "./developer";
import { superAdminGuide } from "./super-admin";

/** Guides by role. Guides hold functions (`when`, `dynamicSteps`), so server pages pass the role, never the guide object. */
export const GUIDES: Record<GuideRole, Guide> = {
  student: studentGuide,
  teacher: teacherGuide,
  driver: driverGuide,
  conductor: conductorGuide,
  transport_manager: transportManagerGuide,
  transport_admin: transportAdminGuide,
  admin: adminGuide,
  super_admin: superAdminGuide,
  transport_engineer: engineerGuide,
  developer: developerGuide,
};
/** Prefer importing from "@/lib/guides/guide-href" in client screens: this index pulls in every guide. */
export { guideHref } from "./guide-href";
