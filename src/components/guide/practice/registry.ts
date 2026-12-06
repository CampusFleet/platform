import type { PracticeScenario } from "./types";
import { studentPractice } from "./student";
import { teacherPractice } from "./teacher";
import { driverPractice } from "./driver";
import { conductorPractice } from "./conductor";
import { transportManagerPractice } from "./transport-manager";
import { transportAdminPractice } from "./transport-admin";
import { adminPractice } from "./admin";

/** All practice scenarios by id. Guide tasks point at them with `practiceId`. */
export const PRACTICE: Record<string, PracticeScenario<any>> = Object.fromEntries(
  [...studentPractice, ...teacherPractice, ...driverPractice, ...conductorPractice, ...transportManagerPractice, ...transportAdminPractice, ...adminPractice].map((s) => [s.id, s])
);
