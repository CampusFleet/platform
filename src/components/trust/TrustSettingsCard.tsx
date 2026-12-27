"use client";
import React, { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Input, Skeleton, useToast } from "@/components/ui";
import type { TrustKind, TrustSettings } from "@/lib/trust/settings";
import { CLIENT_DEFAULT_TRUST_SETTINGS, CLIENT_TRUST_KINDS, CLIENT_TRUST_LIMITS, KIND_LABELS } from "./trust-labels";

/**
 * Transport admin settings → "Student trust score" (docs/STUDENT_TRUST.md "Settings"). Reads and writes
 * /api/transport-admin/trust-settings. Read-only for the transport manager (the API refuses their PATCH too).
 */

export type TrustSettingsForm = {
  windowDays: string;
  watchBelow: string;
  contactBelow: string;
  points: Record<TrustKind, string>;
};

export const toForm = (s: TrustSettings): TrustSettingsForm => ({
  windowDays: String(s.windowDays),
  watchBelow: String(s.watchBelow),
  contactBelow: String(s.contactBelow),
  points: Object.fromEntries(CLIENT_TRUST_KINDS.map((k) => [k, String(s.points[k])])) as Record<TrustKind, string>,
});

const intIn = (v: string, min: number, max: number): number | null => {
  const n = v.trim() === "" ? NaN : Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

/** The form as settings, or the first problem in plain words. Same limits as the API. */
export function parseTrustForm(f: TrustSettingsForm): { ok: true; settings: TrustSettings } | { ok: false; field: string; error: string } {
  const L = CLIENT_TRUST_LIMITS;
  const windowDays = intIn(f.windowDays, L.windowDays.min, L.windowDays.max);
  if (windowDays == null) return { ok: false, field: "windowDays", error: `Use a whole number of days from ${L.windowDays.min} to ${L.windowDays.max}.` };
  const watchBelow = intIn(f.watchBelow, 1, L.threshold.max);
  if (watchBelow == null) return { ok: false, field: "watchBelow", error: `Use a whole number from 1 to ${L.threshold.max}.` };
  const contactBelow = intIn(f.contactBelow, 1, L.threshold.max);
  if (contactBelow == null) return { ok: false, field: "contactBelow", error: `Use a whole number from 1 to ${L.threshold.max}.` };
  if (contactBelow >= watchBelow) return { ok: false, field: "contactBelow", error: "Contact must be below Watch." };
  const points = {} as Record<TrustKind, number>;
  for (const k of CLIENT_TRUST_KINDS) {
    const p = intIn(f.points[k], L.points.min, L.points.max);
    if (p == null) return { ok: false, field: k, error: `Use a whole number of points from ${L.points.min} to ${L.points.max}.` };
    points[k] = p;
  }
  return { ok: true, settings: { windowDays, watchBelow, contactBelow, points } };
}

/** The form fields (presentational). */
export function TrustSettingsFields({
  form,
  readOnly,
  errorField,
  error,
  onChange,
}: {
  form: TrustSettingsForm;
  readOnly: boolean;
  errorField?: string | null;
  error?: string | null;
  onChange: (f: TrustSettingsForm) => void;
}) {
  const err = (field: string) => (errorField === field ? error ?? null : null);
  const num = (value: string, set: (v: string) => void) => (
    <Input type="number" inputMode="numeric" value={value} disabled={readOnly} onChange={(e) => set(e.target.value)} />
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Window (days)" hint="Incidents older than this stop counting." error={err("windowDays")}>
          {num(form.windowDays, (v) => onChange({ ...form, windowDays: v }))}
        </Field>
        <Field label="Watch below" hint="Score under this shows Watch." error={err("watchBelow")}>
          {num(form.watchBelow, (v) => onChange({ ...form, watchBelow: v }))}
        </Field>
        <Field label="Contact below" hint="Score under this shows Contact and notifies staff." error={err("contactBelow")}>
          {num(form.contactBelow, (v) => onChange({ ...form, contactBelow: v }))}
        </Field>
      </div>
      <fieldset className="space-y-3 min-w-0">
        <legend className="text-sm font-semibold text-foreground mb-2">Points taken off per incident</legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {CLIENT_TRUST_KINDS.map((k) => (
            <Field key={k} label={KIND_LABELS[k]} error={err(k)}>
              {num(form.points[k], (v) => onChange({ ...form, points: { ...form.points, [k]: v } }))}
            </Field>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Changed points apply to new incidents only. A changed window applies at once.</p>
      </fieldset>
    </div>
  );
}

export function TrustSettingsCard({ readOnly = false }: { readOnly?: boolean }) {
  const toast = useToast();
  const [form, setForm] = useState<TrustSettingsForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ field: string; error: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/transport-admin/trust-settings", { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body?.error || "Could not load the trust score settings.");
        if (alive) setForm(toForm(body as TrustSettings));
      })
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const save = async () => {
    if (!form) return;
    const parsed = parseTrustForm(form);
    if (!parsed.ok) return setProblem({ field: parsed.field, error: parsed.error });
    setProblem(null);
    setSaving(true);
    try {
      const res = await fetch("/api/transport-admin/trust-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.settings),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Could not save the settings. Try again.");
      setForm(toForm(body as TrustSettings));
      toast("Student trust score settings saved.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader
        icon={<ShieldCheck className="w-5 h-5" />}
        title="Student trust score"
        subtitle="Staff-only score from boarding incidents. Nothing happens automatically; a low score only notifies staff."
      />
      {loadError ? (
        <Alert tone="danger">{loadError}</Alert>
      ) : !form ? (
        <Skeleton className="h-48" />
      ) : (
        <div className="space-y-4">
          {readOnly && <Alert tone="info">Only the transport admin can change these settings.</Alert>}
          <TrustSettingsFields form={form} readOnly={readOnly} errorField={problem?.field} error={problem?.error} onChange={setForm} />
          {!readOnly && (
            <div className="flex flex-wrap gap-2 justify-end">
              <Button variant="secondary" onClick={() => (setProblem(null), setForm(toForm(CLIENT_DEFAULT_TRUST_SETTINGS)))} disabled={saving}>
                Reset to defaults
              </Button>
              <Button onClick={save} loading={saving}>
                Save
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
