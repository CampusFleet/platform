import { z } from "zod";

/**
 * Terms and Conditions: shared types and rules (safe for client and server).
 *
 * Versions live in `terms_versions` (migration 20270127). The super admin publishes a new version with a future
 * effective date; every user is emailed straight away. From the effective date each user must accept the new
 * version (clickwrap) before using the app, or delete their account. Acceptances are stored per user and version
 * in `terms_acceptances`. Server code: src/lib/terms-server.ts.
 */

/** Minimum days between publishing a change and it taking effect, so users have time to read it or leave. */
export const TERMS_MIN_NOTICE_DAYS = 7;

export interface TermsSection {
  title: string;
  points: string[];
}

export interface TermsVersion {
  version: string;
  summary: string;
  sections: TermsSection[];
  effectiveAt: string;
  publishedAt: string;
  cancelledAt: string | null;
  recipients: number;
}

export interface TermsStatus {
  /** Version in force now (null only before the first version exists). */
  current: Pick<TermsVersion, "version" | "summary" | "effectiveAt"> | null;
  /** Next scheduled version, if one is published and not yet in force. */
  upcoming: Pick<TermsVersion, "version" | "summary" | "effectiveAt"> | null;
  /** The user has not accepted the version in force: the app must ask before going on. */
  mustAccept: boolean;
  /** An upcoming version exists that the user has not accepted yet. */
  upcomingPending: boolean;
  contactEmail: string | null;
}

/** Picks the version in force and the next scheduled one. Ignores cancelled versions. */
export function pickVersions<T extends { effectiveAt: string; cancelledAt: string | null }>(
  versions: T[],
  now: Date = new Date()
): { current: T | null; upcoming: T | null } {
  const live = versions.filter((v) => !v.cancelledAt).sort((a, b) => Date.parse(a.effectiveAt) - Date.parse(b.effectiveAt));
  const t = now.getTime();
  const past = live.filter((v) => Date.parse(v.effectiveAt) <= t);
  return { current: past[past.length - 1] ?? null, upcoming: live.find((v) => Date.parse(v.effectiveAt) > t) ?? null };
}

export function computeTermsStatus(
  versions: TermsVersion[],
  acceptedVersions: Set<string>,
  contactEmail: string | null,
  now: Date = new Date()
): TermsStatus {
  const { current, upcoming } = pickVersions(versions, now);
  const brief = (v: TermsVersion | null) => (v ? { version: v.version, summary: v.summary, effectiveAt: v.effectiveAt } : null);
  return {
    current: brief(current),
    upcoming: brief(upcoming),
    mustAccept: Boolean(current && !acceptedVersions.has(current.version)),
    upcomingPending: Boolean(upcoming && !acceptedVersions.has(upcoming.version)),
    contactEmail,
  };
}

/** Version label from the effective date, e.g. "TERMS-2027-03-01". */
export function versionLabel(effectiveAt: Date): string {
  return `TERMS-${effectiveAt.toISOString().slice(0, 10)}`;
}

const text = (max: number) => z.string().trim().min(1).max(max);

export const publishTermsInput = z.object({
  /** ISO date-time the new terms take effect. */
  effectiveAt: z.string().datetime({ offset: true, message: "Choose the date the new terms take effect." }),
  summary: z.string().trim().min(10, "Describe what changed (at least 10 characters).").max(2000),
  sections: z
    .array(
      z.object({
        title: text(120),
        points: z.array(text(1000)).min(1, "Every section needs at least one point.").max(30),
      })
    )
    .min(1, "Add at least one section.")
    .max(30),
});
export type PublishTermsInput = z.infer<typeof publishTermsInput>;

/** Returns an error message when the effective date gives users too little notice. */
export function noticeError(effectiveAt: Date, now: Date = new Date(), minDays = TERMS_MIN_NOTICE_DAYS): string | null {
  if (Number.isNaN(effectiveAt.getTime())) return "Choose the date the new terms take effect.";
  const earliest = now.getTime() + minDays * 86_400_000;
  // One hour of slack so "exactly N days from now" picked in a date input is accepted.
  if (effectiveAt.getTime() < earliest - 3_600_000) {
    return `Give users at least ${minDays} days' notice: the earliest effective date is ${new Date(earliest).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.`;
  }
  return null;
}

export function formatTermsDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
}
