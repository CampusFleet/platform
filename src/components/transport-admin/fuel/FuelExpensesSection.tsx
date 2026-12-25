"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Download, Wallet } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Skeleton, Stat, buttonClasses, useToast } from "@/components/ui";
import { rupees } from "@/lib/fuel/cost";
import type { FuelExpenses } from "@/lib/fuel/bills-server";

/** Expenses tab (docs/FUEL_BILLS.md): month spend vs budget, ₹/km, flagged spend, worst buses, CSV. Money from the API is in rupees. */
const API = "/api/transport-admin/fuel";
const inr = (r: number | null | undefined) => (r == null ? null : rupees(Math.round(r * 100)));
const monthRange = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
};

export function FuelExpensesSection({ month, campusId, readOnly, reloadKey }: { month: string; campusId: string; readOnly: boolean; reloadKey: number }) {
  const [data, setData] = useState<FuelExpenses | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const q = new URLSearchParams({ month, ...(campusId ? { campusId } : {}) });
      const res = await fetch(`${API}/expenses?${q}`, { cache: "no-store" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not load the expenses.");
      setData(d);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [month, campusId]);
  useEffect(() => {
    void load();
  }, [load, reloadKey]);
  if (!data && !error) return <Skeleton className="h-48 w-full" />;
  if (!data) return <Alert tone="danger">{error}</Alert>;
  const canEdit = !readOnly && data.canEdit;
  const { from, to } = monthRange(month);
  const csv = `${API}/bills.csv?${new URLSearchParams({ from, to, ...(campusId ? { campusId } : {}) })}`;
  const total = data.spend + (data.estimatedSpend ?? 0);
  const overBudget = data.budget != null && data.forecast != null && data.forecast > data.budget;
  const worst = data.byBus.filter((b) => b.spend != null);
  return (
    <div className="space-y-4">
      {error && <Alert tone="danger">{error}</Alert>}
      {overBudget && (
        <Alert tone="warning" title="Fuel may go over the budget">
          {`At this rate the month ends near ${inr(data.forecast)}, over the ${inr(data.budget)} budget.`}
        </Alert>
      )}
      <div className="grid grid-cols-1 min-[400px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Paid on bills" value={inr(data.spend) ?? "₹0"} hint={`${data.litres.toLocaleString("en-IN")} L`} />
        <Stat label="Budget" value={inr(data.budget) ?? "Not set"} hint={data.budget != null ? `${Math.round((total / data.budget) * 100)}% used` : undefined} />
        <Stat label="Month forecast" value={inr(data.forecast) ?? "No forecast"} hint={data.forecast != null ? "At the daily rate so far" : undefined} />
        <Stat label="Cost per km" value={data.costPerKm != null ? `${rupees(Math.round(data.costPerKm * 100), { decimals: true })}/km` : "Not known"} hint={data.km > 0 ? `${Math.round(data.km).toLocaleString("en-IN")} km by odometer` : undefined} />
      </div>
      {data.estimatedSpend != null && (
        <Alert tone="info" title="Estimate for buses without bills">
          {`${inr(data.estimatedSpend)} more is estimated from the fuel sensors and the price list for buses with no bill this month. It is not in “Paid on bills”.`}
        </Alert>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card>
          <CardHeader title="Flagged bills" subtitle="Bills with at least one warning" />
          <p className="text-sm text-foreground">{`${data.flaggedCount} bill${data.flaggedCount === 1 ? "" : "s"} · ${inr(data.flaggedSpend) ?? "₹0"}`}</p>
          {data.topFlags.length > 0 && (
            <ul className="mt-2 space-y-1 text-sm">
              {data.topFlags.map((f) => (
                <li key={f.flag} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{f.label}</span>
                  <span className="font-medium tabular-nums">{f.count}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {canEdit ? <BudgetCard data={data} campusId={campusId} onSaved={load} /> : (
          <Card>
            <CardHeader title="Monthly budget" />
            <p className="text-sm text-muted-foreground">{data.budget != null ? `${inr(data.budget)} a month` : "Not set"}</p>
          </Card>
        )}
      </div>
      <Card>
        <CardHeader
          title="Buses by cost per km"
          subtitle="Highest first. Spend from bills; buses without a bill show the estimate."
          action={
            <a href={csv} download className={buttonClasses({ variant: "secondary", size: "sm" })}>
              <Download aria-hidden className="w-4 h-4" /> CSV
            </a>
          }
        />
        {worst.length === 0 ? (
          <EmptyState icon={<Wallet className="w-6 h-6" />} title="No fuel spend this month">Bills and estimates appear here as buses refuel.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {worst.map((b) => (
              <li key={b.busId} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm min-w-0">
                <span className="font-semibold text-foreground">Bus {b.busNumber}</span>
                {b.costSource === "ESTIMATE" ? <Badge>Estimate</Badge> : <Badge tone="blue">{`${b.bills} bill${b.bills === 1 ? "" : "s"}`}</Badge>}
                {b.flaggedCount > 0 && <Badge tone="amber">{`${b.flaggedCount} flagged`}</Badge>}
                <span className="ml-auto text-foreground tabular-nums">{inr(b.spend)}</span>
                <span className="w-full text-xs text-muted-foreground">
                  {[b.costPerKm != null ? `${rupees(Math.round(b.costPerKm * 100), { decimals: true })}/km` : "₹/km not known", b.km != null ? `${Math.round(b.km).toLocaleString("en-IN")} km` : null, b.kmpl != null ? `${b.kmpl.toFixed(2)} km/L` : null, b.litres != null ? `${b.litres} L` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function BudgetCard({ data, campusId, onSaved }: { data: FuelExpenses; campusId: string; onSaved: () => void }) {
  const toast = useToast();
  const campus = data.campuses.find((c) => c.id === campusId) ?? (data.campuses.length === 1 ? data.campuses[0] : null);
  const [value, setValue] = useState(campus?.budget != null ? String(campus.budget) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!campus) {
    return (
      <Card>
        <CardHeader title="Monthly budget" />
        <p className="text-sm text-muted-foreground">Choose a campus to set its budget.</p>
      </Card>
    );
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const v = value.trim() === "" ? null : Number(value.replace(/,/g, ""));
    if (v != null && !(v > 0)) return setError("Enter the budget in rupees, or leave it empty.");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API}/budget`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ campusId: campus.id, budgetRupees: v }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save the budget.");
      toast(v == null ? "Budget cleared." : "Budget saved.");
      onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Monthly budget" subtitle={data.campuses.length > 1 ? campus.name : "Fuel budget for each month"} />
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <Field label="Budget (₹ a month)" className="flex-1 min-w-0" error={error}>
          <Input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Not set" />
        </Field>
        <Button type="submit" loading={busy}>
          Save
        </Button>
      </form>
    </Card>
  );
}
