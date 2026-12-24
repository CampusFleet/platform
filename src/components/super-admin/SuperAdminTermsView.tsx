"use client";
import React, { useMemo, useState } from "react";
import { ExternalLink, FileText, Plus, Send, Trash2, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, IconButton, Input, PageHeader, Textarea, useConfirm, useToast } from "@/components/ui";
import { formatTermsDate, pickVersions, TERMS_MIN_NOTICE_DAYS, type TermsSection, type TermsVersion } from "@/lib/terms";
import { guideHref } from "@/lib/guides/guide-href";

interface Props {
  initialVersions: TermsVersion[];
  contactEmail: string | null;
}

/** Editable section: points are edited as one textarea, one point per line. */
interface DraftSection {
  title: string;
  points: string;
}

const toDraft = (sections: TermsSection[]): DraftSection[] => sections.map((s) => ({ title: s.title, points: s.points.join("\n") }));
const fromDraft = (draft: DraftSection[]): TermsSection[] =>
  draft
    .map((s) => ({ title: s.title.trim(), points: s.points.split("\n").map((p) => p.trim()).filter(Boolean) }))
    .filter((s) => s.title || s.points.length);

/** yyyy-mm-dd in India time, `days` from now (the date input's minimum). */
function dateInputValue(daysFromNow: number): string {
  const d = new Date(Date.now() + daysFromNow * 86_400_000);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/**
 * Super Admin → Terms and Conditions: see the version in force, schedule an update with an effective date
 * (every user is emailed), cancel a scheduled update, and browse all versions.
 */
export function SuperAdminTermsView({ initialVersions, contactEmail }: Props) {
  const toast = useToast();
  const confirm = useConfirm();
  const [versions, setVersions] = useState(initialVersions);
  const { current, upcoming } = useMemo(() => pickVersions(versions), [versions]);
  const minDate = dateInputValue(TERMS_MIN_NOTICE_DAYS);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState(dateInputValue(30));
  const [summary, setSummary] = useState("");
  const [draft, setDraft] = useState<DraftSection[]>(toDraft(current?.sections ?? []));
  const [busy, setBusy] = useState<"publish" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = async () => {
    const res = await fetch("/api/super-admin/terms", { cache: "no-store" });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.success) setVersions(d.versions);
  };

  const startEdit = () => {
    setDraft(toDraft(current?.sections ?? []));
    setSummary("");
    setDate(dateInputValue(30));
    setError(null);
    setEditing(true);
  };

  const setSection = (i: number, patch: Partial<DraftSection>) => setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  const publish = async () => {
    setError(null);
    const sections = fromDraft(draft);
    if (!date || date < minDate) return setError(`Choose an effective date on or after ${formatTermsDate(`${minDate}T00:00:00+05:30`)}.`);
    if (summary.trim().length < 10) return setError("Describe what changed. Users see this in the email and in the app.");
    if (!sections.length || sections.some((s) => !s.title || !s.points.length)) return setError("Every section needs a title and at least one point.");
    // Effective from the start of that day, India time.
    const effectiveAt = `${date}T00:00:00+05:30`;
    const ok = await confirm({
      title: "Publish the new terms?",
      message: `Every user with an email address will be emailed now. The new terms take effect on ${formatTermsDate(effectiveAt)}; from then, users must accept them to keep using Campus Fleet. You can cancel until that date, but emails already sent cannot be recalled.`,
      confirmLabel: "Publish and email users",
    });
    if (!ok) return;
    setBusy("publish");
    try {
      const res = await fetch("/api/super-admin/terms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ effectiveAt, summary: summary.trim(), sections }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not publish the new terms.");
      toast(`Published ${d.version.version}. ${d.version.recipients} email(s) queued.`, { tone: "success" });
      setEditing(false);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const cancel = async (v: TermsVersion) => {
    const ok = await confirm({
      title: "Cancel the scheduled update?",
      message: `${v.version} will not take effect. Emails not sent yet are stopped; users who already got the email are not told automatically.`,
      confirmLabel: "Cancel update",
      destructive: true,
    });
    if (!ok) return;
    setBusy("cancel");
    try {
      const res = await fetch(`/api/super-admin/terms?version=${encodeURIComponent(v.version)}`, { method: "DELETE" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not cancel the update.");
      toast("Scheduled update cancelled.", { tone: "success" });
      await reload();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4 min-w-0">
      <PageHeader
        title="Terms and Conditions"
        description="Every user is emailed. From the effective date they must accept or delete their account."
        info={{ text: `The effective date must be at least ${TERMS_MIN_NOTICE_DAYS} days away. Each user gets an email summary of what changed.`, href: guideHref("super_admin") }}
        actions={
          <a href="/terms" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600 underline underline-offset-2">
            Public page <ExternalLink aria-hidden className="w-4 h-4" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        }
      />
      {!contactEmail && (
        <Alert tone="warning">No contact email is set. Set TERMS_CONTACT_EMAIL (or GMAIL_USER) so users can write to you about the terms.</Alert>
      )}

      <Card>
        <CardHeader title="In force now" icon={<FileText className="w-5 h-5" />} action={current ? <Badge tone="green" dot>{current.version}</Badge> : <Badge>None</Badge>} />
        {current ? (
          <p className="text-sm text-muted-foreground">
            Effective since {formatTermsDate(current.effectiveAt)} · {current.sections.length} section(s).
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">No terms are published yet.</p>
        )}
      </Card>

      {upcoming && (
        <Card>
          <CardHeader title="Scheduled update" icon={<Send className="w-5 h-5" />} action={<Badge tone="amber">Takes effect {formatTermsDate(upcoming.effectiveAt)}</Badge>} />
          <div className="space-y-3 text-sm">
            <p>
              <span className="font-semibold">{upcoming.version}</span> · emailed to {upcoming.recipients} user(s) on {formatTermsDate(upcoming.publishedAt)}.
            </p>
            <p className="whitespace-pre-line rounded-xl bg-subtle border border-border p-3">{upcoming.summary}</p>
            <div className="flex flex-wrap gap-2">
              <a
                href={`/terms?v=${encodeURIComponent(upcoming.version)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Preview <ExternalLink aria-hidden className="w-4 h-4" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              <Button variant="danger" onClick={() => cancel(upcoming)} loading={busy === "cancel"} disabled={busy !== null}>
                Cancel update
              </Button>
            </div>
          </div>
        </Card>
      )}

      {!upcoming && !editing && (
        <Button onClick={startEdit}>
          <Plus aria-hidden className="w-4 h-4" /> Write an update
        </Button>
      )}

      {editing && (
        <Card>
          <CardHeader title="New version" icon={<FileText className="w-5 h-5" />} />
          <div className="space-y-4">
            <Field label="Effective date" hint={`The new terms apply from 00:00 India time on this day. Earliest: ${formatTermsDate(`${minDate}T00:00:00+05:30`)}.`}>
              <Input type="date" min={minDate} value={date} onChange={(e) => setDate(e.target.value)} className="max-w-xs" />
            </Field>
            <Field label="What changed" hint="Plain words. Sent in the email and shown in the app when users are asked to accept.">
              <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={2000} rows={4} />
            </Field>
            {draft.map((s, i) => (
              <div key={i} className="rounded-xl border border-border p-3 space-y-3">
                <div className="flex items-end gap-2">
                  <Field label={`Section ${i + 1} title`} className="flex-1 min-w-0">
                    <Input value={s.title} onChange={(e) => setSection(i, { title: e.target.value })} maxLength={120} />
                  </Field>
                  <IconButton label={`Remove section ${i + 1}`} icon={<Trash2 className="w-4 h-4" />} onClick={() => setDraft((d) => d.filter((_, j) => j !== i))} />
                </div>
                <Field label="Points" hint="One point per line.">
                  <Textarea value={s.points} onChange={(e) => setSection(i, { points: e.target.value })} rows={Math.max(3, s.points.split("\n").length + 1)} />
                </Field>
              </div>
            ))}
            <Button variant="secondary" onClick={() => setDraft((d) => [...d, { title: "", points: "" }])}>
              <Plus aria-hidden className="w-4 h-4" /> Add section
            </Button>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
              <Button onClick={publish} loading={busy === "publish"} disabled={busy !== null}>
                <Send aria-hidden className="w-4 h-4" /> Publish and email users
              </Button>
              <Button variant="secondary" onClick={() => setEditing(false)} disabled={busy !== null}>
                <X aria-hidden className="w-4 h-4" /> Discard
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="All versions" />
        <ul className="divide-y divide-border">
          {[...versions].reverse().map((v) => (
            <li key={v.version} className="py-3 flex flex-wrap items-center gap-2 text-sm min-w-0">
              <a href={`/terms?v=${encodeURIComponent(v.version)}`} target="_blank" rel="noreferrer" className="font-semibold text-brand-600 underline underline-offset-2 truncate">
                {v.version}
              </a>
              {v.cancelledAt ? (
                <Badge>Cancelled</Badge>
              ) : v.version === current?.version ? (
                <Badge tone="green">In force</Badge>
              ) : v.version === upcoming?.version ? (
                <Badge tone="amber">Scheduled</Badge>
              ) : (
                <Badge>Earlier</Badge>
              )}
              <span className="text-muted-foreground">
                Effective {formatTermsDate(v.effectiveAt)} · {v.recipients} email(s)
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
