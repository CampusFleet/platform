"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Cpu, RefreshCw, Wifi, WifiOff } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, IconButton, PageHeader, Segmented, Skeleton, Switch, useToast } from "@/components/ui";
import type { DeviceSwitchResponse, ReaderBusRow, ReadersResponse } from "@/lib/rfid-reader/shared/api-types";
import { fetchReaders, switchDevice } from "./api";
import { CardsPanel } from "./CardsPanel";

const ago = (iso: string | null, now = Date.now()) => {
  if (!iso) return "Never";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
};

/** The list after a switch: each bus's `on` from the saved setting (empty list = every bus). */
export function withRfidState(data: ReadersResponse, state: DeviceSwitchResponse["rfid"]): ReadersResponse {
  const covers = (busId: number) => state.on && (state.busIds.length === 0 || state.busIds.includes(busId));
  return {
    ...data,
    rfid: { on: state.on, allBuses: state.busIds.length === 0 },
    buses: data.buses.map((b) => ({ ...b, on: covers(b.busId), rfidOn: covers(b.busId) })),
  };
}

/** "All buses" switch: on = the setting covers every bus. Off while nothing is installed and the setting is off. */
export function AllReadersSwitch({ data, busy, onSwitch }: { data: Pick<ReadersResponse, "rfid" | "buses">; busy: boolean; onSwitch: (on: boolean) => void }) {
  const installed = data.buses.filter((b) => b.installed).length;
  const live = data.buses.filter((b) => b.installed && b.on).length;
  const allOn = data.rfid.on && data.rfid.allBuses;
  const description = installed === 0 ? "No bus has a reader yet. The developer installs them." : `RFID marks students on ${live} of ${installed} ${installed === 1 ? "bus" : "buses"} with a reader.`;
  return (
    <Card>
      <Switch label="RFID on all buses" description={description} checked={allOn} disabled={busy || (installed === 0 && !data.rfid.on)} onChange={onSwitch} />
    </Card>
  );
}

/** Bus readers: status and the per-bus switch. Render test: src/test/engineer-device-views-render.test.tsx. */
export function BusReaderList({ buses, busyBus, onSwitch, now }: { buses: ReaderBusRow[]; busyBus: number | null; onSwitch: (bus: ReaderBusRow, on: boolean) => void; now?: number }) {
  return (
    <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {buses.map((bus) => (
        <li key={bus.busId}>
          <BusReaderCard bus={bus} busy={busyBus !== null} onSwitch={(on) => onSwitch(bus, on)} now={now} />
        </li>
      ))}
    </ul>
  );
}

/** /engineer/rfid: switch each bus's RFID reader on or off, see its status, and give students their cards. */
export function RfidReadersView() {
  const params = useSearchParams();
  const [tab, setTab] = useState<"readers" | "cards">(params?.get("tab") === "cards" ? "cards" : "readers");
  const [data, setData] = useState<ReadersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyBus, setBusyBus] = useState<number | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    try {
      setData(await fetchReaders());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const apply = (state: DeviceSwitchResponse) => setData((d) => (d ? withRfidState(d, state.rfid) : d));

  const switchBus = async (bus: ReaderBusRow, on: boolean) => {
    setBusyBus(bus.busId);
    try {
      apply(await switchDevice({ kind: "rfid", busId: bus.busId, on }));
      toast(`RFID ${on ? "on" : "off"} for Bus ${bus.busNumber}.`, { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyBus(null);
    }
  };

  const switchAll = async (on: boolean) => {
    setBusyAll(true);
    try {
      apply(await switchDevice({ kind: "rfid", all: true, on }));
      toast(on ? "RFID on for every bus with a reader." : "RFID off for every bus.", { tone: "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyAll(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title="RFID readers and cards"
        description="Switch readers on, see their status, and give students their cards."
        actions={<IconButton label="Refresh" icon={<RefreshCw className="w-4 h-4" />} variant="secondary" onClick={() => void load()} />}
      />

      <Segmented<"readers" | "cards">
        label="RFID sections"
        value={tab}
        onChange={setTab}
        options={[
          { value: "readers", label: "Bus readers" },
          { value: "cards", label: "Student cards" },
        ]}
      />

      {error && (
        <Alert tone="danger" action={<Button variant="secondary" size="sm" onClick={() => void load()}>Try again</Button>}>
          {error}
        </Alert>
      )}

      {!data && !error ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : data && tab === "readers" ? (
        data.buses.length === 0 ? (
          <Card>
            <EmptyState icon={<Cpu className="w-6 h-6" />} title="No buses on your campus">
              Ask your transport admin to add the campus buses first.
            </EmptyState>
          </Card>
        ) : (
          <div className="space-y-3">
            {!data.rfid.on && <Alert tone="info">RFID is off on every bus. Taps on the readers mark nobody until you switch a bus on.</Alert>}
            <AllReadersSwitch data={data} busy={busyAll || busyBus !== null} onSwitch={(on) => void switchAll(on)} />
            <BusReaderList buses={data.buses} busyBus={busyAll ? -1 : busyBus} onSwitch={(bus, on) => void switchBus(bus, on)} />
          </div>
        )
      ) : data ? (
        <CardsPanel unknownCards={data.unknownCards} onChanged={() => void load()} />
      ) : null}
    </div>
  );
}

function BusReaderCard({ bus, busy, onSwitch, now }: { bus: ReaderBusRow; busy: boolean; onSwitch: (on: boolean) => void; now?: number }) {
  const r = bus.reader;
  const live = bus.installed && bus.on;
  return (
    <Card className="space-y-3 h-full">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <p className="text-base font-semibold text-foreground">Bus {bus.busNumber}</p>
          <p className="text-xs text-muted-foreground font-mono truncate">{bus.registrationNo || "Registration not set"}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1">
          {!r ? (
            <Badge>No reader</Badge>
          ) : r.online ? (
            <Badge tone="green">
              <Wifi aria-hidden className="w-3.5 h-3.5" /> Online
            </Badge>
          ) : (
            <Badge tone="amber">
              <WifiOff aria-hidden className="w-3.5 h-3.5" /> Offline
            </Badge>
          )}
          {r && (live ? <Badge tone="brand">Marking students</Badge> : <Badge tone="neutral">Switched off</Badge>)}
        </div>
      </div>

      {r ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Last report</dt>
          <dd className="text-foreground">{ago(r.lastSeenAt, now)}</dd>
          <dt className="text-muted-foreground">Firmware</dt>
          <dd className="text-foreground">{r.firmwareVersion || "Not reported"}</dd>
          <dt className="text-muted-foreground">Card reader</dt>
          <dd className="text-foreground">{r.health.readerOk === null ? "Not reported" : r.health.readerOk ? "Working" : "Not answering (tell the developer)"}</dd>
          <dt className="text-muted-foreground">Taps waiting</dt>
          <dd className="text-foreground">{r.health.queueDepth ?? "Not reported"}</dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">No reader installed. The developer sets it up.</p>
      )}

      <Switch
        label="RFID on"
        description={r ? undefined : "Needs an installed reader."}
        checked={live}
        disabled={busy || !bus.installed}
        onChange={onSwitch}
        className="border-t border-border pt-2"
      />
    </Card>
  );
}
