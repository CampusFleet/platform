/**
 * When the one-time "How the portal works" intro video shows (IntroVideoGate; pure, tests in src/test/intro-video.test.ts).
 * Only inside a portal, for that portal's role (one role, one portal: never another role's video), never on
 * shared or signed-out pages. Seen state: `users.guides_seen[role]` = the intro video version (GET/POST /api/guides).
 */
import { ALL_ROLES, PORTAL_OF_ROLE, portalOfPath, type AppRole } from "@/lib/security/roles";
import type { GuideRole } from "./types";

/** Same idea as TermsGate's SKIP list, plus chat. */
export const INTRO_SKIP = ["/login", "/terms", "/privacy", "/portal/onboarding", "/account-deleted", "/verify", "/inter-campus/rsvp", "/auth", "/download", "/chat"];

const ROLE_OF_PORTAL: Record<string, AppRole> = Object.fromEntries(ALL_ROLES.map((r) => [PORTAL_OF_ROLE[r], r]));

/** Role whose portal `path` is in ("/admin/users" → "admin"), or null for skipped / shared pages. */
export function introRoleOfPath(path: string): GuideRole | null {
  if (INTRO_SKIP.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  const portal = portalOfPath(path);
  return portal ? (ROLE_OF_PORTAL[portal] ?? null) : null;
}

/** Show the intro on `path` when its role's seen version is older than the current video version. */
export function shouldShowIntro({ path, seenVersion, version }: { path: string; seenVersion: number; version: number }): boolean {
  return introRoleOfPath(path) !== null && (Number.isFinite(seenVersion) ? seenVersion : 0) < version;
}
