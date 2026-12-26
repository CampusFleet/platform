"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BusFront, RefreshCw } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, IconButton, PageHeader, Skeleton, Switch, useToast } from "@/components/ui";
import type { BusDisplayRow, BusDisplaysResponse } from "@/lib/bus-display/shared/api-types";
import type { DeviceSwitchResponse } from "@/lib/rfid-reader/shared/api-types";
import { switchDevice } from "@/components/engineer/rfid/api";
import { LOAD_FAILED_TEXT, loadBusDisplays } from "./api";
import { busLabel, clockOffText, engineerDisplayBadge, timeAgo } from "./display-status";

/** The list after a switch: each bus's `on` from the saved setting (empty list = every bus). */
export function withDoorState(data: BusDisplaysResponse, state: DeviceSwitchResponse["door"]): BusDisplaysResponse {
  const covers = (busId: number) => state.on && (state.busIds.length === 0 || state.busIds.includes(busId));
  return { ...data, door: { on: state.on, allBuses: state.busIds.length === 0 }, buses: data.buses.map((b) => ({ ...b, on: covers(b.busId) })) };
}

const isInstalled = (row: BusDisplayRow) => row.installed ?? row.display?.status === "ACTIVE";

/** "All buses" switch for the door display. Off while nothing is installed and the setting is off. */
export function AllDisplaysSwitch({ buses, door, busy, onSwitch }: { buses: BusDisplayRow[]; door: { on: boolean; allBuses: boolean }; busy: boolean; onSwitch: (on: boolean) => void }) {
  const installed = buses.filter(isInstalled).length;
  const live = buses.filter((b) => isInstalled(b) && b.on).length;
  const description =
    installed === 0 ? "No bus has a door display yet. The developer installs them." : `The door display check runs on ${live} of ${installed} ${installed === 1 ? "bus" : "buses"} with a display.`;
  return (
    <Card>
      <Switch label="Door display on all buses" description={description} checked={door.on && door.allBuses} disabled={busy || (installed === 0 && !door.on)} onChange={onSwitch} />
    </Card>
  );
}

/** Buses with their door display status and switch. Render test: src/test/bus-display-view-render.test.tsx. */
export function BusDisplayList({ buses, now, busyBus, onSwitch }: { buses: BusDisplayRow[]; now: number; busyBus: number | null; onSwitch: (row: BusDisplayRow, on: boolean) => void }) {
  return (
    <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      {buses.map((row) => {
        const badge = engineerDisplayBadge(row.display, now);
        const installed = isInstalled(row);
        const live = installed && Boolean(row.on);
        const d = row.display;
        return (
          <li key={row.busId}>
            <Card className="space-y-3 h-full">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-foreground">{busLabel(row.busNumber)}</p>
                  <p className="text-xs text-muted-foreground truncate">{row.registrationNo || "Registration not set"}</p>
                </div>
                <div className="flex flex-wrap justify-end gap-1">
                  <Badge tone={badge.tone}>{badge.label}</Badge>
                  {installed && (live ? <Badge tone="brand">Checking students</Badge> : <Badge tone="neutral">Switched off</Badge>)}
                </div>
              </div>
              {installed && d ? (
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Last student scan</dt>
                  <dd className="text-foreground">{timeAgo(d.lastScanAt, now) ?? "None yet"}</dd>
                  <dt className="text-muted-foreground">Firmware</dt>
                  <dd className="text-foreground">{d.firmwareVersion || "Not reported"}</dd>
                  <dt className="text-muted-foreground">Clock checked</dt>
                  <dd className="text-foreground">{timeAgo(d.lastCheckedAt, now) ? `${timeAgo(d.lastCheckedAt, now)} · ${clockOffText(d.clockOffsetMs)}` : "Not checked yet"}</dd>
                </dl>
              ) : (
                <p className="text-sm text-muted-foreground">No door display installed. The developer sets it up.</p>
              )}
              {badge.label === "Clock check due" && <p className="text-xs text-warning">Ask the developer to check this display&apos;s clock.</p>}
              <Switch
                label="Door display on"
                description={installed ? undefined : "Needs an installed display."}
                checked={live}
                disabled={busyBus !== null || !installed}
                onChange={(on) => onSwitch(row, on)}
                className="border-t border-border pt-2"
              />
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Engineer: switch each bus's ESP32 door display on or off and see its status (GET /api/engineer/bus-displays,
 * PATCH /api/engineer/devices/switch). Installing, checking and removing displays is the developer's (/developer/devices).
 */
export function BusDisplaysView() {
  const [data, setData] = useState<BusDisplaysResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busyBus, setBusyBus] = useState<number | null>(null);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await loadBusDisplays());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error && e.message ? e.message : LOAD_FAILED_TEXT);
    } finally {
      setNow(Date.now());
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const run = async (busId: number, body: Parameters<typeof switchDevice>[0], done: string) => {
    setBusyBus(busId);
    try {
      const state = await switchDevice(body);
      setData((d) => (d ? withDoorState(d, state.door) : d));
      toast(done, { tone: "success" });
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Could not save the setting. Try again.", { tone: "error" });
    } finally {
      setBusyBus(null);
    }
  };

  const buses = data?.buses ?? [];
  const door = data?.door ?? { on: false, allBuses: true };
  return (
    <div className="space-y-4 sm:space-y-6 min-w-0 max-w-6xl mx-auto">
      <PageHeader
        title="Bus door displays"
        description="Switch each bus's door display on or off and see its status."
        actions={<IconButton label="Refresh" icon={<RefreshCw className="w-4 h-4" />} variant="secondary" onClick={() => void load()} />}
      />
      <section aria-labelledby="bus-displays-list" aria-busy={loading || undefined} className="space-y-3 min-w-0">
        <h2 id="bus-displays-list" className="text-base font-semibold text-foreground">
          Buses
        </h2>
        {loadError && (
          <Alert
            tone="danger"
            title={loadError}
            action={
              <Button variant="secondary" onClick={() => void load()} loading={loading}>
                Try again
              </Button>
            }
          />
        )}
        {!data && loading ? (
          <div className="space-y-2">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
        ) : data && buses.length === 0 ? (
          <Card>
            <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses on your campus">
              Your campus is assigned when an administrator sets your role on Accounts and roles.
            </EmptyState>
          </Card>
        ) : data ? (
          <>
            {!door.on && <Alert tone="info">The door display check is off on every bus. Students use the other boarding checks.</Alert>}
            <AllDisplaysSwitch
              buses={buses}
              door={door}
              busy={busyBus !== null}
              onSwitch={(on) => void run(-1, { kind: "door", all: true, on }, on ? "Door display on for every bus with a display." : "Door display off for every bus.")}
            />
            <BusDisplayList
              buses={buses}
              now={now}
              busyBus={busyBus}
              onSwitch={(row, on) => void run(row.busId, { kind: "door", busId: row.busId, on }, `Door display ${on ? "on" : "off"} for ${busLabel(row.busNumber)}.`)}
            />
          </>
        ) : null}
      </section>
    </div>
  );
}
