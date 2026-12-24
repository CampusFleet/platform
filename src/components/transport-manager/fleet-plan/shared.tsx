"use client";

import React, { useCallback, useState } from "react";
import { Search } from "lucide-react";
import { Alert, Button, Field, Input, PageHeader, Segmented, Stat } from "@/components/ui";
import type { FleetPlan } from "@/lib/manager/fleet-plan";

/** Shared state for the two fleet-plan pages: load, save through /api/transport-manager/fleet-plan, banner. */
export function useFleetPlan(initial: FleetPlan) {
  const [plan, setPlan] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useCallback(async (body: Record<string, unknown>, describe: (r: any) => string) => {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/transport-manager/fleet-plan", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Could not save the change.");
      setPlan(data.plan);
      setNotice({ ok: true, text: describe(data) });
      return true;
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
      return false;
    } finally {
      setSaving(false);
    }
  }, []);
  return { plan, saving, notice, setNotice, save };
}

export function PageHead({
  title,
  subtitle,
  info,
  children,
  tour,
}: {
  title: string;
  subtitle: string;
  /** Longer explanation behind an ⓘ button after the title (design.md 7b). */
  info?: { text: string; href?: string };
  children?: React.ReactNode;
  tour?: string;
}) {
  return (
    <div className="space-y-3">
      <PageHeader title={title} description={subtitle} info={info} />
      {children && <div data-tour={tour} className="grid grid-cols-2 sm:grid-cols-4 gap-3">{children}</div>}
    </div>
  );
}

export { Stat };

export function Notice({ notice, onClose }: { notice: { ok: boolean; text: string } | null; onClose: () => void }) {
  if (!notice) return null;
  return (
    <Alert
      tone={notice.ok ? "success" : "danger"}
      action={
        <Button variant="ghost" size="sm" onClick={onClose}>
          Dismiss
        </Button>
      }
    >
      <span className="break-words">{notice.text}</span>
    </Alert>
  );
}
export function Toolbar<T extends string>({
  query,
  onQuery,
  placeholder,
  filter,
  onFilter,
  filters,
  tour,
}: {
  query: string;
  onQuery: (q: string) => void;
  placeholder: string;
  filter: T;
  onFilter: (f: T) => void;
  filters: { value: T; label: string }[];
  /** data-tour on the toolbar root, for coach-mark tours. */
  tour?: string;
}) {
  return (
    <div data-tour={tour} className="flex flex-col sm:flex-row gap-3 sm:items-end">
      <Field label="Search" className="flex-1">
        <div className="relative">
          <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder={placeholder} autoComplete="off" className="pl-9" />
        </div>
      </Field>
      <div className="min-w-0">
        <Segmented<T> label="Filter" value={filter} onChange={onFilter} options={filters} />
      </div>
    </div>
  );
}

export function NotReady() {
  return (
    <Alert tone="warning" title="Database update needed">
      Standing crew needs <code className="font-mono">20261122_fleet_assignments.sql</code>. Until it is applied, changes cannot be saved.
    </Alert>
  );
}
