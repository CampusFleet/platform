"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Phone, Search, ShieldCheck } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Segmented, Sheet, Skeleton, Textarea, cn, useToast } from "@/components/ui";
import type { TrustSettings } from "@/lib/trust/settings";
import type { TrustBand, TrustStudentRow } from "@/lib/trust/score";
import { BAND_BAR, BAND_LABELS, BAND_TONES, dayAndClock, detailsText, filterTrustRows, kindLabel, reviewLabel, telHref } from "./trust-labels";

/**
 * Student trust (docs/STUDENT_TRUST.md "Screens"), shared by /transport-manager/student-trust and
 * /transport-admin/student-trust. Staff only. List lowest score first; ?student=<id> opens the detail sheet.
 */

export interface TrustFlagItem {
  id: string;
  kind: string;
  points: number;
  createdAt: string;
  busNumber: string | null;
  details: Record<string, unknown>;
  reviewStatus: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  note: string | null;
}

type BandFilter = TrustBand | "all";
const BAND_OPTIONS: { value: BandFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "contact", label: "Contact" },
  { value: "watch", label: "Watch" },
  { value: "good", label: "Good" },
];

export function BandBadge({ band }: { band: TrustBand }) {
  return <Badge tone={BAND_TONES[band]}>{BAND_LABELS[band]}</Badge>;
}

export function ScoreBar({ score, band }: { score: number; band: TrustBand }) {
  const pct = Math.max(0, Math.min(100, score));
  return (
    <div className="flex items-center gap-2 min-w-0">
      <div aria-hidden className="h-2 flex-1 min-w-0 rounded-full bg-subtle overflow-hidden">
        <div className={cn("h-full rounded-full", BAND_BAR[band])} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-sm font-semibold tabular-nums text-foreground shrink-0">
        {pct}
        <span className="sr-only"> out of 100</span>
      </span>
    </div>
  );
}

export function CallLink({ phone, name }: { phone: string | null; name: string | null }) {
  const href = telHref(phone);
  if (!href) return <span className="text-xs text-muted-foreground">No phone number</span>;
  return (
    <a
      href={href}
      aria-label={`Call ${name || "student"}`}
      className="inline-flex items-center justify-center gap-1.5 h-11 px-3.5 rounded-xl border border-border bg-card text-sm font-medium text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring shrink-0"
    >
      <Phone aria-hidden className="w-4 h-4" />
      Call
    </a>
  );
}

/** One row of the list (presentational). */
export function TrustStudentItem({ row, onOpen }: { row: TrustStudentRow; onOpen: (id: string) => void }) {
  return (
    <li className="min-w-0">
      <Card className="p-3 sm:p-4">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onOpen(row.studentId)}
            className="flex-1 min-w-0 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring min-h-11"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-foreground truncate">{row.fullName || "Name not set"}</span>
              <BandBadge band={row.band} />
            </div>
            <p className="text-xs text-muted-foreground truncate mt-0.5">
              {[row.studentIdCode || "Student ID not set", row.busNumber ? `Bus ${row.busNumber}` : null, row.openCount ? `${row.openCount} not reviewed` : null]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="mt-2">
              <ScoreBar score={row.score} band={row.band} />
            </div>
          </button>
          <CallLink phone={row.phone} name={row.fullName} />
        </div>
      </Card>
    </li>
  );
}

export function TrustStudentList({ rows, onOpen }: { rows: TrustStudentRow[]; onOpen: (id: string) => void }) {
  if (!rows.length) {
    return (
      <EmptyState icon={<ShieldCheck aria-hidden className="w-6 h-6" />} title="No students to show">
        Students appear here after a boarding incident (card tapped twice, fake GPS and similar).
      </EmptyState>
    );
  }
  return (
    <ul className="space-y-2" aria-label="Students, lowest score first">
      {rows.map((r) => (
        <TrustStudentItem key={r.studentId} row={r} onOpen={onOpen} />
      ))}
    </ul>
  );
}

export type ReviewChoice = "EXCUSED" | "CONFIRMED";

/** "Contacted" form for one incident (presentational: state lives in the caller). */
export function ContactedForm({
  status,
  note,
  saving,
  error,
  onStatus,
  onNote,
  onSave,
  onCancel,
}: {
  status: ReviewChoice;
  note: string;
  saving: boolean;
  error: string | null;
  onStatus: (s: ReviewChoice) => void;
  onNote: (n: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border bg-subtle p-3">
      <p className="text-sm font-medium text-foreground">Contacted</p>
      <Segmented
        label="Result of the call"
        value={status}
        onChange={onStatus}
        options={[
          { value: "EXCUSED", label: "Excused (give points back)" },
          { value: "CONFIRMED", label: "Confirmed" },
        ]}
      />
      <Field label="Note" hint="What the student said (up to 500 characters)." error={error} required>
        <Textarea value={note} maxLength={500} rows={3} onChange={(e) => onNote(e.target.value)} />
      </Field>
      <div className="flex gap-2 justify-end">
        <Button variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={onSave} disabled={saving || !note.trim()}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}

/** Body of the detail sheet: score, call, incident history with the "Contacted" action. */
export function TrustStudentDetail({
  student,
  flags,
  readOnly,
  reviewing,
  renderForm,
  onReview,
}: {
  student: TrustStudentRow;
  flags: TrustFlagItem[];
  readOnly?: boolean;
  reviewing?: string | null;
  renderForm?: (flagId: string) => React.ReactNode;
  onReview?: (flagId: string) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 min-w-0">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-semibold text-foreground truncate">{student.fullName || "Name not set"}</span>
            <BandBadge band={student.band} />
          </div>
          <p className="text-xs text-muted-foreground truncate">{student.studentIdCode || "Student ID not set"}</p>
          <div className="mt-2">
            <ScoreBar score={student.score} band={student.band} />
          </div>
        </div>
        <CallLink phone={student.phone} name={student.fullName} />
      </div>
      <section aria-label="Incident history">
        <h3 className="text-sm font-semibold text-foreground mb-2">Incidents</h3>
        {flags.length === 0 ? (
          <p className="text-sm text-muted-foreground">No incidents.</p>
        ) : (
          <ol className="space-y-2">
            {flags.map((f) => {
              const facts = detailsText(f.details);
              const done = f.reviewStatus === "EXCUSED" || f.reviewStatus === "CONFIRMED";
              return (
                <li key={f.id} className="rounded-xl border border-border p-3 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <p className="text-sm font-medium text-foreground min-w-0">{kindLabel(f.kind)}</p>
                    <span className={cn("text-sm font-semibold tabular-nums shrink-0", f.reviewStatus === "EXCUSED" ? "text-muted-foreground line-through" : "text-danger")}>
                      −{f.points} points
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {[dayAndClock(f.createdAt), f.busNumber ? `Bus ${f.busNumber}` : null].filter(Boolean).join(" · ")}
                  </p>
                  {facts && <p className="text-xs text-foreground mt-1">{facts}</p>}
                  <p className="text-xs text-muted-foreground mt-1">
                    {reviewLabel(f.reviewStatus)}
                    {f.reviewedBy && done ? ` by ${f.reviewedBy}` : ""}
                    {f.reviewedAt && done ? `, ${dayAndClock(f.reviewedAt)}` : ""}
                  </p>
                  {f.note && <p className="text-xs text-foreground mt-1 break-words">Note: {f.note}</p>}
                  {!readOnly && reviewing !== f.id && (
                    <div className="mt-2">
                      <Button variant="secondary" onClick={() => onReview?.(f.id)}>
                        {done ? "Change after a call" : "Contacted"}
                      </Button>
                    </div>
                  )}
                  {!readOnly && reviewing === f.id && renderForm?.(f.id)}
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

type Detail = { student: TrustStudentRow; flags: TrustFlagItem[] };

async function readJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String((body as { error?: string }).error || "Something went wrong. Try again."));
  return body as T;
}

export function StudentTrustView({ readOnly = false }: { readOnly?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const openId = params.get("student");

  const [rows, setRows] = useState<TrustStudentRow[] | null>(null);
  const [settings, setSettings] = useState<TrustSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [band, setBand] = useState<BandFilter>("all");
  const [q, setQ] = useState("");

  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [choice, setChoice] = useState<ReviewChoice>("CONFIRMED");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    try {
      const r = await readJson<{ settings: TrustSettings; students: TrustStudentRow[] }>(await fetch("/api/trust/students", { cache: "no-store" }));
      setRows(r.students);
      setSettings(r.settings);
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
      setRows((prev) => prev ?? []);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    setDetailError(null);
    try {
      setDetail(await readJson<Detail>(await fetch(`/api/trust/students/${encodeURIComponent(id)}`, { cache: "no-store" })));
    } catch (e) {
      setDetailError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    setDetail(null);
    setReviewing(null);
    if (openId) void loadDetail(openId);
  }, [openId, loadDetail]);

  const setOpen = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set("student", id);
    else sp.delete("student");
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const startReview = (flagId: string) => {
    setReviewing(flagId);
    setChoice("CONFIRMED");
    setNote("");
    setFormError(null);
  };

  const saveReview = async () => {
    if (!reviewing || !openId) return;
    if (!note.trim()) return setFormError("Write a short note.");
    setSaving(true);
    setFormError(null);
    try {
      await readJson(
        await fetch(`/api/trust/flags/${encodeURIComponent(reviewing)}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: choice, note: note.trim() }),
        })
      );
      toast(choice === "EXCUSED" ? "Excused. The points are back." : "Saved as confirmed.", { tone: "success" });
      setReviewing(null);
      await Promise.all([loadDetail(openId), loadList()]);
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const shown = useMemo(() => filterTrustRows(rows ?? [], band, q), [rows, band, q]);

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-4 min-w-0">
      <PageHeader
        title="Student trust"
        description={
          settings
            ? `Score out of 100 from boarding incidents in the last ${settings.windowDays} days. Watch below ${settings.watchBelow}, contact below ${settings.contactBelow}. Students never see this.`
            : "Score out of 100 from boarding incidents. Students never see this."
        }
      />
      {loadError && <Alert tone="danger">{loadError}</Alert>}
      <Segmented label="Filter by band" value={band} onChange={setBand} options={BAND_OPTIONS} />
      <Field label="Search">
        <div className="relative">
          <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, student ID or phone" type="search" />
        </div>
      </Field>
      {rows === null ? (
        <div className="space-y-2">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        <TrustStudentList rows={shown} onOpen={setOpen} />
      )}
      <Sheet open={Boolean(openId)} onClose={() => setOpen(null)} title={detail?.student.fullName || "Student"}>
        {detailError ? (
          <Alert tone="danger">{detailError}</Alert>
        ) : !detail ? (
          <Skeleton className="h-40" />
        ) : (
          <TrustStudentDetail
            student={detail.student}
            flags={detail.flags}
            readOnly={readOnly}
            reviewing={reviewing}
            onReview={startReview}
            renderForm={() => (
              <ContactedForm
                status={choice}
                note={note}
                saving={saving}
                error={formError}
                onStatus={setChoice}
                onNote={setNote}
                onSave={saveReview}
                onCancel={() => setReviewing(null)}
              />
            )}
          />
        )}
      </Sheet>
    </div>
  );
}
