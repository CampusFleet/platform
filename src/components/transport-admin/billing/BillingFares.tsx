"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Calculator, RefreshCw, Route as RouteIcon } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Field, Input, Segmented, Skeleton, Switch, useConfirm, useToast } from "@/components/ui";
import { computeFare, formatRupees } from "@/lib/fares/fare";
import type { FaresData, FareSettingsRow } from "@/lib/fares/settings";

/**
 * Fees and payments → "Fares and plans" (fares plan F2): per campus, which ways to pay are on (semester pass,
 * per trip) and the per-trip fare (base + per km, minimum, rounded up). Preview of the fare from every stop.
 * Saves through PUT /api/transport-admin/fares (own campuses only, audited).
 */
interface Form {
  subscriptionEnabled: boolean;
  perTripEnabled: boolean;
  baseRupees: string;
  perKmRupees: string;
  minRupees: string;
  roundToRupees: string;
}
const toForm = (r: FareSettingsRow): Form => ({
  subscriptionEnabled: r.subscriptionEnabled,
  perTripEnabled: r.perTripEnabled,
  baseRupees: String(r.basePaise / 100),
  perKmRupees: String(r.perKmPaise / 100),
  minRupees: String(r.minPaise / 100),
  roundToRupees: String(r.roundToPaise / 100),
});
const num = (v: string) => (v.trim() === "" ? NaN : Number(v));

export function BillingFares() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<FaresData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [campusId, setCampusId] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [recalcing, setRecalcing] = useState(false);

  const load = async () => {
    try {
      const r = await fetch("/api/transport-admin/fares", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the fares.");
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);
  useEffect(() => {
    if (!data) return;
    const id = campusId && data.settings[campusId] ? campusId : data.campuses[0]?.id || "";
    setCampusId(id);
    if (id) setForm(toForm(data.settings[id]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const pick = (id: string) => {
    setCampusId(id);
    if (data?.settings[id]) setForm(toForm(data.settings[id]));
  };

  const rates = useMemo(() => {
    if (!form) return null;
    const [b, k, m, r] = [num(form.baseRupees), num(form.perKmRupees), num(form.minRupees), num(form.roundToRupees)];
    if ([b, k, m, r].some((x) => Number.isNaN(x) || x < 0) || r < 1) return null;
    return { basePaise: Math.round(b * 100), perKmPaise: Math.round(k * 100), minPaise: Math.round(m * 100), roundToPaise: Math.round(r * 100) };
  }, [form]);

  const formError = !form
    ? null
    : !form.subscriptionEnabled && !form.perTripEnabled
    ? "Keep at least one way to pay on."
    : !rates
    ? "Enter amounts of ₹0 or more; round to at least ₹1."
    : form.perTripEnabled && rates.basePaise + rates.perKmPaise + rates.minPaise === 0
    ? "Set a fare before turning per trip on."
    : null;

  const save = async () => {
    if (!form || !rates || formError) return;
    const before = data?.settings[campusId];
    if (before && before.subscriptionEnabled && !form.subscriptionEnabled) {
      const ok = await confirm({
        title: "Turn off the semester pass?",
        message: "New students can no longer buy a semester pass on this campus. Passes already bought stay valid until they end.",
        confirmLabel: "Turn it off",
        destructive: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const r = await fetch("/api/transport-admin/fares", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          campusId,
          subscriptionEnabled: form.subscriptionEnabled,
          perTripEnabled: form.perTripEnabled,
          baseRupees: rates.basePaise / 100,
          perKmRupees: rates.perKmPaise / 100,
          minRupees: rates.minPaise / 100,
          roundToRupees: rates.roundToPaise / 100,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save the fares.");
      setData(d);
      toast("Fares saved.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const recalc = async () => {
    setRecalcing(true);
    try {
      const r = await fetch("/api/transport-admin/fares", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "RECALC", campusId }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not work out the distances.");
      setData(d);
      toast(d.failed?.length ? `${d.done} routes done. ${d.failed.length} could not be worked out.` : `Distances worked out for ${d.done} routes.`, {
        tone: d.failed?.length ? "error" : "success",
      });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setRecalcing(false);
    }
  };

  if (error) return <Alert tone="danger">{error}</Alert>;
  if (!data || !form) {
    if (data && data.campuses.length === 0) {
      return (
        <Card>
          <EmptyState title="You have no campus yet">Ask your administrator to assign your campus on Accounts and roles.</EmptyState>
        </Card>
      );
    }
    return <Skeleton className="h-64 w-full" />;
  }
  if (!data.ready) {
    return (
      <Alert tone="warning" title="Database update needed">
        Fares need <code className="font-mono">20261220_fares_wallet.sql</code>. Ask a super admin to run it in the Supabase SQL Editor.
      </Alert>
    );
  }

  const routes = data.routes[campusId] || [];
  const missing = routes.reduce((n, r) => n + r.stops.filter((s) => s.meters == null).length, 0);
  const set = (k: keyof Form, v: string | boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const example = rates ? computeFare(10_000, rates) : null;

  return (
    <div className="space-y-4">
      {data.campuses.length > 1 && (
        <Segmented label="Campus" value={campusId} onChange={pick} options={data.campuses.map((c) => ({ value: c.id, label: c.name }))} />
      )}

      <Card className="space-y-4">
        <CardHeader icon={<Calculator className="w-5 h-5" />} title="How students pay" subtitle={data.settings[campusId]?.saved ? undefined : "Not saved yet: this campus uses the semester pass only."} />
        <Switch
          checked={form.subscriptionEnabled}
          onChange={(v) => set("subscriptionEnabled", v)}
          label="Semester pass"
          description="One fee per semester from the zone of the student's stop (Zones and fees)."
        />
        <Switch
          checked={form.perTripEnabled}
          onChange={(v) => set("perTripEnabled", v)}
          label="Pay per trip"
          description="Students pay each ride from their wallet. The fare depends on the road distance from their stop to campus."
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Base fare (₹)" hint="Added to every ride.">
            <Input inputMode="decimal" value={form.baseRupees} onChange={(e) => set("baseRupees", e.target.value)} />
          </Field>
          <Field label="Per km (₹)" hint="Times the road distance from the stop to campus.">
            <Input inputMode="decimal" value={form.perKmRupees} onChange={(e) => set("perKmRupees", e.target.value)} />
          </Field>
          <Field label="Minimum fare (₹)" hint="No ride costs less than this.">
            <Input inputMode="decimal" value={form.minRupees} onChange={(e) => set("minRupees", e.target.value)} />
          </Field>
          <Field label="Round up to (₹)" hint="For example 5: ₹43 becomes ₹45.">
            <Input inputMode="decimal" value={form.roundToRupees} onChange={(e) => set("roundToRupees", e.target.value)} />
          </Field>
        </div>
        {example != null && <p className="text-sm text-muted-foreground">Example: a 10 km ride costs {formatRupees(example)}.</p>}
        {formError && <Alert tone="warning">{formError}</Alert>}
        <div className="flex justify-end">
          <Button loading={saving} disabled={Boolean(formError)} onClick={save}>
            Save fares
          </Button>
        </div>
      </Card>

      <Card className="space-y-3">
        <CardHeader
          icon={<RouteIcon className="w-5 h-5" />}
          title="Fare from each stop"
          subtitle="Road distance along the route to campus. Worked out when a route is saved."
          action={
            <Button size="sm" variant="secondary" loading={recalcing} onClick={recalc} disabled={!routes.length}>
              <RefreshCw aria-hidden className="w-4 h-4" /> Work out distances
            </Button>
          }
        />
        {missing > 0 && (
          <Alert tone="warning">
            {missing} {missing === 1 ? "stop has" : "stops have"} no distance yet. Students at those stops cannot book per-trip rides. Tap “Work out distances”.
          </Alert>
        )}
        {routes.length === 0 ? (
          <EmptyState title="No routes on this campus">Add routes in Routes & Stops.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {routes.map((r) => (
              <li key={r.id} className="rounded-xl border border-border p-3 min-w-0">
                <p className="font-semibold text-foreground truncate">{r.name}</p>
                <ul className="mt-2 divide-y divide-border">
                  {r.stops.map((s) => (
                    <li key={s.stopId} className="flex items-center justify-between gap-3 py-2 text-sm min-w-0">
                      <span className="truncate text-foreground">{s.name}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {s.meters == null ? (
                          "Distance not set"
                        ) : (
                          <>
                            {(s.meters / 1000).toFixed(1)} km · <span className="font-semibold text-foreground">{rates ? formatRupees(computeFare(s.meters, rates)!) : "—"}</span>
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
