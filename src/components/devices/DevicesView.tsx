"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { BusFront, Cable, Cpu, MonitorSmartphone, PlayCircle, RefreshCw, ScanLine, Trash2, Wifi, WifiOff } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, IconButton, LinkButton, PageHeader, Select, Sheet, Skeleton, useConfirm, useToast } from "@/components/ui";
import { SERIAL_HELP, serialSupport, type SerialSupport } from "@/lib/device-setup/web-serial";
import { NOT_CONFIGURED_TEXT } from "@/lib/bus-display/shared/api-types";
import type { DeviceBusRow, DevicesResponse } from "@/lib/devices/api-types";
import { busLabel, displayBadge, setUpLine } from "@/components/engineer/bus-displays/display-status";
import { LOAD_FAILED_TEXT, loadDevices, removeDisplay, removeReader } from "./api";
import { DisplayCheckSheet } from "./DisplayCheckSheet";
import { DisplaySetupSheet } from "./DisplaySetupSheet";
import { WiringGuide as DisplayWiringGuide } from "./DisplayWiringGuide";
import { WiringGuide as ReaderWiringGuide } from "./ReaderWiringGuide";
import { SetupVideo } from "./SetupVideo";

type Target = { busId: number; busNumber: number };
type GuideSheet = "reader-guide" | "reader-video" | "display-guide" | "display-video" | null;

export interface BusActions {
  busyId: string | null;
  onRemoveReader: (row: DeviceBusRow) => void;
  onSetUpDisplay: (row: DeviceBusRow) => void;
  onCheckDisplay: (row: DeviceBusRow) => void;
  onRemoveDisplay: (row: DeviceBusRow) => void;
}

function ReaderBadge({ row }: { row: DeviceBusRow }) {
  const r = row.reader;
  if (!r) return <Badge>Not installed</Badge>;
  return r.online ? (
    <Badge tone="green">
      <Wifi aria-hidden className="w-3.5 h-3.5" /> Online
    </Badge>
  ) : (
    <Badge tone="amber">
      <WifiOff aria-hidden className="w-3.5 h-3.5" /> Offline
    </Badge>
  );
}

function DeviceSection({ icon, title, badge, meta, children }: { icon: React.ReactNode; title: string; badge: React.ReactNode; meta: string | null; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border p-3 space-y-2 min-w-0">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <p className="flex items-center gap-2 text-sm font-semibold text-foreground min-w-0">
          <span aria-hidden className="text-primary shrink-0">
            {icon}
          </span>
          <span className="truncate">{title}</span>
        </p>
        {badge}
      </div>
      {meta && <p className="text-xs text-muted-foreground break-words">{meta}</p>}
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

const readerMeta = (row: DeviceBusRow) => {
  const r = row.reader;
  if (!r) return null;
  const day = r.setUpAt ? new Date(r.setUpAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : null;
  return [r.deviceId, `key v${r.keyVersion}`, r.firmwareVersion ? `firmware ${r.firmwareVersion}` : null, day ? `set up ${day}${r.setUpBy ? ` by ${r.setUpBy}` : ""}` : null].filter(Boolean).join(" · ");
};

/** One bus: its RFID reader and door display with the setup actions. Render test: src/test/developer-devices-view.test.tsx. */
export function DeviceBusCard({ row, now, busyId, onRemoveReader, onSetUpDisplay, onCheckDisplay, onRemoveDisplay }: { row: DeviceBusRow; now: number } & BusActions) {
  const bus = busLabel(row.busNumber);
  const reader = row.reader;
  const display = row.display;
  const displayActive = display?.status === "ACTIVE";
  const badge = displayBadge(display, now);
  return (
    <Card className="space-y-3 h-full min-w-0">
      <div className="min-w-0">
        <p className="text-base font-semibold text-foreground">{bus}</p>
        <p className="text-xs text-muted-foreground font-mono truncate">{row.registrationNo || "Registration not set"}</p>
      </div>
      <DeviceSection icon={<Cpu className="w-4 h-4" />} title="RFID reader" badge={<ReaderBadge row={row} />} meta={readerMeta(row)}>
        <LinkButton href={`/developer/devices/rfid/${row.busId}`} variant={reader ? "secondary" : "primary"} aria-label={`${reader ? "Set up again" : "Set up reader"}, ${bus}`}>
          {reader ? "Set up again" : "Set up reader"}
        </LinkButton>
        {reader && (
          <Button variant="ghost" className="text-danger" loading={busyId === reader.id} onClick={() => onRemoveReader(row)} aria-label={`Remove reader, ${bus}`}>
            <Trash2 aria-hidden className="w-4 h-4" /> Remove reader
          </Button>
        )}
      </DeviceSection>
      <DeviceSection
        icon={<MonitorSmartphone className="w-4 h-4" />}
        title="Door display"
        badge={<Badge tone={badge.tone}>{badge.label === "Not set up" ? "Not installed" : badge.label}</Badge>}
        meta={display ? setUpLine(display) : null}
      >
        <Button variant={displayActive ? "secondary" : "primary"} onClick={() => onSetUpDisplay(row)} aria-label={`${displayActive ? "Set up again" : "Set up display"}, ${bus}`}>
          {displayActive ? "Set up again" : "Set up display"}
        </Button>
        {displayActive && (
          <Button variant="secondary" onClick={() => onCheckDisplay(row)} aria-label={`Check display, ${bus}`}>
            <ScanLine aria-hidden className="w-4 h-4" /> Check display
          </Button>
        )}
        {displayActive && display && (
          <Button variant="ghost" className="text-danger" loading={busyId === display.id} onClick={() => onRemoveDisplay(row)} aria-label={`Remove display, ${bus}`}>
            <Trash2 aria-hidden className="w-4 h-4" /> Remove display
          </Button>
        )}
      </DeviceSection>
    </Card>
  );
}

/**
 * /developer/devices: pick a campus, then install, set up again, check or remove each bus's ESP32 RFID reader and
 * door display over USB (GET /api/developer/devices). The transport engineer switches them on (docs/DEVICE_SETUP_SPLIT.md).
 */
export function DevicesView({ initialCampusId = null }: { initialCampusId?: string | null }) {
  const [campusId, setCampusId] = useState<string | null>(initialCampusId);
  const [data, setData] = useState<DevicesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [support, setSupport] = useState<SerialSupport | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [setupFor, setSetupFor] = useState<Target | null>(null);
  const [checkFor, setCheckFor] = useState<Target | null>(null);
  const [sheet, setSheet] = useState<GuideSheet>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const toast = useToast();
  const confirmDialog = useConfirm();
  // Campus the list on screen belongs to (the server picks the first campus when none is chosen).
  const shown = useRef<string | null | undefined>(undefined);

  const load = useCallback(async (id: string | null) => {
    setLoading(true);
    try {
      const next = await loadDevices({ campusId: id });
      shown.current = next.campusId;
      setData(next);
      setLoadError(null);
      if (next.campusId !== id) setCampusId(next.campusId);
    } catch (e) {
      setLoadError(e instanceof Error && e.message ? e.message : LOAD_FAILED_TEXT);
    } finally {
      setNow(Date.now());
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setSupport(serialSupport());
  }, []);
  useEffect(() => {
    if (shown.current !== undefined && shown.current === campusId) return;
    void load(campusId);
  }, [campusId, load]);

  const pickCampus = (id: string) => {
    setCampusId(id || null);
    try {
      const url = new URL(window.location.href);
      if (id) url.searchParams.set("campusId", id);
      else url.searchParams.delete("campusId");
      window.history.replaceState(null, "", url.toString());
    } catch {
      // ignore
    }
  };

  const removeWith = async (id: string, title: string, message: string, confirmLabel: string, run: () => Promise<void>, done: string) => {
    const ok = await confirmDialog({ title, message, confirmLabel, destructive: true });
    if (!ok) return;
    setBusyId(id);
    try {
      await run();
      toast(done, { tone: "success" });
      await load(campusId);
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Could not remove it. Try again.", { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  const actions: BusActions = {
    busyId,
    onRemoveReader: (row) => {
      if (!row.reader) return;
      const id = row.reader.id;
      void removeWith(
        id,
        `Remove ${busLabel(row.busNumber)}'s reader?`,
        "Its key stops working now. Taps on it mark nobody until a reader is set up again.",
        "Remove reader",
        () => removeReader(id),
        `${busLabel(row.busNumber)}'s reader was removed.`
      );
    },
    onSetUpDisplay: (row) => {
      if (data && !data.ready.displays) {
        toast(NOT_CONFIGURED_TEXT, { tone: "error" });
        return;
      }
      setSetupFor({ busId: row.busId, busNumber: row.busNumber });
    },
    onCheckDisplay: (row) => setCheckFor({ busId: row.busId, busNumber: row.busNumber }),
    onRemoveDisplay: (row) => {
      if (!row.display) return;
      const id = row.display.id;
      void removeWith(
        id,
        `Remove ${busLabel(row.busNumber)}'s door display?`,
        "Its codes stop working at once. Students use the other boarding checks until a display is set up again.",
        "Remove display",
        () => removeDisplay(id),
        `${busLabel(row.busNumber)}'s door display was removed.`
      );
    },
  };

  const closeSheet = (changed: boolean, clear: () => void) => {
    clear();
    if (changed) void load(campusId);
  };

  const buses = data?.buses ?? [];
  const campuses = data?.campuses ?? [];

  return (
    <div className="space-y-4 sm:space-y-6 max-w-6xl mx-auto min-w-0">
      <PageHeader
        title="Bus devices"
        description="Install each bus's RFID card reader and door display over USB. The transport engineer switches them on."
        actions={<IconButton label="Refresh" icon={<RefreshCw className="w-4 h-4" />} variant="secondary" onClick={() => void load(campusId)} />}
      />

      {data && !data.ready.readers && (
        <Alert tone="warning" title="Database update needed">
          The database does not have the RFID reader update yet (migration 20270203_rfid_reader_setup.sql). Readers can be wired, but setups cannot finish until it is applied.
        </Alert>
      )}
      {data && !data.ready.displays && (
        <Alert tone="warning" title="Door displays not ready">
          {NOT_CONFIGURED_TEXT}
        </Alert>
      )}
      {support && support !== "ok" && <Alert tone="info">{SERIAL_HELP[support]}</Alert>}

      <Card className="space-y-3">
        <div className="flex items-start gap-3 min-w-0">
          <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary flex items-center justify-center">
            <Cable className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Wiring guides</h2>
            <p className="text-sm text-muted-foreground">The parts, each wire pin by pin, and the checks before you plug a board in.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setSheet("reader-guide")}>
            RFID reader wiring
          </Button>
          {data?.readerVideo && (
            <Button variant="secondary" onClick={() => setSheet("reader-video")}>
              <PlayCircle aria-hidden className="w-4 h-4" /> RFID reader video
            </Button>
          )}
          <Button variant="secondary" onClick={() => setSheet("display-guide")}>
            Door display wiring
          </Button>
          {data?.displayVideo && (
            <Button variant="secondary" onClick={() => setSheet("display-video")}>
              <PlayCircle aria-hidden className="w-4 h-4" /> Door display video
            </Button>
          )}
        </div>
      </Card>

      <section aria-labelledby="devices-buses" aria-busy={loading || undefined} className="space-y-3 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 min-w-0">
          <h2 id="devices-buses" className="text-base font-semibold text-foreground">
            Buses
          </h2>
          {campuses.length > 0 && (
            <Field label="Campus" className="w-full sm:max-w-xs">
              <Select value={campusId ?? ""} onChange={(e) => pickCampus(e.target.value)}>
                {campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>

        {loadError && (
          <Alert
            tone="danger"
            title={loadError}
            action={
              <Button variant="secondary" onClick={() => void load(campusId)} loading={loading}>
                Try again
              </Button>
            }
          />
        )}

        {!data && loading ? (
          <div className="space-y-2">
            <Skeleton className="h-48 rounded-2xl" />
            <Skeleton className="h-48 rounded-2xl" />
          </div>
        ) : data && campuses.length === 0 ? (
          <Card>
            <EmptyState icon={<BusFront className="w-5 h-5" />} title="No campuses yet">
              A super admin creates campuses first.
            </EmptyState>
          </Card>
        ) : data && buses.length === 0 ? (
          <Card>
            <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses on this campus">
              The campus transport admin adds its buses first.
            </EmptyState>
          </Card>
        ) : data ? (
          <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {buses.map((row) => (
              <li key={row.busId} className="min-w-0">
                <DeviceBusCard row={row} now={now} {...actions} />
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      {setupFor && <DisplaySetupSheet target={setupFor} firmware={data?.displayFirmware ?? null} onClose={(changed) => closeSheet(changed, () => setSetupFor(null))} />}
      {checkFor && <DisplayCheckSheet target={checkFor} onClose={(changed) => closeSheet(changed, () => setCheckFor(null))} />}

      <Sheet open={sheet === "reader-guide"} onClose={() => setSheet(null)} title="RFID reader wiring" className="sm:max-w-2xl">
        <ReaderWiringGuide />
      </Sheet>
      <Sheet open={sheet === "display-guide"} onClose={() => setSheet(null)} title="Door display wiring" className="sm:max-w-2xl">
        <DisplayWiringGuide />
      </Sheet>
      <Sheet open={sheet === "reader-video" && Boolean(data?.readerVideo)} onClose={() => setSheet(null)} title="RFID reader video" className="sm:max-w-2xl">
        {data?.readerVideo && <SetupVideo video={data.readerVideo} />}
      </Sheet>
      <Sheet open={sheet === "display-video" && Boolean(data?.displayVideo)} onClose={() => setSheet(null)} title="Door display video" className="sm:max-w-2xl">
        {data?.displayVideo && <SetupVideo video={{ ...data.displayVideo, title: "Door display wiring" }} />}
      </Sheet>
    </div>
  );
}
