"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Cpu, KeyRound, RefreshCw, Trash2, Wifi, WifiOff } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, IconButton, LinkButton, PageHeader, Segmented, Skeleton, useConfirm, useToast } from "@/components/ui";
import { SERIAL_HELP, serialSupport, type SerialSupport } from "@/lib/device-setup/web-serial";
import type { ReaderBusRow, ReadersResponse } from "@/lib/rfid-reader/shared/api-types";
import { fetchReaders, removeReaderCall } from "./api";
import { CardsPanel } from "./CardsPanel";
import { SetupVideo } from "./SetupVideo";

const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });
};

/** /engineer/rfid: every bus's RFID reader (set up over USB) and the students' cards. */
export function RfidReadersView() {
  const params = useSearchParams();
  const [tab, setTab] = useState<"readers" | "cards">(params?.get("tab") === "cards" ? "cards" : "readers");
  const [data, setData] = useState<ReadersResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [support, setSupport] = useState<SerialSupport | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      setData(await fetchReaders());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    setSupport(serialSupport());
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const remove = async (bus: ReaderBusRow) => {
    if (!bus.reader) return;
    const ok = await confirm({
      title: `Remove Bus ${bus.busNumber}'s reader?`,
      message: "Its key stops working now. Taps on it mark nobody until a reader is set up again.",
      confirmLabel: "Remove reader",
      destructive: true,
    });
    if (!ok) return;
    try {
      await removeReaderCall(bus.reader.id);
      toast(`Bus ${bus.busNumber}'s reader removed.`, { tone: "success" });
      await load();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  const onCount = data?.buses.filter((b) => b.rfidOn).length ?? 0;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <PageHeader
        title="RFID readers and cards"
        description="Set up each bus's card reader over USB, then give students their cards."
        actions={<IconButton label="Refresh" icon={<RefreshCw className="w-4 h-4" />} variant="secondary" onClick={() => void load()} />}
      />

      {data && !data.ready && (
        <Alert tone="warning" title="Database update needed">
          The database does not have the RFID reader update yet (migration 20270203_rfid_reader_setup.sql). Readers can be wired, but setups cannot finish until the developer applies it.
        </Alert>
      )}
      {data && !data.rfid.on && (
        <Alert
          tone="warning"
          title="RFID smart card is off"
          action={
            <Link href="/engineer/transit" className="inline-flex items-center h-11 px-3 rounded-xl bg-card border border-border text-sm font-semibold text-foreground hover:bg-subtle">
              Open Transit settings
            </Link>
          }
        >
          You can set up readers and give cards now. Taps mark students on board once RFID is on in Transit settings.
        </Alert>
      )}
      {data && data.rfid.on && !data.rfid.allBuses && (
        <Alert tone="info" title={`RFID is on for ${onCount} of ${data.buses.length} buses`}>
          Readers on the other buses read cards but mark nobody. Change the buses in{" "}
          <Link href="/engineer/transit" className="font-semibold underline underline-offset-2">
            Transit settings
          </Link>
          .
        </Alert>
      )}
      {support && support !== "ok" && <Alert tone="info">{SERIAL_HELP[support]}</Alert>}

      {data?.video && <SetupVideo video={data.video} compact />}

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
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {data.buses.map((bus) => (
              <li key={bus.busId}>
                <BusReaderCard bus={bus} onRemove={() => void remove(bus)} />
              </li>
            ))}
          </ul>
        )
      ) : data ? (
        <CardsPanel unknownCards={data.unknownCards} onChanged={() => void load()} />
      ) : null}
    </div>
  );
}

function BusReaderCard({ bus, onRemove }: { bus: ReaderBusRow; onRemove: () => void }) {
  const r = bus.reader;
  const status = !r ? (
    <Badge>Not set up</Badge>
  ) : r.online ? (
    <Badge tone="green">
      <Wifi aria-hidden className="w-3.5 h-3.5" /> Online
    </Badge>
  ) : (
    <Badge tone="amber">
      <WifiOff aria-hidden className="w-3.5 h-3.5" /> Offline
    </Badge>
  );
  return (
    <Card className="space-y-3 h-full">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <p className="text-base font-semibold text-foreground">Bus {bus.busNumber}</p>
          <p className="text-xs text-muted-foreground font-mono truncate">{bus.registrationNo || "Registration not set"}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          {status}
          {!bus.rfidOn && <Badge tone="neutral">RFID off for this bus</Badge>}
        </div>
      </div>
      {r ? (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Reader</dt>
          <dd className="font-mono text-foreground break-all">{r.deviceId}</dd>
          <dt className="text-muted-foreground">Last report</dt>
          <dd className="text-foreground">{ago(r.lastSeenAt)}</dd>
          <dt className="text-muted-foreground">Firmware</dt>
          <dd className="text-foreground">{r.firmwareVersion || "Not reported"}</dd>
          <dt className="text-muted-foreground">Card reader</dt>
          <dd className="text-foreground">{r.health.readerOk === null ? "Not reported" : r.health.readerOk ? "Working" : "Not answering (check the wires)"}</dd>
          {r.health.queueDepth ? (
            <>
              <dt className="text-muted-foreground">Taps waiting</dt>
              <dd className="text-foreground">{r.health.queueDepth}</dd>
            </>
          ) : null}
          <dt className="text-muted-foreground">Key</dt>
          <dd className="text-foreground">
            <span className="inline-flex items-center gap-1">
              <KeyRound aria-hidden className="w-3.5 h-3.5" /> version {r.keyVersion}
            </span>
          </dd>
          <dt className="text-muted-foreground">Set up</dt>
          <dd className="text-foreground">
            {r.setUpAt ? new Date(r.setUpAt).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "Not set"}
            {r.setUpBy ? ` by ${r.setUpBy}` : ""}
          </dd>
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">Wire an ESP32 and an RC522 card reader, plug it into this device by USB, and set it up here.</p>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <LinkButton href={`/engineer/rfid/setup/${bus.busId}`} variant={r ? "secondary" : "primary"}>
          {r ? "Set up again" : "Set up reader"}
        </LinkButton>
        {r && <IconButton label={`Remove Bus ${bus.busNumber}'s reader`} icon={<Trash2 className="w-4 h-4" />} variant="secondary" className="text-danger" onClick={onRemove} />}
      </div>
    </Card>
  );
}
