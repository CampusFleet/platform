"use client";

import React, { useState } from "react";
import { Film } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { Alert, Button, Card, CardHeader, EmptyState, Field, Input, cn } from "@/components/ui";
import { RecordingPlayer } from "./RecordingPlayer";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUS_RECORDINGS_TOUR_ID, tmBusRecordingsTourSteps } from "@/lib/tours/transport-manager";
import { guideHref } from "@/lib/guides/guide-href";

interface Recording {
  channel: string;
  startS: number;
  endS: number;
  sizeMb: number;
  alarm: boolean;
  playable?: boolean;
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const hhmm = (s: number) => {
  const t = ((s % 86400) + 86400) % 86400;
  return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}`;
};

/** Which hours of a day each camera recorded, read from the recorder's own disk via Lagaam. */
export function BusRecordingsTab({
  detail,
  initialDate,
  highlightAt,
}: {
  detail: BusMonitorDetail;
  initialDate?: string;
  highlightAt?: string;
}) {
  const [date, setDate] = useState(initialDate || todayIst());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Recording[] | null>(null);
  /** The recording being played (and the day it belongs to). */
  const [playing, setPlaying] = useState<(Recording & { date: string }) | null>(null);
  useAutoTour(TM_BUS_RECORDINGS_TOUR_ID, tmBusRecordingsTourSteps, Boolean(detail.mdvr));
  const names = new Map((detail.mdvr?.channels ?? []).map((c) => [c.id, c.name]));

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/recordings?date=${date}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load recordings.");
      setItems(d.recordings);
      setPlaying(null);
    } catch (e) {
      setError((e as Error).message);
      setItems(null);
    } finally {
      setLoading(false);
    }
  };

  const byChannel = new Map<string, Recording[]>();
  for (const r of items ?? []) byChannel.set(r.channel, [...(byChannel.get(r.channel) ?? []), r]);

  return (
    <Card data-tour="tm-bus-recordings">
      <CardHeader
        icon={<Film className="w-5 h-5" />}
        title="Recordings"
        subtitle="The bus must be on to search its video."
        info={{ text: "Video is stored on the bus recorder's own disk.", href: guideHref("transport_manager") }}
      />
      {!detail.mdvr ? (
        <EmptyState icon={<Film className="w-5 h-5" />} title="No recorder linked">
          Link this bus&apos;s recorder on the bus monitor page first.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {highlightAt && (
            <Alert tone="info" title={`Jump to around ${highlightAt} IST`}>
              Press Search below to list recordings from {date} and open the clip covering {highlightAt} IST.
            </Alert>
          )}
          <div className="flex items-end gap-2">
            <Field label="Day" className="flex-1 sm:flex-none sm:w-48">
              <Input data-tour="tm-bus-recordings-day" type="date" value={date} max={todayIst()} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Button data-tour="tm-bus-recordings-search" onClick={load} loading={loading} disabled={!date}>
              Search
            </Button>
          </div>
          {error && <Alert tone="danger" title="Could not search the recorder">{error}</Alert>}
          {items && items.length === 0 && (
            <EmptyState icon={<Film className="w-5 h-5" />} title="No video on the recorder for this day">
              The disk may have been overwritten, or the bus was off all day.
            </EmptyState>
          )}
          {playing && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-foreground">
                {playing.channel} · {names.get(playing.channel) ?? playing.channel} · {hhmm(playing.startS)}–{hhmm(playing.endS)}
              </p>
              <RecordingPlayer
                key={`${playing.date}-${playing.channel}-${playing.startS}`}
                busId={detail.bus.id}
                date={playing.date}
                channel={playing.channel}
                startS={playing.startS}
                endS={playing.endS}
                title={`Bus ${detail.bus.busNumber} ${playing.channel} recording from ${hhmm(playing.startS)}`}
              />
            </div>
          )}
          {Array.from(byChannel.entries()).map(([ch, list]) => (
            <div key={ch} className="space-y-1.5 min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">
                {ch} · {names.get(ch) ?? ch}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((r, i) => {
                  const on = playing?.channel === r.channel && playing.startS === r.startS;
                  return (
                    <button
                      key={`${r.startS}-${i}`}
                      type="button"
                      disabled={r.playable === false}
                      aria-pressed={on}
                      onClick={() => setPlaying({ ...r, date })}
                      className={cn(
                        "min-h-11 px-3 rounded-xl border text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                        on ? "bg-primary text-primary-foreground border-primary" : r.alarm ? "bg-warning-soft border-warning/40 text-foreground hover:border-primary" : "bg-card border-border text-foreground hover:border-primary"
                      )}
                    >
                      {hhmm(r.startS)}–{hhmm(r.endS)}
                      <span className={cn("ml-1.5 text-xs", on ? "text-primary-foreground/80" : "text-muted-foreground")}>
                        {r.sizeMb} MB{r.alarm ? " · alarm" : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Tap a time to play it. Times are IST. Recordings come from the bus over 4G, so they can pause to load; the bus must stay switched on.
          </p>
        </div>
      )}
    </Card>
  );
}
