"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Bus as BusIcon, CalendarDays, ChevronLeft, ChevronRight, Clock, MapPin, Route as RouteIcon, Trash2, Users } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, IconButton, Segmented, Sheet, Skeleton, cn, useToast } from "@/components/ui";
import { getTodayIST } from "@/lib/time-manager";
import { formatTime } from "@/lib/utils";
import {
  DIRECTION_LABEL,
  dayLabel,
  groupByRoute,
  groupByShift,
  longDate,
  riderStatusLabel,
  sortByBus,
  type DrillRun,
  type RunGroup,
} from "@/lib/transport-admin/trip-drill";
import type { DutyPassenger, DutyTrip } from "@/lib/crew/duty";
import { SeatMapTab } from "@/components/conductor/tabs/SeatMapTab";
import { toBus } from "@/components/conductor/ConductorContext";

interface FleetDay {
  readiness: { shiftId: string; runs: number; withBus: number; short: { place: string; name: string; count: number }[] }[];
  suggestions: { id: string; placeName: string; overBy: number; busNumber: string | null; toName: string | null; extraEmptyMin: number | null; status: string }[];
}

interface TripDay {
  date: string;
  runs: number;
  buses: number;
  shifts: number;
  completed: number;
  inProgress: number;
}

/**
 * Trips as cards under cards: dates (newest first, 10 per page) → shifts → routes → buses → riders, shown as a
 * list or on the bus seat layout (same layout as the conductor's seat map). The place is kept in the URL
 * (?day=&shift=&route=&run=), so the phone's back button goes up one level. Data: /api/transport-admin/trips.
 */
export function TransportAdminTripsDrill({
  onCancelRun,
  canAllocate,
  onAllocate,
  refreshKey = 0,
}: {
  onCancelRun: (tripId: string, label: string) => Promise<boolean>;
  /** Special runs (placement drive, event): students are allocated by hand. */
  canAllocate?: (tripId: string) => boolean;
  onAllocate?: (tripId: string) => void;
  refreshKey?: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const day = sp.get("day");
  const shiftKey = sp.get("shift");
  const routeKey = sp.get("route");
  const runId = sp.get("run");
  const today = useMemo(() => getTodayIST(), []);

  const go = useCallback(
    (next: { day?: string | null; shift?: string | null; route?: string | null; run?: string | null }) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
      router.push(q.size ? `${pathname}?${q}` : pathname, { scroll: true });
    },
    [router, pathname]
  );

  // ── dates ──
  const [pages, setPages] = useState<(string | null)[]>([null]); // `before` cursor per page
  const [page, setPage] = useState(0);
  const [days, setDays] = useState<TripDay[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (day) return;
    let off = false;
    setDays(null);
    const before = pages[page];
    fetch(`/api/transport-admin/trips${before ? `?before=${before}` : ""}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (off) return;
        if (!d.success) throw new Error(d.error);
        setDays(d.days);
        setNextBefore(d.nextBefore);
        setError(null);
      })
      .catch((e) => !off && setError(e.message || "Could not load the trips."));
    return () => {
      off = true;
    };
  }, [day, page, pages, refreshKey]);

  // ── runs of a day ──
  const [runs, setRuns] = useState<DrillRun[] | null>(null);
  useEffect(() => {
    if (!day) return;
    let off = false;
    setRuns(null);
    fetch(`/api/transport-admin/trips?date=${day}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (off) return;
        if (!d.success) throw new Error(d.error);
        setRuns(d.runs);
        setError(null);
      })
      .catch((e) => !off && setError(e.message || "Could not load the trips."));
    return () => {
      off = true;
    };
  }, [day, refreshKey]);

  // Readiness per shift and over-capacity fixes (fleet plan Task 5).
  const [fleetDay, setFleetDay] = useState<FleetDay | null>(null);
  const [fleetKey, setFleetKey] = useState(0);
  useEffect(() => {
    if (!day) return;
    let off = false;
    fetch(`/api/transport-admin/fleet-day?date=${day}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => !off && setFleetDay(d.success ? d : null))
      .catch(() => !off && setFleetDay(null));
    return () => {
      off = true;
    };
  }, [day, refreshKey, fleetKey]);

  const shifts = useMemo(() => (runs ? groupByShift(runs) : []), [runs]);
  const shift = shifts.find((s) => s.key === shiftKey) || null;
  const routes = useMemo(() => (shift ? groupByRoute(shift.runs) : []), [shift]);
  const route = routes.find((r) => r.key === routeKey) || null;
  const run = runs?.find((r) => r.tripId === runId) || null;

  const crumbs: { label: string; onClick: () => void }[] = [{ label: "All dates", onClick: () => go({}) }];
  if (day) crumbs.push({ label: `${dayLabel(day, today)}, ${longDate(day)}`, onClick: () => go({ day }) });
  if (day && shift) crumbs.push({ label: shift.title, onClick: () => go({ day, shift: shift.key }) });
  if (day && shift && route) crumbs.push({ label: route.title, onClick: () => go({ day, shift: shift.key, route: route.key }) });
  if (run) crumbs.push({ label: `Bus ${run.bus?.number ?? "not set"}`, onClick: () => undefined });

  const up = () => {
    if (runId) return go({ day, shift: shiftKey, route: routeKey });
    if (routeKey) return go({ day, shift: shiftKey });
    if (shiftKey) return go({ day });
    go({});
  };

  return (
    <div className="space-y-4">
      {day && (
        <nav aria-label="Where you are" className="flex items-center gap-1 min-w-0">
          <IconButton label="Up one level" icon={<ChevronLeft className="w-5 h-5" />} onClick={up} variant="secondary" />
          <ol className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar text-sm">
            {crumbs.map((c, i) => (
              <li key={i} className="flex items-center gap-1 shrink-0">
                {i > 0 && <ChevronRight aria-hidden className="w-4 h-4 text-muted-foreground" />}
                {i === crumbs.length - 1 ? (
                  <span aria-current="page" className="font-semibold text-foreground">{c.label}</span>
                ) : (
                  <button type="button" onClick={c.onClick} className="min-h-11 px-1 text-muted-foreground hover:text-foreground underline-offset-2 hover:underline">
                    {c.label}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}

      {error && <Alert tone="danger">{error}</Alert>}

      {!day && (
        <DatesLevel
          days={days}
          today={today}
          page={page}
          hasOlder={Boolean(nextBefore)}
          onOlder={() => {
            setPages((p) => [...p.slice(0, page + 1), nextBefore]);
            setPage((n) => n + 1);
          }}
          onNewer={() => setPage((n) => Math.max(0, n - 1))}
          onOpen={(d) => go({ day: d })}
        />
      )}

      {day && !runs && !error && <CardsSkeleton />}

      {day && day === today && <LiveMerges date={day} />}
      {day && runs && !shiftKey && fleetDay && <FleetFixes day={fleetDay} onChanged={() => setFleetKey((k) => k + 1)} />}

      {day && runs && !shiftKey && (
        <GroupLevel
          groups={shifts}
          empty="No trips on this date."
          icon={<Clock className="w-5 h-5" />}
          subtitle={(g) => {
            const s = g.runs[0].shift;
            const ready = fleetDay?.readiness.find((x) => x.shiftId === g.key);
            const readyText = ready ? (ready.withBus === ready.runs ? "Every run has a bus" : ready.short.map((p) => `${p.count} short at ${p.name}`).join(", ")) : null;
            return [s?.start ? `${formatTime(s.start)}${s.end ? ` – ${formatTime(s.end)}` : ""}` : null, s?.direction ? DIRECTION_LABEL[s.direction] : null, readyText].filter(Boolean).join(" · ");
          }}
          first={(g) => ({ label: "Routes", value: new Set(g.runs.map((r) => r.routeId)).size })}
          onOpen={(g) => go({ day, shift: g.key })}
        />
      )}

      {day && runs && shiftKey && !routeKey && (
        shift ? (
          <GroupLevel
            groups={routes}
            empty="No routes in this shift."
            icon={<RouteIcon className="w-5 h-5" />}
            first={(g) => ({ label: "Buses", value: g.runs.length })}
            onOpen={(g) => go({ day, shift: shiftKey, route: g.key })}
          />
        ) : (
          <NotFound onBack={() => go({ day })} />
        )
      )}

      {day && runs && routeKey && !runId && (
        route ? (
          <BusesLevel
            runs={sortByBus(route.runs)}
            canCancel={day >= today}
            canAllocate={canAllocate}
            onAllocate={onAllocate}
            onOpen={(r) => go({ day, shift: shiftKey, route: routeKey, run: r.tripId })}
            onCancel={async (r) => {
              const ok = await onCancelRun(r.tripId, `Bus ${r.bus?.number ?? ""}, ${r.shift?.name || "this shift"}`);
              if (ok) setRuns((list) => (list ? list.filter((x) => x.tripId !== r.tripId) : list));
            }}
          />
        ) : (
          <NotFound onBack={() => go({ day, shift: shiftKey })} />
        )
      )}

      {day && runs && runId && (run ? <RunLevel run={run} /> : <NotFound onBack={() => go({ day, shift: shiftKey, route: routeKey })} />)}
    </div>
  );
}

/** Places over capacity on this date, with the suggested fix to approve (platform policy: warn, never block). */
function FleetFixes({ day, onChanged }: { day: FleetDay; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const open = day.suggestions.filter((s) => s.status === "PENDING");
  if (!open.length) return null;
  const decide = async (id: string, decision: "APPROVE" | "DISMISS") => {
    setBusy(id);
    try {
      const r = await fetch("/api/transport-admin/fleet-day", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, decision }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save.");
      toast(decision === "APPROVE" ? "Fix applied." : "Kept as planned.");
      onChanged();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2">
      {open.map((s) => (
        <Alert
          key={s.id}
          tone="warning"
          title={`${s.placeName}: over capacity by ${s.overBy}`}
          action={
            <div className="flex flex-col sm:flex-row gap-2">
              {s.toName && (
                <Button size="sm" onClick={() => decide(s.id, "APPROVE")} loading={busy === s.id} disabled={busy != null}>
                  Approve
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => decide(s.id, "DISMISS")} disabled={busy != null}>
                {s.toName ? "Keep plan" : "Dismiss"}
              </Button>
            </div>
          }
        >
          {s.toName
            ? `Suggested: Bus ${s.busNumber ?? ""} sleeps at ${s.toName} tonight${s.extraEmptyMin ? ` (+${s.extraEmptyMin} min empty drive)` : ""}.`
            : "No depot of this campus has room. Free a bay or keep the plan."}
        </Alert>
      ))}
    </div>
  );
}

/** Automatic incoming merges at merge stops today, with Undo during their 2 minutes (fleet plan Task 9). */
function LiveMerges({ date }: { date: string }) {
  const toast = useToast();
  const [merges, setMerges] = useState<{ id: string; merge_stop_name: string | null; from_bus: string; to_bus: string; moving: number; status: string; execute_at: string; freed_note?: string | null }[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(() => {
    fetch(`/api/transport-admin/live-merges?date=${date}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => d.success && setMerges(d.merges))
      .catch(() => undefined);
  }, [date]);
  useEffect(() => {
    load();
    const a = setInterval(load, 15000);
    const b = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, [load]);
  const shown = merges.filter((m) => m.status === "PENDING" || (m.status === "DONE" && now - Date.parse(m.execute_at) < 30 * 60_000));
  if (!shown.length) return null;
  const undo = async (id: string) => {
    const r = await fetch("/api/transport-admin/live-merges", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, action: "UNDO" }) });
    const d = await r.json().catch(() => ({}));
    toast(d.success ? "Merge cancelled. Both buses carry on." : d.error || "Could not undo.", { tone: d.success ? "success" : "error" });
    load();
  };
  return (
    <div className="space-y-2">
      {shown.map((m) => {
        const left = Math.max(0, Math.ceil((Date.parse(m.execute_at) - now) / 1000));
        return (
          <Alert
            key={m.id}
            tone={m.status === "PENDING" ? "warning" : "info"}
            title={m.status === "PENDING" ? `Merging Bus ${m.from_bus} into Bus ${m.to_bus}${left ? ` in ${left} s` : " now"}` : `Bus ${m.from_bus} merged into Bus ${m.to_bus}`}
            action={m.status === "PENDING" && left > 0 ? <Button size="sm" variant="secondary" onClick={() => undo(m.id)}>Undo</Button> : undefined}
          >
            {`${m.moving} ${m.moving === 1 ? "rider changes" : "riders change"} bus at ${m.merge_stop_name || "the merge stop"}.`}
            {m.status === "DONE" && m.freed_note && <span className="block">{`${m.freed_note}.`}</span>}
          </Alert>
        );
      })}
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-busy="true" aria-label="Loading">
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-28 rounded-2xl" />
      ))}
    </div>
  );
}

function NotFound({ onBack }: { onBack: () => void }) {
  return (
    <Card>
      <EmptyState title="Not found" action={<Button variant="secondary" onClick={onBack}>Go back</Button>}>
        It may have been cancelled or moved.
      </EmptyState>
    </Card>
  );
}

const cardButton =
  "w-full text-left rounded-2xl bg-card border border-border shadow-sm p-4 min-w-0 hover:border-primary/40 hover:bg-subtle/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function DatesLevel({
  days,
  today,
  page,
  hasOlder,
  onOlder,
  onNewer,
  onOpen,
}: {
  days: TripDay[] | null;
  today: string;
  page: number;
  hasOlder: boolean;
  onOlder: () => void;
  onNewer: () => void;
  onOpen: (d: string) => void;
}) {
  if (!days) return <CardsSkeleton />;
  return (
    <div className="space-y-3">
      {days.length === 0 ? (
        <Card>
          <EmptyState icon={<CalendarDays className="w-6 h-6" />} title="No trips yet">
            Trips appear here once the daily plan runs or you schedule one.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {days.map((d) => {
            const state =
              d.inProgress > 0
                ? { label: `${d.inProgress} running`, tone: "blue" as const }
                : d.date > today
                ? { label: "Upcoming", tone: "brand" as const }
                : d.completed === d.runs
                ? { label: "All done", tone: "green" as const }
                : d.date < today
                ? { label: `${d.completed} of ${d.runs} done`, tone: "neutral" as const }
                : { label: "Today", tone: "brand" as const };
            return (
              <li key={d.date} className="min-w-0">
                <button type="button" onClick={() => onOpen(d.date)} className={cardButton}>
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-foreground truncate">{dayLabel(d.date, today)}</p>
                      <p className="text-sm text-muted-foreground tabular-nums">{longDate(d.date)}</p>
                    </div>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                    <Count label="Trips" value={d.runs} />
                    <Count label="Shifts" value={d.shifts} />
                    <Count label="Buses" value={d.buses} />
                  </dl>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex items-center justify-between gap-2">
        <Button variant="secondary" onClick={onNewer} disabled={page === 0}>
          <ChevronLeft aria-hidden className="w-4 h-4" /> Newer
        </Button>
        <span className="text-sm text-muted-foreground">Page {page + 1}</span>
        <Button variant="secondary" onClick={onOlder} disabled={!hasOlder}>
          Older <ChevronRight aria-hidden className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

function Count({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-subtle py-2 min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-base font-semibold text-foreground tabular-nums">{value}</dd>
    </div>
  );
}

function GroupLevel({
  groups,
  empty,
  icon,
  subtitle,
  first,
  onOpen,
}: {
  groups: RunGroup[];
  empty: string;
  icon: React.ReactNode;
  subtitle?: (g: RunGroup) => string;
  first: (g: RunGroup) => { label: string; value: number };
  onOpen: (g: RunGroup) => void;
}) {
  if (groups.length === 0) return <Card><EmptyState title={empty} /></Card>;
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {groups.map((g) => (
        <li key={g.key} className="min-w-0">
          <button type="button" onClick={() => onOpen(g)} className={cardButton}>
            <div className="flex items-start gap-3 min-w-0">
              <span aria-hidden className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">{icon}</span>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold text-foreground break-words">{g.title}</p>
                {subtitle && subtitle(g) && <p className="text-sm text-muted-foreground">{subtitle(g)}</p>}
              </div>
              <ChevronRight aria-hidden className="w-5 h-5 text-muted-foreground shrink-0" />
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Count label={first(g).label} value={first(g).value} />
              <Count label="Riders" value={g.riders} />
              <Count label="Boarded" value={g.boarded} />
            </dl>
          </button>
        </li>
      ))}
    </ul>
  );
}

const STATUS: Record<string, { label: string; tone: "neutral" | "blue" | "green" | "amber" }> = {
  SCHEDULED: { label: "Scheduled", tone: "neutral" },
  IN_PROGRESS: { label: "Running", tone: "blue" },
  COMPLETED: { label: "Done", tone: "green" },
  DELAYED: { label: "Delayed", tone: "amber" },
};

function BusesLevel({
  runs,
  canCancel,
  canAllocate,
  onAllocate,
  onOpen,
  onCancel,
}: {
  runs: DrillRun[];
  canCancel: boolean;
  canAllocate?: (tripId: string) => boolean;
  onAllocate?: (tripId: string) => void;
  onOpen: (r: DrillRun) => void;
  onCancel: (r: DrillRun) => void;
}) {
  if (runs.length === 0) return <Card><EmptyState title="No buses on this route." /></Card>;
  return (
    <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
      {runs.map((r) => {
        const st = STATUS[r.status] || { label: r.status, tone: "neutral" as const };
        const cap = r.bus?.capacity || 0;
        const pct = cap ? Math.min(100, Math.round((r.riders.assigned / cap) * 100)) : 0;
        return (
          <li key={r.tripId} className="min-w-0">
            <div className="rounded-2xl bg-card border border-border shadow-sm p-4 min-w-0 space-y-3">
              <button type="button" onClick={() => onOpen(r)} className="w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl">
                <div className="flex items-start gap-3 min-w-0">
                  <span aria-hidden className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
                    <BusIcon className="w-5 h-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-semibold text-foreground">Bus {r.bus?.number ?? "not set"}</p>
                    <p className="text-sm text-muted-foreground truncate">{r.bus?.registrationNo || "Plate not set"}</p>
                  </div>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <p className="mt-2 text-sm text-muted-foreground truncate">
                  Driver: <span className="text-foreground">{r.driverName || "Not set"}</span> · Conductor: <span className="text-foreground">{r.conductorName || "Not set"}</span>
                </p>
                <div className="mt-2">
                  <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                    <span>{r.riders.assigned} of {cap || "?"} seats</span>
                    <span>{r.riders.boarded} boarded{r.riders.absent ? ` · ${r.riders.absent} absent` : ""}</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-subtle overflow-hidden" aria-hidden>
                    <div className="h-full bg-primary rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              </button>
              <div className="flex items-center gap-2 pt-2 border-t border-border">
                <Button block variant="secondary" onClick={() => onOpen(r)}>
                  <Users aria-hidden className="w-4 h-4" /> See riders
                </Button>
                {onAllocate && canAllocate?.(r.tripId) && (
                  <Button variant="secondary" onClick={() => onAllocate(r.tripId)}>
                    Allocate
                  </Button>
                )}
                {canCancel && r.status === "SCHEDULED" && r.shift?.direction !== "CAMPUS_TO_CAMPUS" && (
                  <IconButton label={`Cancel the run of Bus ${r.bus?.number ?? ""}`} icon={<Trash2 className="w-4 h-4" />} variant="secondary" className="text-danger hover:bg-danger-soft" onClick={() => onCancel(r)} />
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function RunLevel({ run }: { run: DrillRun }) {
  const [data, setData] = useState<{ trip: DutyTrip; riders: DutyPassenger[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"LIST" | "SEATS">("LIST");
  const [picked, setPicked] = useState<DutyPassenger | null>(null);
  useEffect(() => {
    let off = false;
    fetch(`/api/transport-admin/trips/${encodeURIComponent(run.tripId)}/riders`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (off) return;
        if (!d.success) throw new Error(d.error);
        setData({ trip: d.trip, riders: d.riders });
      })
      .catch((e) => !off && setError(e.message || "Could not load the riders."));
    return () => {
      off = true;
    };
  }, [run.tripId]);

  const riders = data?.riders || [];
  const byStop = useMemo(() => {
    const m = new Map<string, DutyPassenger[]>();
    for (const p of riders) {
      const k = p.boardingStopName || "Stop not set";
      m.set(k, [...(m.get(k) || []), p]);
    }
    return Array.from(m.entries());
  }, [riders]);
  const seatBookings = useMemo(
    () =>
      riders
        .filter((p) => p.seat)
        .map((p) => ({
          id: p.reservationId,
          studentId: p.studentId,
          seatNumber: p.seat!,
          seatCode: p.seat!,
          fullName: p.fullName,
          status: ["BOARDED", "ALIGHTED", "COMPLETED"].includes(p.status) ? "BOARDED" : p.status === "ABSENT" ? "ABSENT" : "ASSIGNED",
        })) as any[],
    [riders]
  );
  const unseated = riders.filter((p) => !p.seat);

  return (
    <div className="space-y-4">
      <Card className="space-y-2">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-foreground">Bus {run.bus?.number ?? "not set"}</h2>
            <p className="text-sm text-muted-foreground">
              {[run.shift?.name, run.shift?.start ? formatTime(run.shift.start) : null, run.routeName].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Badge tone={(STATUS[run.status] || STATUS.SCHEDULED).tone}>{(STATUS[run.status] || { label: run.status }).label}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Driver: <span className="text-foreground">{run.driverName || "Not set"}</span> · Conductor: <span className="text-foreground">{run.conductorName || "Not set"}</span>
        </p>
        <dl className="grid grid-cols-3 gap-2 text-center pt-1">
          <Count label="Riders" value={run.riders.assigned} />
          <Count label="Boarded" value={run.riders.boarded} />
          <Count label="Absent" value={run.riders.absent} />
        </dl>
      </Card>

      <Segmented
        label="Show riders as"
        value={view}
        onChange={setView}
        options={[
          { value: "LIST", label: "List" },
          { value: "SEATS", label: "Bus layout" },
        ]}
      />

      {error && <Alert tone="danger">{error}</Alert>}
      {!data && !error && <Skeleton className="h-64 rounded-2xl" />}

      {data && riders.length === 0 && (
        <Card>
          <EmptyState icon={<Users className="w-6 h-6" />} title="No riders on this run" />
        </Card>
      )}

      {data && riders.length > 0 && view === "LIST" && (
        <div className="space-y-3">
          {byStop.map(([stop, list]) => (
            <Card key={stop} className="p-0 overflow-hidden">
              <h3 className="flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-foreground bg-subtle border-b border-border">
                <MapPin aria-hidden className="w-4 h-4 text-primary" /> {stop}
                <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">{list.length}</span>
              </h3>
              <ul className="divide-y divide-border">
                {list.map((p) => (
                  <li key={p.reservationId}>
                    <RiderRow p={p} onOpen={() => setPicked(p)} />
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      {data && riders.length > 0 && view === "SEATS" && (
        <div className="space-y-3">
          <SeatMapTab
            embedded
            description="Tap a seat to see who sits there."
            bus={toBus(data.trip)}
            tripBookings={seatBookings}
            students={[]}
            boardedCount={run.riders.boarded}
            pendingCount={run.riders.assigned - run.riders.boarded}
            onSelectSeat={(s: any) => {
              const p = s?.booking && riders.find((x) => x.reservationId === s.booking.id);
              if (p) setPicked(p);
            }}
          />
          {unseated.length > 0 && (
            <Card className="p-0 overflow-hidden">
              <h3 className="px-4 py-2.5 text-sm font-semibold text-foreground bg-subtle border-b border-border">No seat yet ({unseated.length})</h3>
              <ul className="divide-y divide-border">
                {unseated.map((p) => (
                  <li key={p.reservationId}>
                    <RiderRow p={p} onOpen={() => setPicked(p)} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}

      <Sheet open={picked != null} onClose={() => setPicked(null)} title={picked?.fullName || "Rider"} className="sm:max-w-md">
        {picked && <RiderDetail p={picked} />}
      </Sheet>
    </div>
  );
}

function Photo({ p, size = "w-10 h-10" }: { p: DutyPassenger; size?: string }) {
  const [failed, setFailed] = useState(false);
  const initials = p.fullName.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span className={cn("relative rounded-xl bg-subtle text-muted-foreground flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden", size)}>
      {initials}
      {p.photoUrl && !failed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.photoUrl} alt="" loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 w-full h-full object-cover" />
      )}
    </span>
  );
}

function RiderRow({ p, onOpen }: { p: DutyPassenger; onOpen: () => void }) {
  const st = riderStatusLabel(p.status);
  return (
    <button type="button" onClick={onOpen} className="w-full flex items-center gap-3 px-4 py-2.5 min-h-14 text-left hover:bg-subtle focus-visible:outline-none focus-visible:bg-subtle">
      <Photo p={p} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground truncate">{p.fullName}</span>
        <span className="block text-xs text-muted-foreground truncate">
          {[p.kind === "TEACHER" ? "Teacher" : p.studentIdCode || "ID not set", p.kind === "STUDENT" ? p.className : null].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="flex flex-col items-end gap-1 shrink-0">
        <Badge tone={st.tone}>{st.label}</Badge>
        <span className="text-xs text-muted-foreground tabular-nums">{p.seat ? `Seat ${p.seat}` : "No seat"}</span>
      </span>
    </button>
  );
}

function RiderDetail({ p }: { p: DutyPassenger }) {
  const st = riderStatusLabel(p.status);
  const rows: [string, React.ReactNode][] = [
    ["Status", <Badge key="s" tone={st.tone}>{st.label}</Badge>],
    [p.kind === "TEACHER" ? "Role" : "Student ID", p.kind === "TEACHER" ? "Teacher" : p.studentIdCode || "Not set"],
    ...(p.kind === "STUDENT" ? ([["Class", p.className || "Not set"]] as [string, React.ReactNode][]) : []),
    ["Stop", p.boardingStopName || "Not set"],
    ["Seat", p.seat || "No seat yet"],
    ["Boarded at", p.boardedAt ? new Date(p.boardedAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }) : "Not boarded"],
    ["Phone", p.phone ? <a key="p" href={`tel:${p.phone}`} className="text-primary underline">{p.phone}</a> : "Not set"],
  ];
  return (
    <div className="space-y-4">
      <div className="flex justify-center">
        <Photo p={p} size="w-24 h-24 text-lg" />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-foreground text-right truncate">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}
