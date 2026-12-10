"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, Radio, RefreshCw, Settings2, Square, Video } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { HlsVideoPlayer, LagaamPlayerFrame, readPlayerMode, savePlayerMode, type LiveLinks, type PlayerMode } from "./live-player";
import { CHANNEL_STATE_META, ChannelDot, ChannelHealthBadge, healthAgeText, offlineText } from "./channel-health";
import { Alert, Button, Card, CardHeader, Segmented, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps } from "@/lib/tours/transport-manager";


/** Matches LIVE_PLAYER_CLOSE_S in lib/mdvr/cmsv6.ts (server-only module). */
const LIVE_STOP_MIN = 10;
export function BusLiveFeedTab({
  detail,
  onDetail,
  onJumpToOverview,
}: {
  detail: BusMonitorDetail;
  /** Called with the refreshed detail after "Check now". */
  onDetail?: (d: BusMonitorDetail) => void;
  onJumpToOverview: () => void;
}) {
  const channels = detail.mdvr?.channels ?? [];
  const defaultChannel = channels.find((c) => c.state === "LIVE")?.id ?? channels[0]?.id ?? "CH1";
  const [activeCh, setActiveCh] = useState<string>(defaultChannel);
  const active = channels.find((c) => c.id === activeCh);
  const offline = detail.mdvr?.online === false;
  // Only a fresh "no signal" report blocks the buttons; "Not checked" still lets the manager try.
  const noSignal = active?.state === "NO_SIGNAL";
  // Links come from our server (manager only, audit-logged) and only when the manager presses Start,
  // to save the bus's 4G data.
  const [links, setLinks] = useState<LiveLinks | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [mode, setMode] = useState<PlayerMode>("lagaam");
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // Snapshot: one 1024×768 picture from the recorder (cheaper than live video on 4G).
  const [snapUrl, setSnapUrl] = useState<string | null>(null);
  const [snapError, setSnapError] = useState<string | null>(null);
  const [snapping, setSnapping] = useState(false);
  // Tour only once a recorder is linked: before that the live and snapshot buttons are not shown.
  useAutoTour(TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps, Boolean(detail.mdvr));
  useEffect(() => setMode(readPlayerMode()), []);
  const chooseMode = (m: PlayerMode) => {
    setMode(m);
    savePlayerMode(m);
  };
  useEffect(() => {
    setLinks(null);
    setLiveError(null);
    setSnapError(null);
    setSnapUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
  }, [activeCh]);
  useEffect(() => () => {
    if (snapUrl) URL.revokeObjectURL(snapUrl);
  }, [snapUrl]);
  const checkNow = async () => {
    setChecking(true);
    setCheckNote(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/mdvr-status`, { method: "POST", cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not reach Lagaam.");
      if (d.detail) onDetail?.(d.detail);
      setCheckNote(
        !d.online
          ? "Recorder is offline: the bus is switched off or has no 4G signal."
          : d.checked
            ? "Recorder is online. Camera status updated."
            : "Recorder is online but did not report camera status. You can still start live view."
      );
    } catch (e) {
      setCheckNote((e as Error).message);
    } finally {
      setChecking(false);
    }
  };
  const hlsVideo = useRef<HTMLVideoElement | null>(null);
  /** A frame of the built-in player, when it is playing: instant and uses no extra 4G. */
  const frameFromLive = async (): Promise<string | null> => {
    const v = hlsVideo.current;
    if (!links || mode !== "hls" || !v || v.readyState < 2 || !v.videoWidth) return null;
    try {
      const c = document.createElement("canvas");
      c.width = v.videoWidth;
      c.height = v.videoHeight;
      c.getContext("2d")?.drawImage(v, 0, 0);
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.9));
      return blob ? URL.createObjectURL(blob) : null;
    } catch {
      return null; // canvas blocked (no CORS on the stream): ask the recorder instead
    }
  };
  const takeSnapshot = async () => {
    const fromLive = await frameFromLive();
    if (fromLive) {
      setSnapError(null);
      setSnapUrl(fromLive);
      return;
    }
    setSnapping(true);
    setSnapError(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/snapshot?channel=${activeCh}`, { cache: "no-store" });
      if (!r.ok || !(r.headers.get("content-type") || "").startsWith("image/")) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || "Could not take a snapshot.");
      }
      setSnapUrl(URL.createObjectURL(await r.blob()));
    } catch (e) {
      setSnapError((e as Error).message);
    } finally {
      setSnapping(false);
    }
  };
  const startLive = async () => {
    setStarting(true);
    setLiveError(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/live-url?channel=${activeCh}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (d.offline && detail.mdvr) {
        // Lagaam says offline right now: show the offline state (Check now) instead of an error.
        onDetail?.({ ...detail, mdvr: { ...detail.mdvr, online: false } });
        return;
      }
      if (!r.ok || !d.success) throw new Error(d.error || "Could not start live video.");
      setLinks({ playerUrl: d.playerUrl, hlsUrl: d.hlsUrl });
    } catch (e) {
      setLiveError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const stopLive = () => setLinks(null);
  const recorderLine = detail.mdvr
    ? `Recorder ${detail.mdvr.deviceIdNo} · ${offline ? offlineText(detail.mdvr.lastHeartbeat) : healthAgeText(detail.mdvr.channelHealthAt)}`
    : "No recorder linked";
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          icon={<Video className="w-5 h-5" />}
          title={active ? `Live camera · ${active.id} ${active.name}` : "Live camera"}
          subtitle={recorderLine}
          action={
            detail.mdvr ? (
              <div className="flex items-center gap-2">
                {active && <ChannelHealthBadge channel={active} />}
                <Button data-tour="tm-bus-live-check" variant="secondary" size="sm" onClick={checkNow} loading={checking}>
                  {!checking && <RefreshCw aria-hidden className="w-4 h-4" />} Check now
                </Button>
              </div>
            ) : undefined
          }
        />
        {checkNote && (
          <p role="status" className="text-sm text-muted-foreground mb-3">
            {checkNote}
          </p>
        )}
        {/* Channel switcher */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-3" role="group" aria-label="Cameras">
          {detail.mdvr && channels.length === 0 && (
            <p className="text-sm text-muted-foreground">Camera list not loaded from Lagaam yet. Open Bus monitor → Lagaam recorders → Show to refresh it.</p>
          )}
          {channels.map((ch) => {
            const selected = activeCh === ch.id;
            return (
              <button
                key={ch.id}
                data-tour="tm-bus-live-camera"
                type="button"
                onClick={() => setActiveCh(ch.id)}
                aria-pressed={selected}
                className={cn(
                  "shrink-0 min-h-11 px-3 py-2 rounded-xl border text-left transition-colors min-w-[120px] max-w-[calc(100vw-2rem)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border text-foreground hover:border-primary/50"
                )}
              >
                <div className="text-sm font-semibold flex items-center justify-between gap-2">
                  <span>{ch.id}</span>
                  <ChannelDot state={ch.state} />
                </div>
                <div className={cn("text-xs truncate mt-0.5", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>{ch.name}</div>
                <div className={cn("text-xs mt-0.5", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                  {offline ? "Offline" : CHANNEL_STATE_META[ch.state].label}
                </div>
              </button>
            );
          })}
        </div>
        {detail.mdvr && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div data-tour="tm-bus-live-player" className="min-w-0">
            <Segmented<PlayerMode>
              label="Video player"
              value={mode}
              onChange={chooseMode}
              options={[
                { value: "lagaam", label: "Lagaam player" },
                { value: "hls", label: "Built-in (HLS)" },
              ]}
            />
            </div>
            {links && (
              <Button variant="secondary" size="sm" onClick={stopLive}>
                <Square aria-hidden className="w-4 h-4" /> Stop
              </Button>
            )}
          </div>
        )}
        {/* Viewport */}
        <div className="rounded-2xl overflow-hidden border border-border bg-black aspect-video max-h-[55dvh] w-full flex items-center justify-center">
          {links && !noSignal ? (
            mode === "hls" ? (
              <HlsVideoPlayer key={links.hlsUrl} src={links.hlsUrl} videoRef={hlsVideo} probeUrl={`/api/transport-manager/buses/${detail.bus.id}/live-url?channel=${activeCh}&probe=1`} />
            ) : (
              <LagaamPlayerFrame key={links.playerUrl} src={links.playerUrl} title={`Bus ${detail.bus.busNumber} ${activeCh} live video`} />
            )
          ) : (
            <div className="p-6 text-center max-w-md space-y-3 text-white/80">
              <div aria-hidden className="mx-auto w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white">
                {noSignal || liveError ? <AlertCircle className="w-6 h-6" /> : <Radio className="w-6 h-6" />}
              </div>
              <h3 className="text-base font-semibold text-white">
                {noSignal
                  ? `${activeCh} reports no camera signal`
                  : !detail.mdvr
                    ? "No Lagaam recorder linked to this bus"
                    : offline
                      ? "Recorder is offline"
                      : liveError || `Live view of ${activeCh} is off`}
              </h3>
              <p className="text-sm text-white/70">
                {noSignal
                  ? `Pick another camera, or connect a camera to ${activeCh} on the recorder.`
                  : !detail.mdvr
                    ? "Link the recorder on the bus monitor page (Lagaam recorders → Link)."
                    : offline
                      ? "Live video works only while the bus is switched on and online. Press Check now to look again."
                      : "Streams from the recorder over HTTPS. The bus must be switched on."}
              </p>
              <div className="pt-1">
                {detail.mdvr && active && !noSignal ? (
                  offline ? (
                    <Button onClick={checkNow} loading={checking}>
                      {!checking && <RefreshCw aria-hidden className="w-4 h-4" />} Check now
                    </Button>
                  ) : (
                    <Button data-tour="tm-bus-live-start" onClick={startLive} loading={starting}>
                      {!starting && <Radio aria-hidden className="w-4 h-4" />} {liveError ? "Try again" : "Start live view"}
                    </Button>
                  )
                ) : (
                  <Button variant="secondary" onClick={onJumpToOverview}>
                    <Settings2 aria-hidden className="w-4 h-4" /> Recorder settings
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          Live video starts only when you press Start and the Lagaam player stops after {LIVE_STOP_MIN} minutes, to save the bus&apos;s 4G data. If one player
          stays black, try the other.
        </p>
      </Card>
      {detail.mdvr && active && !noSignal && (
        <Card>
          <CardHeader
            icon={<Camera className="w-5 h-5" />}
            title={`Snapshot · ${activeCh}`}
            subtitle={offline ? "Available when the recorder is online." : "One 1024×768 picture from the recorder. Not stored."}
            action={
              <Button data-tour="tm-bus-live-snapshot" variant="secondary" onClick={takeSnapshot} loading={snapping} disabled={offline}>
                {!snapping && <Camera aria-hidden className="w-4 h-4" />} Take snapshot
              </Button>
            }
          />
          {snapError && <Alert tone="danger" title="Snapshot failed">{snapError}</Alert>}
          {snapUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={snapUrl} alt={`Bus ${detail.bus.busNumber} ${activeCh} snapshot`} className="w-full max-h-[55dvh] object-contain rounded-xl bg-black" />
          )}
        </Card>
      )}
    </div>
  );
}
