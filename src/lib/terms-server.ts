import { db } from "@/lib/supabaseClient";
import { escapeHtml } from "@/lib/email";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import {
  computeTermsStatus,
  formatTermsDate,
  noticeError,
  pickVersions,
  versionLabel,
  type PublishTermsInput,
  type TermsSection,
  type TermsStatus,
  type TermsVersion,
} from "@/lib/terms";

/**
 * Terms and Conditions, server side (rules and types: src/lib/terms.ts).
 * Publishing (Postgres function publish_terms_version) queues one email per user in the notification_emails outbox (drained every 5 minutes by
 * /api/cron/fleet-readiness, see drainNotificationEmailOutbox).
 */

export class TermsError extends Error {
  constructor(message: string, public status = 400, public code = "INVALID") {
    super(message);
  }
}

/** Address users can write to about the terms (shown on /terms, in the prompt and in emails). */
export function termsContactEmail(): string | null {
  return (process.env.TERMS_CONTACT_EMAIL || process.env.GMAIL_USER || "").trim() || null;
}

type Row = {
  version: string;
  summary: string;
  sections: unknown;
  effective_at: string;
  published_at: string;
  cancelled_at: string | null;
  recipients: number;
};

function toVersion(r: Row): TermsVersion {
  const sections = Array.isArray(r.sections) ? (r.sections as TermsSection[]) : [];
  return {
    version: r.version,
    summary: r.summary,
    sections,
    effectiveAt: r.effective_at,
    publishedAt: r.published_at,
    cancelledAt: r.cancelled_at,
    recipients: r.recipients,
  };
}

export async function listTermsVersions(): Promise<TermsVersion[]> {
  const { data, error } = await db
    .from("terms_versions")
    .select("version, summary, sections, effective_at, published_at, cancelled_at, recipients")
    .order("effective_at", { ascending: true });
  if (error) throw new Error(`terms_versions: ${error.message}`);
  return (data as Row[]).map(toVersion);
}

export async function loadPublicTerms(now = new Date()) {
  const versions = await listTermsVersions();
  return { ...pickVersions(versions, now), versions: versions.filter((v) => !v.cancelledAt), contactEmail: termsContactEmail() };
}

export async function getTermsStatus(userId: string, now = new Date()): Promise<TermsStatus> {
  const [versions, { data: accepted, error }] = await Promise.all([
    listTermsVersions(),
    db.from("terms_acceptances").select("version").eq("user_id", userId),
  ]);
  if (error) throw new Error(`terms_acceptances: ${error.message}`);
  return computeTermsStatus(versions, new Set((accepted || []).map((a) => a.version)), termsContactEmail(), now);
}

/**
 * Records that the user accepted `version`. Only the version in force or the next scheduled one can be
 * accepted (an old or cancelled version is rejected, so the client must show the current text).
 */
export async function acceptTerms(
  userId: string,
  version: string,
  source: "ONBOARDING" | "PROMPT",
  userAgent: string | null,
  now = new Date()
): Promise<void> {
  const { current, upcoming } = pickVersions(await listTermsVersions(), now);
  if (version !== current?.version && version !== upcoming?.version) {
    throw new TermsError("The Terms and Conditions changed. Reload the page and accept the new version.", 409, "TERMS_CHANGED");
  }
  const { error } = await db
    .from("terms_acceptances")
    .upsert({ user_id: userId, version, source, user_agent: userAgent?.slice(0, 300) || null }, { onConflict: "user_id,version", ignoreDuplicates: true });
  if (error) throw new Error(`terms_acceptances upsert: ${error.message}`);
}

/** Subject, text and HTML of the "terms are changing" email. Every interpolated value is escaped. */
export function renderTermsUpdateEmail(
  p: { version: string; effectiveAt: string; summary: string },
  baseUrl: string,
  contactEmail: string | null
) {
  const date = formatTermsDate(p.effectiveAt);
  const termsUrl = `${baseUrl}/terms?v=${encodeURIComponent(p.version)}`;
  const subject = `Campus Fleet Terms and Conditions are changing on ${date}`;
  const contactLine = contactEmail ? `contact us at ${contactEmail}` : "contact the university transport office";
  const text = [
    "Hello,",
    "",
    `We are updating the Campus Fleet Terms and Conditions. The new terms take effect on ${date}.`,
    "",
    "What is changing:",
    p.summary,
    "",
    `Read the full new terms: ${termsUrl}`,
    "",
    `From ${date} you will be asked to accept the new terms to keep using Campus Fleet.`,
    `If you do not agree, you can delete your account in Settings before that date, or ${contactLine}.`,
    "",
    "You are receiving this because you have a Campus Fleet account. This is a service message about your account.",
  ].join("\n");
  const html = `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#111;line-height:1.5;max-width:560px;margin:0 auto;padding:16px">
<h1 style="font-size:20px;margin:0 0 12px">Our Terms and Conditions are changing</h1>
<p>We are updating the Campus Fleet Terms and Conditions. The new terms take effect on <strong>${escapeHtml(date)}</strong>.</p>
<h2 style="font-size:16px;margin:16px 0 4px">What is changing</h2>
<p style="white-space:pre-line;background:#f5f5f5;border-radius:8px;padding:12px">${escapeHtml(p.summary)}</p>
<p><a href="${escapeHtml(termsUrl)}" style="display:inline-block;background:#6d28d9;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:bold">Read the new terms</a></p>
<p>From ${escapeHtml(date)} you will be asked to accept the new terms to keep using Campus Fleet.</p>
<p>If you do not agree, you can <strong>delete your account in Settings</strong> before that date, or ${
    contactEmail ? `contact us at <a href="mailto:${escapeHtml(contactEmail)}">${escapeHtml(contactEmail)}</a>` : "contact the university transport office"
  }.</p>
<p style="color:#666;font-size:12px;margin-top:24px">You are receiving this because you have a Campus Fleet account. This is a service message about your account. Version ${escapeHtml(p.version)}.</p>
</body></html>`;
  return { subject, text, html };
}

/** Publishes a new version with a future effective date and emails every user. One scheduled version at a time. */
export async function publishTerms(input: PublishTermsInput, actor: AuditActor, now = new Date()): Promise<TermsVersion> {
  const effectiveAt = new Date(input.effectiveAt);
  const tooSoon = noticeError(effectiveAt, now);
  if (tooSoon) throw new TermsError(tooSoon);
  const versions = await listTermsVersions();
  const { upcoming } = pickVersions(versions, now);
  if (upcoming) {
    throw new TermsError(`An update is already scheduled for ${formatTermsDate(upcoming.effectiveAt)}. Cancel it first.`, 409, "ALREADY_SCHEDULED");
  }
  const base = versionLabel(effectiveAt);
  const taken = new Set(versions.map((v) => v.version));
  let version = base;
  for (let n = 2; taken.has(version); n++) version = `${base}-${n}`;
  const effectiveIso = effectiveAt.toISOString();
  const subject = renderTermsUpdateEmail({ version, effectiveAt: effectiveIso, summary: input.summary }, "", null).subject;
  // One transaction: the version row and one queued email per user (migration 20270127).
  const { data, error } = await (db as any).rpc("publish_terms_version", {
    p_version: version,
    p_summary: input.summary,
    p_sections: input.sections,
    p_effective_at: effectiveIso,
    p_published_by: actor.userId,
    p_subject: subject,
  });
  if (error) {
    if (/TERMS_ALREADY_SCHEDULED/.test(error.message || "")) throw new TermsError("An update is already scheduled. Cancel it first.", 409, "ALREADY_SCHEDULED");
    throw new Error(`publish_terms_version: ${error.message}`);
  }
  const recipients = Number(data) || 0;
  await writeAudit(actor, {
    action: "TERMS_PUBLISHED",
    entity: "terms_versions",
    entityId: version,
    newValue: { effectiveAt: effectiveIso, recipients, summary: input.summary },
  });
  return { version, summary: input.summary, sections: input.sections, effectiveAt: effectiveIso, publishedAt: now.toISOString(), cancelledAt: null, recipients };
}

/** Cancels a scheduled (not yet in force) version and stops its unsent emails. */
export async function cancelScheduledTerms(version: string, actor: AuditActor): Promise<void> {
  const { data, error } = await (db as any).rpc("cancel_terms_version", { p_version: version });
  if (error) throw new Error(`cancel_terms_version: ${error.message}`);
  if (data !== true) throw new TermsError("Only an update that has not taken effect yet can be cancelled.", 409, "NOT_SCHEDULED");
  await writeAudit(actor, { action: "TERMS_CANCELLED", entity: "terms_versions", entityId: version });
}
