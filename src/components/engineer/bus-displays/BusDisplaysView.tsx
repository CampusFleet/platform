"use client";
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BusFront, Cable, PlayCircle, ScanLine, Trash2 } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, PageHeader, Sheet, Skeleton, useConfirm, useToast } from "@/components/ui";
import { NOT_CONFIGURED_TEXT, type BusDisplayRow, type BusDisplaysResponse, type WiringVideo } from "@/lib/bus-display/shared/api-types";
import { LOAD_FAILED_TEXT, loadBusDisplays, removeBusDisplay } from "./api";
import { busLabel, checkedLine, displayBadge, setUpLine } from "./display-status";
import { DisplayCheckSheet } from "./DisplayCheckSheet";
import { DisplaySetupSheet } from "./DisplaySetupSheet";
import { WiringGuide } from "./WiringGuide";

type Target = { busId: number; busNumber: number };

interface ListActions {
  removingId: string | null;
  onSetUp: (row: BusDisplayRow) => void;
  onCheck: (row: BusDisplayRow) => void;
  onRemove: (row: BusDisplayRow) => void;
}

function RowActions({ row, removingId, onSetUp, onCheck, onRemove }: { row: BusDisplayRow } & ListActions) {
  const active = row.display?.status === "ACTIVE";
  const bus = busLabel(row.busNumber);
  return (
    <div className="flex flex-wrap gap-2 sm:justify-end">
      {active && (
        <Button onClick={() => onCheck(row)} aria-label={`Check display, ${bus}`}>
          <ScanLine aria-hidden className="w-4 h-4" /> Check display
        </Button>
      )}
      <Button variant={active ? "secondary" : "primary"} onClick={() => onSetUp(row)} aria-label={`${active ? "Set up again" : "Set up display"}, ${bus}`}>
        {active ? "Set up again" : "Set up display"}
      </Button>
      {active && (
        <Button variant="ghost" className="text-danger" onClick={() => onRemove(row)} loading={removingId !== null && removingId === row.display?.id} aria-label={`Remove, ${bus}`}>
          <Trash2 aria-hidden className="w-4 h-4" /> Remove
        </Button>
      )}
    </div>
  );
}

function DisplayMeta({ row, now }: { row: BusDisplayRow; now: number }) {
  if (!row.display) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground min-w-0">
      <p>{setUpLine(row.display)}</p>
      {row.display.status === "ACTIVE" && <p>{checkedLine(row.display, now)}</p>}
    </div>
  );
}

/** Buses with their door display: cards on phones, a table from `sm`. Render test: src/test/bus-display-view-render.test.tsx. */
export function BusDisplayList({ buses, now, ...actions }: { buses: BusDisplayRow[]; now: number } & ListActions) {
  return (
    <>
      <ul className="sm:hidden space-y-2">
        {buses.map((row) => {
          const badge = displayBadge(row.display, now);
          return (
            <li key={row.busId} className="rounded-2xl bg-card border border-border shadow-sm p-4 space-y-3 min-w-0">
              <div className="flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <p className="text-base font-semibold text-foreground">{busLabel(row.busNumber)}</p>
                  <p className="text-xs text-muted-foreground truncate">{row.registrationNo || "Registration not set"}</p>
                </div>
                <Badge tone={badge.tone}>{badge.label}</Badge>
              </div>
              {row.display && <DisplayMeta row={row} now={now} />}
              <RowActions row={row} {...actions} />
            </li>
          );
        })}
      </ul>
      <div className="hidden sm:block rounded-2xl bg-card border border-border shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="text-xs text-muted-foreground bg-subtle">
            <tr>
              <th scope="col" className="py-2.5 px-4 font-medium">
                Bus
              </th>
              <th scope="col" className="py-2.5 px-3 font-medium">
                Status
              </th>
              <th scope="col" className="py-2.5 px-3 font-medium">
                Door display
              </th>
              <th scope="col" className="py-2.5 px-4">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {buses.map((row) => {
              const badge = displayBadge(row.display, now);
              return (
                <tr key={row.busId}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-foreground whitespace-nowrap">{busLabel(row.busNumber)}</div>
                    <div className="text-xs text-muted-foreground">{row.registrationNo || "Registration not set"}</div>
                  </td>
                  <td className="py-3 px-3">
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </td>
                  <td className="py-3 px-3">
                    <DisplayMeta row={row} now={now} />
                  </td>
                  <td className="py-3 px-4">
                    <RowActions row={row} {...actions} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The wiring video (16:9): native controls, no autoplay, only metadata loads until play. */
function WiringVideoPlayer({ video }: { video: WiringVideo }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Alert tone="warning">The video could not load. The wiring guide shows the same steps.</Alert>;
  return (
    <video
      src={video.url}
      poster={video.posterUrl ?? undefined}
      controls
      playsInline
      preload="metadata"
      aria-label="Door display wiring video"
      onError={() => setFailed(true)}
      className="block w-full rounded-2xl bg-black aspect-video object-contain max-h-[60dvh]"
    />
  );
}

/**
 * Engineer: the ESP32 door display of each bus (GET /api/engineer/bus-displays): set up (wiring, firmware and the
 * sealed key over USB), check (USB or camera), remove. Which buses use it is chosen in Transit settings.
 */
export function BusDisplaysView() {
  const [data, setData] = useState<BusDisplaysResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [setupFor, setSetupFor] = useState<Target | null>(null);
  const [checkFor, setCheckFor] = useState<Target | null>(null);
  const [sheet, setSheet] = useState<"guide" | "video" | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const toast = useToast();
  const confirmDialog = useConfirm();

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

  // Keeps "Last checked 5 min ago" current while the page stays open.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const remove = async (row: BusDisplayRow) => {
    if (!row.display) return;
    const bus = busLabel(row.busNumber);
    const ok = await confirmDialog({
      title: `Remove ${bus}'s door display?`,
      message: "Its codes stop working at once. Students use the other boarding checks until you set up a display again.",
      confirmLabel: "Remove display",
      destructive: true,
    });
    if (!ok) return;
    setRemovingId(row.display.id);
    try {
      await removeBusDisplay(row.display.id);
      toast(`${bus}'s door display was removed.`);
      await load();
    } catch (e) {
      toast(e instanceof Error && e.message ? e.message : "Could not remove the display.", { tone: "error" });
    } finally {
      setRemovingId(null);
    }
  };

  const closeSheet = (changed: boolean, clear: () => void) => {
    clear();
    if (changed) void load();
  };

  const buses = data?.buses ?? [];

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      <PageHeader title="Bus door displays" description="Set up the ESP32 door screen for a bus: wiring, firmware and its key." />

      {data && data.configured === false && (
        <Alert tone="warning" title="Not ready yet">
          {NOT_CONFIGURED_TEXT}
        </Alert>
      )}
      {data && data.configured !== false && data.firmware === null && <Alert tone="info">The display firmware is not published yet. Boards that already run it can still be set up.</Alert>}

      <Card className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary flex items-center justify-center">
            <Cable className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Wiring guide</h2>
            <p className="text-sm text-muted-foreground">The parts, each wire pin by pin, and the checks before you plug the board in.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setSheet("guide")}>
            Open the wiring guide
          </Button>
          {data?.video && (
            <Button variant="secondary" onClick={() => setSheet("video")}>
              <PlayCircle aria-hidden className="w-4 h-4" /> Watch the wiring video
            </Button>
          )}
        </div>
      </Card>

      <section aria-labelledby="bus-displays-list" aria-busy={loading || undefined} className="space-y-3 min-w-0">
        <div className="space-y-0.5">
          <h2 id="bus-displays-list" className="text-base font-semibold text-foreground">
            Buses
          </h2>
          <p className="text-sm text-muted-foreground">
            Choose which buses use the door display in{" "}
            <Link href="/engineer/transit" className="font-medium text-primary underline underline-offset-2 rounded-sm">
              Transit settings
            </Link>
            .
          </p>
        </div>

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
            <Skeleton className="h-28 sm:h-16" />
            <Skeleton className="h-28 sm:h-16" />
            <Skeleton className="h-28 sm:h-16" />
          </div>
        ) : data && buses.length === 0 ? (
          <Card>
            <EmptyState icon={<BusFront className="w-5 h-5" />} title="No buses on your campus">
              Your campus is assigned when an administrator sets your role on Accounts and roles.
            </EmptyState>
          </Card>
        ) : data ? (
          <BusDisplayList
            buses={buses}
            now={now}
            removingId={removingId}
            onSetUp={(row) => {
              if (data?.configured === false) {
                toast(NOT_CONFIGURED_TEXT, { tone: "error" });
                return;
              }
              setSetupFor({ busId: row.busId, busNumber: row.busNumber });
            }}
            onCheck={(row) => setCheckFor({ busId: row.busId, busNumber: row.busNumber })}
            onRemove={(row) => void remove(row)}
          />
        ) : null}
      </section>

      {setupFor && <DisplaySetupSheet target={setupFor} firmware={data?.firmware ?? null} onClose={(changed) => closeSheet(changed, () => setSetupFor(null))} />}
      {checkFor && <DisplayCheckSheet target={checkFor} onClose={(changed) => closeSheet(changed, () => setCheckFor(null))} />}

      <Sheet open={sheet === "guide"} onClose={() => setSheet(null)} title="Wiring guide" className="sm:max-w-2xl">
        <WiringGuide />
      </Sheet>
      <Sheet open={sheet === "video" && Boolean(data?.video)} onClose={() => setSheet(null)} title="Wiring video" className="sm:max-w-2xl">
        {data?.video && <WiringVideoPlayer video={data.video} />}
      </Sheet>
    </div>
  );
}
