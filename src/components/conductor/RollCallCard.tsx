"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BellRing, CheckCircle2, Clock, Footprints, HelpCircle, MapPinOff, Phone, Square, Users, XCircle } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Skeleton, cn, useToast } from "@/components/ui";
import { linkButton } from "./crewStyles";

/**
 * Pre-departure roll call card (conductor hub + manifest; read-only in the manager's bus page).
 * GET /api/conductor/roll-call?tripId= every 10 s while a roll call is open (30 s otherwise, so an automatic one shows up);
 * Start / Remind / Close via POST. The trip id never leaves the crew/manager screens.
 */

type Answer = "IN_BUS" | "COMING" | "NOT_COMING" | "NO_REPLY";
interface Row {
  studentId: string;
  name: string;
  phone: string | null;
  answer: Answer;
  answeredAt: string | null;
  etaAt: string | null;
  locationOk: boolean | null;
  distanceM: number | null;
  source: string | null;
  checkedIn: boolean;
}
export interface RollCallTallyData {
  rollCall: { id: string; status: "ACTIVE" | "CLOSED"; round: number; maxRounds: number; canRemind: boolean; startedAt: string; startedBy: string | null; closesAt: string | null };
  counts: Record<Answer, number> & { total: number };
  buckets: Record<Answer, Row[]>;
  farAway: Row[];
  notCheckedIn: Row[];
  headcountWarning: { people: number; inBus: number; countedAt: string } | null;
}

const ACTIVE_POLL_MS = 10_000;
const IDLE_POLL_MS = 30_000;
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const BUCKETS: { key: Answer; label: string; icon: React.ReactNode; tone: "green" | "amber" | "red" | "neutral" }[] = [
  { key: "NO_REPLY", label: "No reply", icon: <HelpCircle aria-hidden className="w-4 h-4" />, tone: "red" },
  { key: "COMING", label: "Coming", icon: <Footprints aria-hidden className="w-4 h-4" />, tone: "amber" },
  { key: "IN_BUS", label: "In bus", icon: <CheckCircle2 aria-hidden className="w-4 h-4" />, tone: "green" },
  { key: "NOT_COMING", label: "Not coming", icon: <XCircle aria-hidden className="w-4 h-4" />, tone: "neutral" },
];

function etaText(iso: string | null, now: number) {
  if (!iso) return null;
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  return s > 0 ? `due in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "late";
}

export function RollCallCard({ tripId, readOnly = false, className }: { tripId: string | null | undefined; readOnly?: boolean; className?: string }) {
  const toast = useToast();
  const [tally, setTally] = useState<RollCallTallyData | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"start" | "remind" | "close" | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!tripId) return;
    try {
      const r = await fetch(`/api/conductor/roll-call?tripId=${encodeURIComponent(tripId)}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the roll call.");
      setTally(d.tally ?? null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, [tripId]);

  const isActive = tally?.rollCall.status === "ACTIVE";
  useEffect(() => {
    setTally(null);
    setLoaded(false);
    void load();
  }, [load]);
  useEffect(() => {
    if (!tripId) return;
    const id = setInterval(() => document.visibilityState === "visible" && void load(), isActive ? ACTIVE_POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(id);
  }, [tripId, isActive, load]);
  useEffect(() => {
    if (!isActive) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isActive]);

  const act = async (action: "start" | "remind" | "close") => {
    if (!tripId) return;
    setBusy(action);
    try {
      const r = await fetch("/api/conductor/roll-call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tripId, action }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) {
        toast(d.error || "Could not update the roll call.", { tone: "error" });
        return;
      }
      if (d.tally !== undefined) setTally(d.tally);
      toast(d.message || "Done.", { tone: action === "close" ? "info" : "success" });
    } catch {
      toast("No connection. Try again.", { tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  if (!tripId) return null;
  if (readOnly && loaded && !tally && !error) return null;

  const c = tally?.counts;
  const subtitle = !tally
    ? "Ask every student on the list: are you in the bus?"
    : isActive
      ? `Open since ${clock(tally.rollCall.startedAt)}${tally.rollCall.startedBy ? ` · ${tally.rollCall.startedBy}` : ""}${tally.rollCall.round > 1 ? " · reminder sent" : ""}`
      : `Closed · started ${clock(tally.rollCall.startedAt)}`;

  return (
    <Card className={cn("space-y-3", className)} data-tour="conductor-rollcall-card">
      <CardHeader
        icon={<BellRing className="w-5 h-5" />}
        title="Roll call"
        subtitle={subtitle}
        action={isActive ? <Badge tone="green" dot>Live</Badge> : tally ? <Badge>Closed</Badge> : undefined}
      />

      {!loaded ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : error && !tally ? (
        <Alert tone="danger" action={<Button variant="secondary" onClick={() => void load()}>Try again</Button>}>{error}</Alert>
      ) : null}

      {c && (
        <p className="flex flex-wrap gap-1.5" data-tour="conductor-rollcall-tally" aria-label={`In bus ${c.IN_BUS}, coming ${c.COMING}, not coming ${c.NOT_COMING}, no reply ${c.NO_REPLY}`}>
          <Badge tone="green"><CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> In bus <span className="tabular-nums">{c.IN_BUS}</span></Badge>
          <Badge tone="amber"><Footprints aria-hidden className="w-3.5 h-3.5" /> Coming <span className="tabular-nums">{c.COMING}</span></Badge>
          <Badge><XCircle aria-hidden className="w-3.5 h-3.5" /> Not coming <span className="tabular-nums">{c.NOT_COMING}</span></Badge>
          <Badge tone="red"><HelpCircle aria-hidden className="w-3.5 h-3.5" /> No reply <span className="tabular-nums">{c.NO_REPLY}</span></Badge>
        </p>
      )}

      {tally?.headcountWarning && (
        <Alert tone="danger" title="Head count is lower than the answers">
          Cameras counted {tally.headcountWarning.people} people at {clock(tally.headcountWarning.countedAt)}, but {tally.headcountWarning.inBus} said
          &ldquo;I&apos;m in the bus&rdquo;. Check who is really on board.
        </Alert>
      )}
      {tally && tally.farAway.length > 0 && (
        <Alert tone="warning" title={`Says in bus, far away (${tally.farAway.length})`}>
          <span className="inline-flex items-start gap-1.5">
            <MapPinOff aria-hidden className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0">
              {tally.farAway.map((r) => `${r.name}${r.distanceM != null ? ` (${r.distanceM} m)` : ""}`).join(", ")}
            </span>
          </span>
        </Alert>
      )}
      {tally && tally.notCheckedIn.length > 0 && (
        <Alert tone="info" title={`Says in bus, not checked in (${tally.notCheckedIn.length})`}>
          {tally.notCheckedIn.map((r) => r.name).join(", ")}
        </Alert>
      )}

      {tally && (
        <div className="space-y-2" data-tour="conductor-rollcall-lists">
          {BUCKETS.map((b) => {
            const rows = tally.buckets[b.key] || [];
            if (!rows.length) return null;
            return (
              <details key={b.key} className="rounded-xl border border-border group" open={isActive && (b.key === "NO_REPLY" || b.key === "COMING")}>
                <summary className="flex items-center gap-2 min-h-11 px-3 cursor-pointer select-none rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Badge tone={b.tone}>{b.icon} {b.label}</Badge>
                  <span className="text-sm font-semibold tabular-nums">{rows.length}</span>
                </summary>
                <ul className="px-3 pb-3 space-y-1.5">
                  {rows.map((r) => (
                    <li key={r.studentId} className="flex items-center gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{r.name}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {[
                            r.source === "BUS_CAMERA" ? "Face scan on the bus" : null,
                            b.key === "COMING" ? etaText(r.etaAt, now) : null,
                            b.key === "IN_BUS" && r.locationOk === false ? `Far away${r.distanceM != null ? ` (${r.distanceM} m)` : ""}` : null,
                            b.key === "IN_BUS" && r.locationOk === true ? "Near the bus" : null,
                            b.key !== "NO_REPLY" && r.answeredAt && r.source !== "BUS_CAMERA" ? `Answered ${clock(r.answeredAt)}` : null,
                            !r.checkedIn && b.key !== "NOT_COMING" ? "Not checked in" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || (b.key === "NO_REPLY" ? "No answer yet" : "")}
                        </p>
                      </div>
                      {b.key === "COMING" && <Clock aria-hidden className="w-4 h-4 text-warning shrink-0" />}
                      {r.phone && b.key !== "NOT_COMING" && (
                        <a href={`tel:${r.phone}`} aria-label={`Call ${r.name}`} title={`Call ${r.name}`} className={linkButton({ variant: "secondary", className: "w-11 px-0 shrink-0" })}>
                          <Phone aria-hidden className="w-4 h-4 text-success" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
          {tally.counts.total === 0 && (
            <p className="text-sm text-muted-foreground inline-flex items-center gap-1.5">
              <Users aria-hidden className="w-4 h-4" /> Nobody was on the list for this run.
            </p>
          )}
        </div>
      )}

      {!readOnly && loaded && (
        <div className="flex flex-wrap gap-2" data-tour="conductor-rollcall-actions">
          {!isActive ? (
            <Button className="flex-1" loading={busy === "start"} disabled={!!busy} onClick={() => act("start")}>
              <BellRing aria-hidden className="w-4 h-4" /> {tally ? "Start a new roll call" : "Start roll call"}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                className="flex-1"
                loading={busy === "remind"}
                disabled={!!busy || !tally?.rollCall.canRemind}
                title={tally?.rollCall.canRemind ? undefined : "The reminder was already sent"}
                onClick={() => act("remind")}
              >
                <BellRing aria-hidden className="w-4 h-4" /> {tally?.rollCall.canRemind ? `Remind ${(c?.NO_REPLY ?? 0) + (c?.COMING ?? 0)}` : "Reminder sent"}
              </Button>
              <Button variant="secondary" className="flex-1" loading={busy === "close"} disabled={!!busy} onClick={() => act("close")}>
                <Square aria-hidden className="w-4 h-4" /> Close
              </Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

export default RollCallCard;
