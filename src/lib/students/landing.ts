/**
 * Where a student belongs (fares plan F4), safe for the browser: the portal when they can ride, else
 * onboarding (details not saved yet) or the plan choice (details saved, no pass and no pay per trip).
 * Used by the portal, onboarding, plan and payments pages so they never send a student in circles.
 */
export type StudentLanding = "/portal" | "/portal/onboarding" | "/portal/plan";

export function studentLandingPath(a: { profileDone: boolean; hasAccess: boolean }): StudentLanding {
  if (a.hasAccess) return "/portal";
  return a.profileDone ? "/portal/plan" : "/portal/onboarding";
}
