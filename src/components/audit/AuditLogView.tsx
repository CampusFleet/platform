"use client";
import { usePathname } from "next/navigation";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, RotateCcw, SearchX } from "lucide-react";
import { Alert, Button, EmptyState, Field, Input, PageHeader, Select, Skeleton } from "@/components/ui";
import { ACTION_CODES, ROLE_LABELS } from "@/lib/audit/actions";
import { AuditLogItem, type AuditRow } from "./AuditLogItem";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * Audit log viewer: who changed what, by name and role. Data from GET /api/audit-logs (manage roles).
 * Used by /super-admin/audit, /admin/audit and /transport-admin/audit.
 */

interface Filters {
  q: string;
  role: string;
  action: string;
  from: string;
  to: string;
}
const EMPTY: Filters = { q: "", role: "", action: "", from: "", to: "" };
const PAGE_SIZE = 50;
const STORAGE_KEY = "cf.audit.filters";

const ACTION_OPTIONS = Object.entries(ACTION_CODES).sort((a, b) => a[1].localeCompare(b[1]));
const ROLE_OPTIONS = Object.entries(ROLE_LABELS).filter(([k]) => k !== "unknown");

function buildQuery(f: Filters, cursor?: string | null): string {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.role) p.set("role", f.role);
  if (f.action) p.set("action", f.action);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (cursor) p.set("cursor", cursor);
  p.set("limit", String(PAGE_SIZE));
  return p.toString();
}

function RowSkeleton() {
  return (
    <li className="rounded-2xl border border-border bg-card p-4 sm:rounded-none sm:border-0 sm:px-5" aria-hidden>
      <div className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] sm:gap-4">
        <div className="space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-44 max-w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-56 max-w-full" />
          <Skeleton className="h-3 w-32" />
        </div>
        <Skeleton className="h-4 w-20" />
      </div>
    </li>
  );
}

export function AuditLogView() {
  const helpHref = guideHref((usePathname() || "").split("/")[1] || "");
  const [filters, setFilters] = useState<Filters>(EMPTY);
  const [debouncedQ, setDebouncedQ] = useState("");
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const requestId = useRef(0);

  // Keep the last-used filters for this browser tab (design.md: filters persist).
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = { ...EMPTY, ...JSON.parse(saved) } as Filters;
        setFilters(parsed);
        setDebouncedQ(parsed.q);
      }
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
    } catch {
      /* ignore */
    }
  }, [filters]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(filters.q), 300);
    return () => clearTimeout(t);
  }, [filters.q]);

  const active = useMemo(() => ({ ...filters, q: debouncedQ }), [filters, debouncedQ]);
  const hasFilters = Boolean(active.q.trim() || active.role || active.action || active.from || active.to);
  const badRange = Boolean(active.from && active.to && active.from > active.to);

  const load = useCallback(
    async (cursor: string | null) => {
      const id = ++requestId.current;
      if (cursor) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/audit-logs?${buildQuery(active, cursor)}`, { cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (id !== requestId.current) return;
        if (!res.ok || !json?.success) {
          setError(json?.error || (res.status === 403 ? "Only admins and transport managers can see the audit log." : "Could not load the audit log."));
          return;
        }
        setRows((prev) => (cursor ? [...prev, ...json.rows] : json.rows));
        setNextCursor(json.nextCursor ?? null);
        setNow(Date.now());
      } catch {
        if (id === requestId.current) setError("Could not reach the server. Check your connection and try again.");
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [active]
  );

  useEffect(() => {
    if (badRange) {
      setLoading(false);
      return;
    }
    void load(null);
  }, [load, badRange]);

  const set = (key: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters((f) => ({ ...f, [key]: e.target.value }));
  const clear = () => {
    setFilters(EMPTY);
    setDebouncedQ("");
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 pb-6">
      <PageHeader
        title="Audit log"
        description="Every change and who made it. Times in IST."
        info={{ text: "Each entry shows the name and role of the person who made the change.", href: helpHref }}
      />

      <form
        role="search"
        aria-label="Filter the audit log"
        className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))_auto] lg:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setDebouncedQ(filters.q);
        }}
      >
        <Field label="Person" className="sm:col-span-2 lg:col-span-1">
          <Input type="search" placeholder="Name or email" autoComplete="off" value={filters.q} onChange={set("q")} />
        </Field>
        <Field label="Role">
          <Select value={filters.role} onChange={set("role")}>
            <option value="">All roles</option>
            {ROLE_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Action">
          <Select value={filters.action} onChange={set("action")}>
            <option value="">All actions</option>
            {ACTION_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From">
          <Input type="date" value={filters.from} max={filters.to || undefined} onChange={set("from")} />
        </Field>
        <Field label="To" error={badRange ? "Must be on or after From." : null}>
          <Input type="date" value={filters.to} min={filters.from || undefined} onChange={set("to")} />
        </Field>
        <Button variant="secondary" onClick={clear} disabled={!hasFilters && !filters.q}>
          <RotateCcw aria-hidden className="w-4 h-4" />
          Clear
        </Button>
      </form>

      {error && (
        <Alert
          tone="danger"
          title="Audit log not loaded"
          action={
            <Button variant="secondary" size="sm" onClick={() => void load(null)}>
              Try again
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      <div aria-live="polite" aria-busy={loading} className="min-w-0">
        {loading && rows.length === 0 ? (
          <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-border sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border sm:bg-card sm:shadow-sm">
            {Array.from({ length: 6 }, (_, i) => (
              <RowSkeleton key={i} />
            ))}
          </ul>
        ) : !error && rows.length === 0 && !badRange ? (
          <EmptyState
            icon={hasFilters ? <SearchX className="w-6 h-6" /> : <History className="w-6 h-6" />}
            title={hasFilters ? "No changes match these filters" : "No changes recorded yet"}
            action={
              hasFilters ? (
                <Button variant="secondary" onClick={clear}>
                  Clear filters
                </Button>
              ) : undefined
            }
          >
            {hasFilters
              ? "Try another name, role or date range."
              : "Changes made in any portal will show here with the person's name and role."}
          </EmptyState>
        ) : rows.length > 0 ? (
          <>
            <p className="mb-2 text-xs text-muted-foreground">
              Showing {rows.length} {rows.length === 1 ? "change" : "changes"}
              {nextCursor ? ", newest first" : ""}
              {loading ? " · Updating…" : ""}
            </p>
            <ul className="space-y-3 sm:space-y-0 sm:divide-y sm:divide-border sm:overflow-hidden sm:rounded-2xl sm:border sm:border-border sm:bg-card sm:shadow-sm">
              {rows.map((row) => (
                <AuditLogItem key={row.id} row={row} now={now} />
              ))}
            </ul>
            {nextCursor && (
              <div className="mt-4 flex justify-center">
                <Button variant="secondary" loading={loadingMore} disabled={loadingMore} onClick={() => void load(nextCursor)}>
                  Load more
                </Button>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

export default AuditLogView;
