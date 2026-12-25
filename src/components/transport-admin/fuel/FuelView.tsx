"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Camera, Check, Droplet, Fuel, Pencil, Plus, ReceiptText } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Checkbox, EmptyState, Field, Input, PageHeader, Segmented, Select, Sheet, Skeleton, Stat, Textarea, useToast } from "@/components/ui";
import { FUEL_TYPES, FUEL_TYPE_LABELS, rupees, type FuelType } from "@/lib/fuel/cost";
import { kmplText, NO_SENSOR_TEXT, PRICE_NOT_SET_TEXT } from "@/lib/fuel/labels";
import type { FuelBusSummary, FuelEventRow, FuelPriceRow, FuelSummary } from "@/lib/fuel/server";
import { AddFuelBillSheet } from "./AddFuelBillSheet";
import { FuelRefuelsSection } from "./FuelRefuelsSection";
import { FuelPumpsSection } from "./FuelPumpsSection";
import { FuelExpensesSection } from "./FuelExpensesSection";

/**
 * Fuel desk (/transport-admin/fuel; read-only copy at /super-admin/fuel). Loads on open and on demand, no polling.
 * Sections: Overview, Refuels (bills, docs/FUEL_BILLS.md), Buses, Events, Pumps, Expenses, Prices, Breakdown.
 * Data: /api/transport-admin/fuel/*; "Add fuel bill" posts to /api/fuel/bills (transport admin only).
 */
type Tab = "overview" | "refuels" | "buses" | "events" | "pumps" | "expenses" | "prices" | "breakdown";
const TABS: { value: Tab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "refuels", label: "Refuels" },
  { value: "buses", label: "Buses" },
  { value: "events", label: "Events" },
  { value: "pumps", label: "Pumps" },
  { value: "expenses", label: "Expenses" },
  { value: "prices", label: "Prices" },
  { value: "breakdown", label: "Breakdown" },
];
const API = "/api/transport-admin/fuel";
const istMonth = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7);
const istToday = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "Never";
const litres = (v: number | null | undefined) => (v != null ? `${v.toFixed(1)} L` : "Not known");
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.success) throw new Error(d.error || "Could not load fuel data.");
  return d as T;
}
async function sendJson<T>(url: string, method: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.success) throw new Error(d.error || "Could not save.");
  return d as T;
}

export function FuelView({ readOnly = false }: { readOnly?: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const initialTab = (TABS.find((t) => t.value === params.get("tab"))?.value ?? "overview") as Tab;
  const [tab, setTabState] = useState<Tab>(initialTab);
  const [month, setMonth] = useState(istMonth());
  const [campusId, setCampusId] = useState("");
  const [summary, setSummary] = useState<FuelSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [billsKey, setBillsKey] = useState(0);
  const setTab = (t: Tab, extra?: { event?: string }) => {
    setTabState(t);
    const q = new URLSearchParams(params.toString());
    q.set("tab", t);
    if (t !== "events") q.delete("event");
    if (t !== "refuels") q.delete("bill");
    if (extra?.event) q.set("event", extra.event);
    router.replace(`?${q.toString()}`, { scroll: false });
  };
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ month, ...(campusId ? { campusId } : {}) });
      setSummary(await getJson<FuelSummary & { success: true }>(`${API}/summary?${q}`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [month, campusId]);
  useEffect(() => {
    void load();
  }, [load]);
  const canEdit = !readOnly && Boolean(summary?.canEdit);

  return (
    <div className="space-y-4 max-w-5xl mx-auto min-w-0">
      <PageHeader
        title="Fuel"
        description={readOnly ? "Fuel use and cost of every campus (read only)." : "Fuel level, refuels, drops, km/L and cost of your buses, from the bus recorders."}
        actions={
          <div className="flex flex-wrap items-end gap-2">
            {canEdit && summary && summary.buses.length > 0 && (
              <Button onClick={() => setAdding(true)}>
                <Plus aria-hidden className="w-4 h-4" /> Add fuel bill
              </Button>
            )}
            <Field label="Month" className="w-40">
              <Input type="month" value={month} max={istMonth()} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </Field>
            {summary && summary.campuses.length > 1 && (
              <Field label="Campus" className="w-48">
                <Select value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                  <option value="">All campuses</option>
                  {summary.campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        }
      />
      <div className="overflow-x-auto -mx-1 px-1">
        <Segmented label="Fuel sections" value={tab} onChange={setTab} options={TABS} />
      </div>
      {error && (
        <Alert tone="danger" title="Could not load fuel data" action={<Button size="sm" variant="secondary" onClick={() => void load()}>Try again</Button>}>
          {error}
        </Alert>
      )}
      {loading && !summary ? (
        <div className="space-y-3">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : summary ? (
        <>
          {tab === "overview" && <OverviewSection s={summary} onOpenEvents={() => setTab("events")} />}
          {tab === "refuels" && (
            <FuelRefuelsSection
              month={month}
              campusId={campusId}
              buses={summary.buses}
              canEdit={canEdit}
              focusId={params.get("bill")}
              reloadKey={billsKey}
              onOpenEvent={(id) => setTab("events", { event: id })}
            />
          )}
          {tab === "buses" && <BusesSection s={summary} canEdit={canEdit} onSaved={load} />}
          {tab === "events" && <EventsSection buses={summary.buses} canEdit={canEdit} focusId={params.get("event")} onChanged={load} />}
          {tab === "pumps" && <FuelPumpsSection campusId={campusId} readOnly={!canEdit} />}
          {tab === "expenses" && <FuelExpensesSection month={month} campusId={campusId} readOnly={!canEdit} reloadKey={billsKey} />}
          {tab === "prices" && <PricesSection canEdit={canEdit} onSaved={load} />}
          {tab === "breakdown" && <BreakdownSection s={summary} />}
        </>
      ) : null}
      {adding && summary && (
        <AddFuelBillSheet
          buses={summary.buses.map((b) => ({ id: b.id, busNumber: b.busNumber }))}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setBillsKey((k) => k + 1);
            void load();
          }}
        />
      )}
    </div>
  );
}

function OverviewSection({ s, onOpenEvents }: { s: FuelSummary; onOpenEvents: () => void }) {
  const o = s.overview;
  const noData = o.km == null && o.litres == null;
  return (
    <div className="space-y-4">
      {o.unreviewedEvents > 0 && (
        <Alert tone="warning" title={`${o.unreviewedEvents} fuel event${o.unreviewedEvents === 1 ? "" : "s"} to review`} action={<Button size="sm" variant="secondary" onClick={onOpenEvents}>Open events</Button>}>
          Refuels and drops not yet checked. Enter the bill for refuels and mark each one reviewed.
        </Alert>
      )}
      {s.buses.length === 0 ? (
        <EmptyState icon={<Fuel className="w-6 h-6" />} title="No buses on your campus">Add buses in Bus Fleet first.</EmptyState>
      ) : noData ? (
        <EmptyState icon={<Fuel className="w-6 h-6" />} title="No fuel data for this month yet">
          Totals appear the morning after a bus with a recorder runs. Buses without a fuel sensor show only their km.
        </EmptyState>
      ) : null}
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Fuel cost this month" value={rupees(o.costPaise) ?? (o.litres != null ? PRICE_NOT_SET_TEXT : "No data yet")} hint={o.daysWithoutPrice ? `${o.daysWithoutPrice} bus-day(s) without a price` : undefined} />
        <Stat label="Month forecast" value={rupees(o.forecastPaise) ?? (o.forecastNote || "No forecast")} hint={o.forecastPaise != null ? o.forecastNote ?? "Last 30 days' km at the median km/L and today's price" : undefined} />
        <Stat label="Average km/L" value={o.avgKmpl != null ? kmplText(o.avgKmpl) : "No km/L yet"} hint={o.kmEstimated ? "Some km estimated from the routes" : undefined} />
        <Stat label="Low km/L days" value={String(o.anomalyCount)} hint="More than 15% below the bus's usual km/L" />
      </div>
      <Card>
        <CardHeader title="This month" icon={<Droplet className="w-5 h-5" />} />
        <dl className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <Row label="Distance">{o.km != null ? `${Math.round(o.km).toLocaleString("en-IN")} km${o.kmEstimated ? " (some estimated)" : ""}` : "Not known"}</Row>
          <Row label="Fuel used">{litres(o.litres)}</Row>
          <Row label="Refuels paid">{rupees(o.refuelSpendPaise) ?? (o.refuelsWithoutPrice ? PRICE_NOT_SET_TEXT : "No refuels")}{o.refuelSpendPaise != null && o.refuelsWithoutPrice ? ` (+${o.refuelsWithoutPrice} without a price)` : ""}</Row>
          {o.costPerRidePaise != null && <Row label="Fuel cost per student ride">{`${rupees(o.costPerRidePaise, { decimals: true })} (${(o.rides ?? 0).toLocaleString("en-IN")} rides)`}</Row>}
        </dl>
      </Card>
    </div>
  );
}
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium text-foreground break-words">{children}</dd>
    </div>
  );
}

function Trend({ points }: { points: FuelBusSummary["trend"] }) {
  const vals = points.map((p) => p.kmpl).filter((v): v is number => v != null);
  if (vals.length < 2) return <span className="text-xs text-muted-foreground">No km/L trend yet</span>;
  const max = Math.max(...vals);
  return (
    <div className="flex items-end gap-px h-8 max-w-full overflow-hidden" role="img" aria-label={`km/L over the last 30 days, from ${vals[0].toFixed(1)} to ${vals[vals.length - 1].toFixed(1)}`}>
      {points.map((p) => (
        <span key={p.day} title={`${p.day}: ${p.kmpl != null ? p.kmpl.toFixed(2) : "no data"} km/L`} className={`w-1.5 shrink-0 rounded-sm ${p.anomaly ? "bg-danger" : "bg-primary/70"}`} style={{ height: p.kmpl != null ? `${Math.max(8, (p.kmpl / max) * 100)}%` : "2px" }} />
      ))}
    </div>
  );
}

function BusesSection({ s, canEdit, onSaved }: { s: FuelSummary; canEdit: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState<FuelBusSummary | null>(null);
  if (s.buses.length === 0) return <EmptyState icon={<Fuel className="w-6 h-6" />} title="No buses on your campus" />;
  return (
    <>
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {s.buses.map((b) => (
          <li key={b.id}>
            <Card className="space-y-3 h-full">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">Bus {b.busNumber}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {b.registrationNo} · {b.fuelType ? FUEL_TYPE_LABELS[b.fuelType as FuelType] ?? b.fuelType : "Fuel type not set"}
                  </p>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  {b.anomalyDays > 0 && <Badge tone="red">{`${b.anomalyDays} low km/L day${b.anomalyDays === 1 ? "" : "s"}`}</Badge>}
                  {b.sensor ? <Badge tone="green">Fuel sensor</Badge> : <Badge>{NO_SENSOR_TEXT}</Badge>}
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <Row label="Last level">{b.level ? `${b.level.fuelL.toFixed(1)} L · ${when(b.level.at)}` : NO_SENSOR_TEXT}</Row>
                <Row label="Odometer">{b.odometerKm != null ? `${Math.round(b.odometerKm).toLocaleString("en-IN")} km` : "Not known"}</Row>
                <Row label="km/L this month">{kmplText(b.kmpl)}</Row>
                <Row label="Cost this month">{rupees(b.costPaise) ?? (b.litres != null ? PRICE_NOT_SET_TEXT : "No data yet")}</Row>
                <Row label="Distance">{b.km != null ? `${Math.round(b.km).toLocaleString("en-IN")} km${b.kmEstimated ? " (estimated)" : ""}` : "Not known"}</Row>
                <Row label="Expected km/L">{b.expectedKmpl != null ? kmplText(b.expectedKmpl) : "Not set"}</Row>
              </dl>
              {b.lastAnomaly && <p className="text-xs text-danger">{b.lastAnomaly}</p>}
              <div className="flex items-end justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-xs text-muted-foreground mb-1">km/L, last 30 days</p>
                  <Trend points={b.trend} />
                </div>
                {canEdit && (
                  <Button size="sm" variant="secondary" onClick={() => setEditing(b)}>
                    <Pencil aria-hidden className="w-4 h-4" /> Edit
                  </Button>
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {editing && <BusFuelSheet bus={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onSaved(); }} />}
    </>
  );
}

function BusFuelSheet({ bus, onClose, onSaved }: { bus: FuelBusSummary; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [fuelType, setFuelType] = useState(bus.fuelType ?? "");
  const [tank, setTank] = useState(bus.tankCapacityL != null ? String(bus.tankCapacityL) : "");
  const [expected, setExpected] = useState(bus.expectedKmpl != null ? String(bus.expectedKmpl) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
  const save = async () => {
    const t = numOrNull(tank);
    const e = numOrNull(expected);
    if ((t != null && !(t > 0)) || (e != null && !(e > 0))) return setError("Tank size and expected km/L must be more than 0, or left empty.");
    setBusy(true);
    setError(null);
    try {
      await sendJson(`${API}/buses/${bus.id}`, "PATCH", { fuelType: fuelType || null, tankCapacityL: t, expectedKmpl: e });
      toast(`Bus ${bus.busNumber} fuel settings saved.`);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={`Bus ${bus.busNumber} fuel settings`} footer={<Button block loading={busy} onClick={save}>Save</Button>}>
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Fuel type">
          <Select value={fuelType} onChange={(e) => setFuelType(e.target.value)}>
            <option value="">Not set</option>
            {FUEL_TYPES.map((f) => (
              <option key={f} value={f}>
                {FUEL_TYPE_LABELS[f]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tank size (litres)" hint="Optional">
          <Input inputMode="decimal" value={tank} onChange={(e) => setTank(e.target.value)} />
        </Field>
        <Field label="Expected km/L" hint="Used to flag low km/L until the bus has 7 days of data">
          <Input inputMode="decimal" value={expected} onChange={(e) => setExpected(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

type KindFilter = "ALL" | "REFUEL" | "DROP";
function EventsSection({ buses, canEdit, focusId, onChanged }: { buses: FuelBusSummary[]; canEdit: boolean; focusId: string | null; onChanged: () => void }) {
  const [kind, setKind] = useState<KindFilter>("ALL");
  const [unreviewed, setUnreviewed] = useState(false);
  const [busId, setBusId] = useState("");
  const [events, setEvents] = useState<FuelEventRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<FuelEventRow | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const q = new URLSearchParams({ ...(kind !== "ALL" ? { kind } : {}), ...(unreviewed ? { unreviewed: "1" } : {}), ...(busId ? { busId } : {}) });
      const d = await getJson<{ events: FuelEventRow[] }>(`${API}/events?${q}`);
      setEvents(d.events);
      if (focusId) {
        const hit = d.events.find((e) => e.id === focusId);
        if (hit) setOpen((cur) => cur ?? hit);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [kind, unreviewed, busId, focusId]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <Segmented label="Event kind" value={kind} onChange={setKind} options={[{ value: "ALL", label: "All" }, { value: "REFUEL", label: "Refuels" }, { value: "DROP", label: "Drops" }]} />
        <Field label="Bus" className="w-40">
          <Select value={busId} onChange={(e) => setBusId(e.target.value)}>
            <option value="">All buses</option>
            {buses.map((b) => (
              <option key={b.id} value={b.id}>
                Bus {b.busNumber}
              </option>
            ))}
          </Select>
        </Field>
        <Checkbox label="Not reviewed only" checked={unreviewed} onChange={(e) => setUnreviewed(e.target.checked)} />
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {events == null && !error ? (
        <Skeleton className="h-32 w-full" />
      ) : events && events.length === 0 ? (
        <EmptyState icon={<Fuel className="w-6 h-6" />} title="No refuels or drops">Refuels and drops appear here once a bus with a fuel sensor reports them.</EmptyState>
      ) : (
        <ul className="space-y-2">
          {(events ?? []).map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setOpen(e)} className={`w-full text-left rounded-2xl border bg-card p-3 hover:bg-subtle min-h-[44px] ${e.id === focusId ? "border-primary" : "border-border"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  {e.kind === "DROP" ? <Badge tone="red">Drop</Badge> : <Badge tone="blue">Refuel</Badge>}
                  <span className="font-semibold text-foreground">Bus {e.busNumber ?? e.busId}</span>
                  <span className="text-sm text-muted-foreground">{when(e.at)}</span>
                  <span className="ml-auto">{e.reviewedAt ? <Badge tone="green">Reviewed</Badge> : <Badge tone="amber">To review</Badge>}</span>
                </div>
                <p className="text-sm text-foreground mt-1">
                  {e.litres != null ? `${e.litres.toFixed(1)} L` : "Amount not known"}
                  {e.fuelBefore != null && e.fuelAfter != null ? ` · ${e.fuelBefore.toFixed(1)} → ${e.fuelAfter.toFixed(1)} L` : ""}
                  {e.kind === "REFUEL" ? ` · ${rupees(e.costPaise) ?? PRICE_NOT_SET_TEXT}${e.costSource === "PRICE" ? " (from price)" : ""}` : ""}
                  {e.hasReceipt ? " · receipt" : ""}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <EventSheet
          event={open}
          canEdit={canEdit}
          onClose={() => setOpen(null)}
          onSaved={(next) => {
            setOpen(next);
            void load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/** Photo file → JPEG data URL, longest side ≤ 1600 px (receipts stay readable, upload stays small). */
async function toJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not read the photo."));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function EventSheet({ event, canEdit, onClose, onSaved }: { event: FuelEventRow; canEdit: boolean; onClose: () => void; onSaved: (e: FuelEventRow) => void }) {
  const toast = useToast();
  const [bill, setBill] = useState(event.billPaise != null ? String(event.billPaise / 100) : "");
  const [note, setNote] = useState(event.note ?? "");
  const [busy, setBusy] = useState<"save" | "review" | "receipt" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receiptKey, setReceiptKey] = useState(0);
  const save = async (reviewed?: boolean) => {
    const amount = bill.trim() === "" ? null : Number(bill);
    if (amount != null && !(amount > 0)) return setError("Enter the bill amount in rupees, or leave it empty.");
    setBusy(reviewed === undefined ? "save" : "review");
    setError(null);
    try {
      const d = await sendJson<{ event: FuelEventRow }>(`${API}/events/${event.id}`, "PATCH", { ...(event.kind === "REFUEL" ? { billRupees: amount } : {}), note: note.trim() || null, ...(reviewed !== undefined ? { reviewed } : {}) });
      toast(reviewed ? "Marked reviewed." : "Saved.");
      onSaved(d.event);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy("receipt");
    setError(null);
    try {
      await sendJson(`${API}/events/${event.id}/receipt`, "POST", { image: await toJpeg(file) });
      toast("Receipt saved.");
      setReceiptKey((k) => k + 1);
      onSaved({ ...event, hasReceipt: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Sheet
      open
      onClose={onClose}
      title={`${event.kind === "DROP" ? "Fuel drop" : "Refuel"} · Bus ${event.busNumber ?? event.busId}`}
      footer={
        canEdit ? (
          <div className="flex flex-col min-[400px]:flex-row gap-2">
            <Button variant="secondary" block loading={busy === "save"} onClick={() => save()}>
              Save
            </Button>
            <Button block loading={busy === "review"} onClick={() => save(!event.reviewedAt)}>
              <Check aria-hidden className="w-4 h-4" /> {event.reviewedAt ? "Mark not reviewed" : "Mark reviewed"}
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {event.kind === "DROP" && !event.reviewedAt && (
          <Alert tone="warning" title="Check this bus">
            <AlertTriangle aria-hidden className="inline w-4 h-4 mr-1" />
            Fuel left the tank while the bus was stopped. Ask the driver and check the tank.
          </Alert>
        )}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <Row label="When">{when(event.at)}</Row>
          <Row label="Amount">{event.litres != null ? `${event.litres.toFixed(1)} L` : "Not known"}</Row>
          <Row label="Level">{event.fuelBefore != null && event.fuelAfter != null ? `${event.fuelBefore.toFixed(1)} → ${event.fuelAfter.toFixed(1)} L` : "Not known"}</Row>
          <Row label="Seen from">{event.source === "ALARM" ? "Recorder fuel alarm" : event.source === "BILL" ? "Fuel bill" : "Fuel level"}</Row>
          {event.kind === "REFUEL" && <Row label="Cost">{rupees(event.costPaise) ?? PRICE_NOT_SET_TEXT}{event.costSource === "PRICE" ? " (litres × price)" : ""}</Row>}
          {event.latitude != null && event.longitude != null && (
            <Row label="Place">
              <a className="text-primary underline" href={`https://www.google.com/maps?q=${event.latitude},${event.longitude}`} target="_blank" rel="noreferrer">
                Open map
              </a>
            </Row>
          )}
          {event.reviewedAt && <Row label="Reviewed">{`${when(event.reviewedAt)}${event.reviewedByName ? ` by ${event.reviewedByName}` : ""}`}</Row>}
        </dl>
        {event.kind === "REFUEL" && (
          <Field label="Bill amount (₹)" hint="Overrides litres × price">
            <Input inputMode="decimal" value={bill} disabled={!canEdit} onChange={(e) => setBill(e.target.value)} />
          </Field>
        )}
        <Field label="Note">
          <Textarea value={note} disabled={!canEdit} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground inline-flex items-center gap-1.5">
            <ReceiptText aria-hidden className="w-4 h-4" /> Receipt
          </p>
          {event.hasReceipt ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={receiptKey} src={`${API}/events/${event.id}/receipt?v=${receiptKey}`} alt="Fuel bill receipt" className="max-h-72 w-auto max-w-full rounded-xl border border-border" />
          ) : (
            <p className="text-sm text-muted-foreground">No receipt yet.</p>
          )}
          {canEdit && (
            <label className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-medium cursor-pointer hover:bg-subtle">
              <Camera aria-hidden className="w-4 h-4" /> {busy === "receipt" ? "Uploading…" : event.hasReceipt ? "Replace photo" : "Add photo"}
              <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy === "receipt"} onChange={(e) => void upload(e.target.files?.[0])} />
            </label>
          )}
        </div>
      </div>
    </Sheet>
  );
}

function PricesSection({ canEdit, onSaved }: { canEdit: boolean; onSaved: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<{ campuses: { id: string; name: string }[]; prices: FuelPriceRow[]; today: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [campusId, setCampusId] = useState("");
  const [fuelType, setFuelType] = useState<FuelType>("DIESEL");
  const [price, setPrice] = useState("");
  const [from, setFrom] = useState(istToday());
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const d = await getJson<{ campuses: { id: string; name: string }[]; prices: FuelPriceRow[]; today: string }>(`${API}/prices`);
      setData(d);
      setCampusId((c) => c || d.campuses[0]?.id || "");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const names = useMemo(() => new Map((data?.campuses ?? []).map((c) => [c.id, c.name])), [data]);
  const current = useMemo(() => {
    const out = new Map<string, FuelPriceRow>();
    for (const p of data?.prices ?? []) {
      if (p.effectiveFrom > (data?.today ?? "")) continue;
      const k = `${p.campusId}|${p.fuelType}`;
      if (!out.has(k) || out.get(k)!.effectiveFrom < p.effectiveFrom) out.set(k, p);
    }
    return out;
  }, [data]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(price);
    if (!campusId || !(n > 0)) return setError("Choose a campus and enter the price per litre in rupees.");
    setBusy(true);
    setError(null);
    try {
      await sendJson(`${API}/prices`, "POST", { campusId, fuelType, pricePerLitreRupees: Math.round(n * 100) / 100, effectiveFrom: from });
      toast("Price saved.");
      setPrice("");
      await load();
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!data && !error) return <Skeleton className="h-40 w-full" />;
  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}
      {canEdit && data && (
        <Card>
          <CardHeader title="Set a price" subtitle="Applies from the date you choose. A refuel with a bill amount uses the bill instead." />
          <form onSubmit={submit} className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
            {data.campuses.length > 1 && (
              <Field label="Campus">
                <Select value={campusId} onChange={(e) => setCampusId(e.target.value)}>
                  {data.campuses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Fuel type">
              <Select value={fuelType} onChange={(e) => setFuelType(e.target.value as FuelType)}>
                {FUEL_TYPES.map((f) => (
                  <option key={f} value={f}>
                    {FUEL_TYPE_LABELS[f]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={fuelType === "EV" ? "Price per kWh (₹)" : "Price per litre (₹)"} required>
              <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 92.50" />
            </Field>
            <Field label="From" required>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <div className="min-[400px]:col-span-2">
              <Button type="submit" loading={busy}>
                Save price
              </Button>
            </div>
          </form>
        </Card>
      )}
      <Card>
        <CardHeader title="Prices in force" />
        {current.size === 0 ? (
          <p className="text-sm text-muted-foreground">{PRICE_NOT_SET_TEXT}. Fuel cost shows once a price is set.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {Array.from(current.values()).map((p) => (
              <li key={p.id} className="flex flex-wrap justify-between gap-2">
                <span>
                  {names.get(p.campusId) ?? p.campusId} · {FUEL_TYPE_LABELS[p.fuelType as FuelType] ?? p.fuelType}
                </span>
                <span className="font-medium">{`${rupees(p.pricePaisePerL, { decimals: true })}/L since ${p.effectiveFrom}`}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card>
        <CardHeader title="History" />
        {(data?.prices ?? []).length === 0 ? (
          <p className="text-sm text-muted-foreground">No prices yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {(data?.prices ?? []).map((p) => (
              <li key={p.id} className="py-2 flex flex-wrap justify-between gap-2">
                <span className="min-w-0">
                  {p.effectiveFrom} · {names.get(p.campusId) ?? p.campusId} · {FUEL_TYPE_LABELS[p.fuelType as FuelType] ?? p.fuelType}
                </span>
                <span className="text-muted-foreground">
                  {rupees(p.pricePaisePerL, { decimals: true })}/L{p.setByName ? ` · ${p.setByName}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function SplitList({ rows }: { rows: { key: string; name: string; costPaise: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.costPaise));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.key} className="text-sm">
          <div className="flex justify-between gap-2">
            <span className="min-w-0 truncate">{r.name}</span>
            <span className="font-medium">{rupees(r.costPaise)}</span>
          </div>
          <div className="h-2 rounded-full bg-subtle overflow-hidden" aria-hidden>
            <div className="h-full bg-primary/70" style={{ width: `${(r.costPaise / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function BreakdownSection({ s }: { s: FuelSummary }) {
  if (s.byRoute.length === 0)
    return (
      <EmptyState icon={<Fuel className="w-6 h-6" />} title="No cost to split yet">
        The split needs fuel cost (a price or a bill) and runs with a route length this month.
      </EmptyState>
    );
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
      <Card>
        <CardHeader title="Per route" subtitle="Each bus-day's cost shared over that day's runs by their km" />
        <SplitList rows={s.byRoute.map((r) => ({ key: r.routeId ?? "none", name: r.name, costPaise: r.costPaise }))} />
      </Card>
      <Card>
        <CardHeader title="Per zone" subtitle="Each route's cost shared over its stops in each fee zone" />
        {s.byZone.length === 0 ? <p className="text-sm text-muted-foreground">No route cost to share yet.</p> : <SplitList rows={s.byZone.map((z) => ({ key: z.zoneId ?? "none", name: z.name, costPaise: z.costPaise }))} />}
      </Card>
    </div>
  );
}
