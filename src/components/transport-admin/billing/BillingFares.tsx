"use client";
import React, { useEffect, useState } from "react";
import { Calculator, Layers, Pencil } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, Segmented, Skeleton, Switch, useConfirm, useToast } from "@/components/ui";
import { store } from "@/lib/client-store";
import { campusHasZoneFare, parseTripFareField, tripFareFieldFromPaise, zoneFareText } from "@/lib/fares/zone-fare";
import type { FaresData, FareSettingsRow, FareZone } from "@/lib/fares/settings";
import { guideHref } from "@/lib/guides/guide-href";
/**
 * Fees and payments → "Fares and plans" (fares plan F2): per campus, which ways to pay are on (semester pass,
 * pay per trip), and the per-trip fare of each zone. One ride costs the fare of the student's zone, from any stop
 * in that zone, whichever bus. Switches save through PUT /api/transport-admin/fares (own campuses only, audited;
 * pay per trip needs an active zone with a fare); a zone fare saves through PATCH /api/zones/[id].
 */
interface Form {
  subscriptionEnabled: boolean;
  perTripEnabled: boolean;
}
const toForm = (r: FareSettingsRow): Form => ({ subscriptionEnabled: r.subscriptionEnabled, perTripEnabled: r.perTripEnabled });
export function BillingFares() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<FaresData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [campusId, setCampusId] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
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
  /** A zone fare was saved: update it in place (keeps unsaved switch changes). */
  const onZoneSaved = (zoneId: string, perTripFarePaise: number | null) => {
    setData((d) =>
      d ? { ...d, zones: { ...d.zones, [campusId]: (d.zones[campusId] || []).map((z) => (z.id === zoneId ? { ...z, perTripFarePaise } : z)) } } : d
    );
    void store.syncFromSupabase().catch(() => undefined); // Zones and fees tab reads the client store
  };
  const zones = (data && data.zones[campusId]) || [];
  const hasFare = campusHasZoneFare(zones.map((z) => ({ ...z, campusId })), campusId);
  const formError = !form
    ? null
    : !form.subscriptionEnabled && !form.perTripEnabled
    ? "Keep at least one way to pay on."
    : form.perTripEnabled && !hasFare
    ? "Set a per-trip fare for at least one active zone below before turning pay per trip on."
    : null;
  const save = async () => {
    if (!form || formError) return;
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
        body: JSON.stringify({ campusId, subscriptionEnabled: form.subscriptionEnabled, perTripEnabled: form.perTripEnabled }),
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
  const set = (k: keyof Form, v: boolean) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const missing = zones.filter((z) => z.isActive && z.perTripFarePaise == null).length;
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
          description="Students pay each ride from their wallet, at the per-trip fare of their stop's zone."
        />
        {formError && <Alert tone="warning">{formError}</Alert>}
        <div className="flex justify-end">
          <Button loading={saving} disabled={Boolean(formError)} onClick={save}>
            Save fares
          </Button>
        </div>
      </Card>
      <Card className="space-y-3">
        <CardHeader
          icon={<Layers className="w-5 h-5" />}
          title="Per-trip fare by zone"
          subtitle="Price of one ride, one direction."
          info={{ text: "Every stop in a zone costs the same, whichever bus the student takes.", href: guideHref("transport_admin") }}
        />
        {missing > 0 && (
          <Alert tone="warning">
            {missing} active {missing === 1 ? "zone has" : "zones have"} no per-trip fare. Students in {missing === 1 ? "that zone" : "those zones"} cannot pay per trip.
          </Alert>
        )}
        {zones.length === 0 ? (
          <EmptyState title="No zones on this campus">Create zones in the Zones and fees tab first.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {zones.map((z) => (
              <ZoneFareRow key={z.id} zone={z} onSaved={onZoneSaved} />
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
function ZoneFareRow({ zone, onSaved }: { zone: FareZone; onSaved: (zoneId: string, perTripFarePaise: number | null) => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = zone.name || zone.code || "Zone";
  const open = () => {
    setValue(tripFareFieldFromPaise(zone.perTripFarePaise));
    setError(null);
    setEditing(true);
  };
  const save = async () => {
    const parsed = parseTripFareField(value);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setSaving(true);
    try {
      const r = await fetch(`/api/zones/${encodeURIComponent(zone.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ perTripFareRupees: parsed.rupees }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save the fare.");
      onSaved(zone.id, d.zone?.perTripFarePaise ?? null);
      setEditing(false);
      toast(parsed.rupees == null ? `Per-trip fare for ${label} cleared.` : `Per-trip fare for ${label} saved.`, { tone: "success" });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="py-3 min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{label}</p>
          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
            {zone.code && <Badge tone="blue" className="font-mono">{zone.code}</Badge>}
            {!zone.isActive && <Badge>Inactive</Badge>}
          </div>
        </div>
        {!editing && (
          <div className="flex items-center gap-2 shrink-0">
            {zone.perTripFarePaise != null ? (
              <span className="text-base font-bold tabular-nums text-foreground">{zoneFareText(zone.perTripFarePaise)}</span>
            ) : (
              <Badge tone="amber">Not set</Badge>
            )}
            <Button size="sm" variant="secondary" onClick={open} aria-label={`Edit the per-trip fare for ${label}`}>
              <Pencil aria-hidden className="w-4 h-4" /> Edit
            </Button>
          </div>
        )}
      </div>
      {editing && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <Input
            type="number"
            min={0}
            max={10000}
            step="any"
            inputMode="decimal"
            placeholder="Not set"
            aria-label={`Per-trip fare for ${label} in rupees`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="tabular-nums sm:max-w-40"
            autoFocus
          />
          <div className="flex gap-2">
            <Button size="sm" loading={saving} onClick={save}>Save</Button>
            <Button size="sm" variant="secondary" onClick={() => setEditing(false)} disabled={saving}>Cancel</Button>
          </div>
        </div>
      )}
      {editing && <p className="text-xs text-muted-foreground">In rupees. Leave empty to clear: students in this zone then cannot pay per trip.</p>}
      {error && <Alert tone="danger">{error}</Alert>}
    </li>
  );
}
