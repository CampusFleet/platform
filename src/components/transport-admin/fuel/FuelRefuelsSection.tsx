"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Droplet, MapPin, ReceiptText } from "lucide-react";
import { Alert, Badge, Checkbox, EmptyState, Field, Select, Sheet, Skeleton, Switch, Textarea, buttonClasses, Button, useToast } from "@/components/ui";
import { rupees } from "@/lib/fuel/cost";
import { distanceText, type FuelBillItem } from "@/lib/fuel/bills";
import { ROLE_LABELS, type AppRole } from "@/lib/security/roles";
import type { FuelEventRow } from "@/lib/fuel/server";
import { FlagChips } from "./FuelFlagChips";
import { FuelPointsMap, type FuelMapPoint } from "./FuelPointsMap";

/**
 * Refuels tab (docs/FUEL_BILLS.md): bills of the month with place, map, litres, ₹, ₹/L, mileage, who, flags, photo,
 * Reviewed; sensor drops listed with them. `readOnly` is the transport manager's copy (/transport-manager/fuel): data
 * from /api/transport-manager/fuel, no Reviewed switch, no note editing, no CSV, drops not opened.
 */
const ADMIN_API = "/api/transport-admin/fuel";
const MANAGER_API = "/api/transport-manager/fuel";
const when = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const km = (v: number | null) => (v != null ? `${Math.round(v).toLocaleString("en-IN")} km` : "Not known");
const roleName = (r: string) => ROLE_LABELS[r as AppRole] ?? r;
const place = (b: FuelBillItem) => b.pumpName ?? b.placeName ?? `${b.latitude.toFixed(5)}, ${b.longitude.toFixed(5)}`;
const monthRange = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};

type Entry = { kind: "bill"; at: string; bill: FuelBillItem } | { kind: "drop"; at: string; event: FuelEventRow };

export function FuelRefuelsSection({
  month,
  campusId,
  buses,
  canEdit,
  focusId,
  reloadKey,
  onOpenEvent,
  readOnly = false,
}: {
  month: string;
  campusId: string;
  buses: { id: number; busNumber: number }[];
  canEdit: boolean;
  focusId: string | null;
  reloadKey: number;
  onOpenEvent?: (id: string) => void;
  readOnly?: boolean;
}) {
  const API = readOnly ? MANAGER_API : ADMIN_API;
  const editable = canEdit && !readOnly;
  const [busId, setBusId] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [bills, setBills] = useState<FuelBillItem[] | null>(null);
  const [drops, setDrops] = useState<FuelEventRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<FuelBillItem | null>(null);
  const { from, to } = monthRange(month);
  const load = useCallback(async () => {
    setError(null);
    try {
      const q = new URLSearchParams({ from, to, ...(busId ? { busId } : {}), ...(flagged ? { flagged: "1" } : {}), ...(campusId ? { campusId } : {}) });
      const dq = new URLSearchParams({ from, to, ...(readOnly ? {} : { kind: "DROP" }), ...(busId ? { busId } : {}) });
      const [b, d] = await Promise.all([fetch(`${API}/bills?${q}`, { cache: "no-store" }), fetch(`${API}/${readOnly ? "drops" : "events"}?${dq}`, { cache: "no-store" })]);
      const bj = await b.json().catch(() => ({}));
      if (!b.ok || !bj.success) throw new Error(bj.error || "Could not load the refuels.");
      const dj = await d.json().catch(() => ({}));
      setBills(bj.items);
      setDrops(d.ok && dj.success ? dj.events : []);
      if (focusId) {
        const hit = (bj.items as FuelBillItem[]).find((x) => x.id === focusId);
        if (hit) setOpen((cur) => cur ?? hit);
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [API, readOnly, from, to, busId, flagged, campusId, focusId]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);
  const entries: Entry[] = useMemo(
    () =>
      [...(bills ?? []).map((bill) => ({ kind: "bill" as const, at: bill.at, bill })), ...(flagged ? [] : drops.map((event) => ({ kind: "drop" as const, at: event.at, event })))].sort((a, b) =>
        b.at.localeCompare(a.at)
      ),
    [bills, drops, flagged]
  );
  const points: FuelMapPoint[] = useMemo(() => (bills ?? []).map((b) => ({ id: b.id, kind: "bill", latitude: b.latitude, longitude: b.longitude, label: `Bus ${b.busNumber ?? b.busId} · ${b.litres} L` })), [bills]);
  const csv = `${API}/bills.csv?${new URLSearchParams({ from, to, ...(campusId ? { campusId } : {}) })}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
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
        <Checkbox label="Flagged only" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
        {!readOnly && (
          <a href={csv} download className={buttonClasses({ variant: "secondary", className: "ml-auto" })}>
            <Download aria-hidden className="w-4 h-4" /> CSV
          </a>
        )}
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {bills == null && !error ? (
        <Skeleton className="h-40 w-full" />
      ) : entries.length === 0 ? (
        <EmptyState icon={<ReceiptText className="w-6 h-6" />} title="No fuel bills this month">
          {readOnly
            ? "Bills appear here when the driver, the transport admin or you take a photo of the fuel bill at the pump."
            : "Bills appear here when the driver or you take a photo of the fuel bill at the pump."}
        </EmptyState>
      ) : (
        <>
          {points.length > 0 && <FuelPointsMap points={points} ariaLabel={`Map of ${points.length} fuel bill places`} className="h-56 sm:h-72 w-full rounded-2xl border border-border overflow-hidden" />}
          <ul className="space-y-2">
            {entries.map((e) =>
              e.kind === "bill" ? (
                <li key={`b-${e.bill.id}`}>
                  <BillCard bill={e.bill} focused={e.bill.id === focusId} readOnly={readOnly} onOpen={() => setOpen(e.bill)} />
                </li>
              ) : (
                <li key={`d-${e.event.id}`}>
                  {readOnly || !onOpenEvent ? (
                    <div className={`rounded-2xl border bg-card p-3 ${e.event.id === focusId ? "border-primary" : "border-border"}`}>
                      <DropBody event={e.event} readOnly={readOnly} />
                    </div>
                  ) : (
                    <button type="button" onClick={() => onOpenEvent(e.event.id)} className="w-full text-left rounded-2xl border border-border bg-card p-3 hover:bg-subtle min-h-[44px]">
                      <DropBody event={e.event} readOnly={false} />
                    </button>
                  )}
                </li>
              )
            )}
          </ul>
        </>
      )}
      {open && (
        <BillSheet
          bill={open}
          canEdit={editable}
          readOnly={readOnly}
          photoUrl={`${API}/bills/${open.id}/photo`}
          patchUrl={`${ADMIN_API}/bills/${open.id}`}
          onClose={() => setOpen(null)}
          onSaved={(next) => {
            setOpen(next);
            setBills((cur) => (cur ?? []).map((b) => (b.id === next.id ? next : b)));
          }}
        />
      )}
    </div>
  );
}

function DropBody({ event, readOnly }: { event: FuelEventRow; readOnly: boolean }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="red">Fuel drop</Badge>
        <span className="font-semibold text-foreground">Bus {event.busNumber ?? event.busId}</span>
        <span className="text-sm text-muted-foreground">{when(event.at)}</span>
        <span className="ml-auto">{event.reviewedAt ? <Badge tone="green">Reviewed</Badge> : readOnly ? null : <Badge tone="amber">To review</Badge>}</span>
      </div>
      <p className="text-sm text-foreground mt-1">{event.litres != null ? `${event.litres.toFixed(1)} L left the tank (fuel sensor)` : "Fuel left the tank (fuel sensor)"}</p>
    </>
  );
}
function BillCard({ bill, focused, readOnly, onOpen }: { bill: FuelBillItem; focused: boolean; readOnly: boolean; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className={`w-full text-left rounded-2xl border bg-card p-3 hover:bg-subtle min-h-[44px] ${focused ? "border-primary" : "border-border"}`}>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <Badge tone="blue">Refuel</Badge>
        <span className="font-semibold text-foreground">Bus {bill.busNumber ?? bill.busId}</span>
        <span className="text-sm text-muted-foreground">{when(bill.at)}</span>
        <span className="ml-auto">{bill.reviewed ? <Badge tone="green">Reviewed</Badge> : readOnly ? null : <Badge tone="amber">To review</Badge>}</span>
      </div>
      <p className="text-sm text-foreground mt-1 break-words">
        {`${bill.litres} L · ${rupees(Math.round(bill.amountRupees * 100))} · ${rupees(Math.round(bill.pricePerL * 100), { decimals: true })}/L`}
        {bill.kmSinceLast != null ? ` · ${km(bill.kmSinceLast)} since last` : ""}
        {bill.kmplSinceLast != null ? ` · ${bill.kmplSinceLast.toFixed(2)} km/L` : ""}
      </p>
      <p className="text-xs text-muted-foreground mt-0.5 inline-flex items-center gap-1 min-w-0">
        <MapPin aria-hidden className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">{`${place(bill)} · ${bill.capturedBy.name ?? "Unknown"} (${roleName(bill.capturedBy.role)})`}</span>
      </p>
      <FlagChips flags={bill.flags} className="mt-2" />
    </button>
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

function BillSheet({
  bill,
  canEdit,
  readOnly,
  photoUrl,
  patchUrl,
  onClose,
  onSaved,
}: {
  bill: FuelBillItem;
  canEdit: boolean;
  readOnly: boolean;
  photoUrl: string;
  patchUrl: string;
  onClose: () => void;
  onSaved: (b: FuelBillItem) => void;
}) {
  const toast = useToast();
  const [note, setNote] = useState(bill.note ?? "");
  const [busy, setBusy] = useState<"note" | "review" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState(false);
  const patch = async (body: { reviewed?: boolean; note?: string | null }, what: "note" | "review") => {
    setBusy(what);
    setError(null);
    try {
      if (!canEdit) return;
      const res = await fetch(patchUrl, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save.");
      toast(what === "review" ? (body.reviewed ? "Marked reviewed." : "Marked not reviewed.") : "Note saved.");
      onSaved(d.bill);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const bus = `Bus ${bill.busNumber ?? bill.busId}`;
  const where = bill.nearBus === true ? `Next to ${bus}${bill.distanceToBusM != null ? ` (${distanceText(bill.distanceToBusM)})` : ""}` : `${bus} GPS was offline`;
  return (
    <Sheet
      open
      onClose={onClose}
      title={`Refuel · ${bus}`}
      footer={
        canEdit ? (
          <Button variant="secondary" block loading={busy === "note"} onClick={() => patch({ note: note.trim() || null }, "note")}>
            Save note
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3 min-w-0">
        {error && <Alert tone="danger">{error}</Alert>}
        <FlagChips flags={bill.flags} />
        {readOnly ? (
          bill.reviewed && <Badge tone="green">{`Reviewed${bill.reviewedAt ? ` ${when(bill.reviewedAt)}` : ""}${bill.reviewedByName ? ` by ${bill.reviewedByName}` : ""}`}</Badge>
        ) : (
          <Switch checked={bill.reviewed} disabled={!canEdit || busy === "review"} onChange={(next) => void patch({ reviewed: next }, "review")} label="Reviewed" description={bill.reviewedAt ? `${when(bill.reviewedAt)}${bill.reviewedByName ? ` by ${bill.reviewedByName}` : ""}` : "Not checked yet"} />
        )}
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          <Row label="When">{when(bill.at)}</Row>
          <Row label="Place">{place(bill)}</Row>
          <Row label="Litres">{`${bill.litres} L`}</Row>
          <Row label="Amount">{rupees(Math.round(bill.amountRupees * 100))}</Row>
          <Row label="₹/L">{rupees(Math.round(bill.pricePerL * 100), { decimals: true })}</Row>
          <Row label="Odometer">{`${km(bill.odometerKm)}${bill.odometerSource === "TYPED" ? " (typed)" : bill.odometerSource === "RECORDER" ? " (recorder)" : ""}`}</Row>
          <Row label="Since last refuel">{bill.kmSinceLast != null ? km(bill.kmSinceLast) : "Not known"}</Row>
          <Row label="km/L">{bill.kmplSinceLast != null ? `${bill.kmplSinceLast.toFixed(2)} km/L` : "Not known"}</Row>
          <Row label="Fuel sensor">{bill.sensorLitres != null ? `${bill.sensorLitres.toFixed(1)} L` : "No sensor refuel"}</Row>
          <Row label="Taken by">{`${bill.capturedBy.name ?? "Unknown"} (${roleName(bill.capturedBy.role)}, ${bill.source === "app" ? "Staff app" : "web"})`}</Row>
          <Row label="Bus">{where}</Row>
          <Row label="Phone accuracy">{bill.accuracyM != null ? `±${Math.round(bill.accuracyM)} m` : "Not known"}</Row>
        </dl>
        <FuelPointsMap points={[{ id: bill.id, kind: "bill", latitude: bill.latitude, longitude: bill.longitude, label: place(bill) }]} ariaLabel={`Map: bill photo taken at ${place(bill)}`} className="h-48 w-full rounded-2xl border border-border overflow-hidden" />
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground inline-flex items-center gap-1.5">
            <ReceiptText aria-hidden className="w-4 h-4" /> Bill photo
          </p>
          {photoError ? (
            <p className="text-sm text-muted-foreground">The photo could not load.</p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl} alt={`Fuel bill of ${bus}`} onError={() => setPhotoError(true)} className="max-h-96 w-auto max-w-full rounded-xl border border-border" />
          )}
        </div>
        {readOnly ? (
          bill.note && (
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">Note</p>
              <p className="text-sm text-foreground break-words">{bill.note}</p>
            </div>
          )
        ) : (
          <Field label="Note">
            <Textarea value={note} disabled={!canEdit} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </Field>
        )}
        {bill.flags.length === 0 && (
          <p className="text-sm text-muted-foreground inline-flex items-center gap-1.5">
            <Droplet aria-hidden className="w-4 h-4" /> No warnings on this bill.
          </p>
        )}
      </div>
    </Sheet>
  );
}
