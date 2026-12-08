"use client";

import React, { useState } from "react";
import { Film } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUS_RECORDINGS_TOUR_ID, tmBusRecordingsTourSteps } from "@/lib/tours/transport-manager";

interface Recording {
  channel: string;
  startS: number;
  endS: number;
  sizeMb: number;
  alarm: boolean;
}

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const hhmm = (s: number) => {
  const t = ((s % 86400) + 86400) % 86400;
  return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}`;
};

/** Which hours of a day each camera recorded, read from the recorder's own disk via Lagaam. */
export function BusRecordingsTab({ detail }: { detail: BusMonitorDetail }) {
  const [date, setDate] = useState(todayIst());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<Recording[] | null>(null);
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
        subtitle="Video stored on the bus recorder's disk. The bus must be switched on to search it."
      />
      {!detail.mdvr ? (
        <EmptyState icon={<Film className="w-5 h-5" />} title="No recorder linked">
          Link this bus&apos;s recorder on the bus monitor page first.
        </EmptyState>
      ) : (
        <div className="space-y-3">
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
          {Array.from(byChannel.entries()).map(([ch, list]) => (
            <div key={ch} className="space-y-1.5 min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">
                {ch} · {names.get(ch) ?? ch}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {list.map((r, i) => (
                  <Badge key={`${r.startS}-${i}`} tone={r.alarm ? "amber" : "neutral"}>
                    {hhmm(r.startS)}–{hhmm(r.endS)} · {r.sizeMb} MB{r.alarm ? " · alarm" : ""}
                  </Badge>
                ))}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Times are IST. Playing recorded video in CampusFleet comes next; for now play it in Lagaam.</p>
        </div>
      )}
    </Card>
  );
}
