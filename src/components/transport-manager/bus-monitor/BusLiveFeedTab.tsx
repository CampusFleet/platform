"use client";

import React, { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, Download, Radio, RefreshCw, Settings2, Square, Video } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { grabFrame, LivePlayer } from "./live-player";
import { CHANNEL_STATE_META, ChannelDot, ChannelHealthBadge, healthAgeText, offlineText } from "./channel-health";
import { Button, Card, CardHeader, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { SeatCheckCard } from "./SeatCheckCard";
import { TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps } from "@/lib/tours/transport-manager";


/** Live video stops by itself after this long, so a forgotten screen does not use the bus's 4G all day. */
const LIVE_STOP_MIN = 10;
/**
 * When the tab opens, every camera with a signal is asked for video for this long, so the recorder is
 * already sending when the manager taps it (the first picture otherwise takes 5–20 s). About 60 KB/s per
 * camera on the bus SIM, only during these 30 s.
 */
const WARM_MS = 30_000;
const WARM_EVERY_MS = 5_000;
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
  // Tapping a camera starts it: the link comes from our server (manager only, audit-logged).
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveFlvUrl, setLiveFlvUrl] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // Picture: the frame on screen now (no extra 4G data), shown below the video.
  const [snapUrl, setSnapUrl] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  useAutoTour(TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps, Boolean(detail.mdvr));
  const canPlay = Boolean(detail.mdvr) && !offline && !noSignal && Boolean(active);
  // Warm-up: ask every camera that has a signal for video for 30 s (see WARM_MS).
  const warmFor = useRef<number | null>(null);
  useEffect(() => {
    if (!detail.mdvr || offline || warmFor.current === detail.bus.id) return;
    warmFor.current = detail.bus.id;
    const ids = new Set(channels.filter((c) => c.state !== "NO_SIGNAL").map((c) => c.id));
    let stopped = false;
    let timer = 0;
    const until = Date.now() + WARM_MS;
    void (async () => {
      try {
        const d = await (await fetch(`/api/transport-manager/buses/${detail.bus.id}/live-url?all=1`, { cache: "no-store" })).json();
        const urls = Object.entries((d.hlsUrls ?? {}) as Record<string, string>).filter(([ch]) => ids.has(ch)).map(([, u]) => u);
        const tick = () => {
          if (stopped || Date.now() > until || document.hidden) return;
          for (const u of urls) void fetch(u, { cache: "no-store" }).catch(() => {});
          timer = window.setTimeout(tick, WARM_EVERY_MS);
        };
        tick();
      } catch {
        /* warm-up is only a speed-up */
      }
    })();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.bus.id, detail.mdvr?.deviceIdNo, offline]);
  // Stop by itself after LIVE_STOP_MIN minutes.
  useEffect(() => {
    if (!liveUrl) return;
    const t = window.setTimeout(() => setLiveUrl(null), LIVE_STOP_MIN * 60_000);
    return () => window.clearTimeout(t);
  }, [liveUrl]);
  useEffect(() => () => {
    if (snapUrl) URL.revokeObjectURL(snapUrl);
  }, [snapUrl]);
  const checkNow = async () => {
    setChecking(true);
    setCheckNote(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/mdvr-status`, { method: "POST", cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not reach the recorder server.");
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
  const takePicture = async () => {
    const blob = await grabFrame(video.current);
    if (!blob) return;
    setSnapUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return URL.createObjectURL(blob);
    });
  };
  const pictureName = () => `bus-${detail.bus.busNumber}-${activeCh}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.jpg`;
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
      setLiveUrl(d.hlsUrl);
      setLiveFlvUrl(d.flvUrl ?? null);
    } catch (e) {
      setLiveError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const stopLive = () => {
    setLiveUrl(null);
    setLiveFlvUrl(null);
  };
  // One step: choosing a camera (or opening the tab) starts its video.
  useEffect(() => {
    setLiveUrl(null);
    setLiveFlvUrl(null);
    setLiveError(null);
    setSnapUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    if (canPlay) void startLive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCh, canPlay]);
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
            <p className="text-sm text-muted-foreground">Camera list not loaded yet. Ask your transport admin to open Bus Data Sources → Link recorder.</p>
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
        {/* Viewport */}
        <div className="rounded-2xl overflow-hidden border border-border bg-black aspect-video max-h-[55dvh] w-full flex items-center justify-center">
          {liveUrl && !noSignal ? (
            <LivePlayer
              key={liveUrl}
              src={liveUrl}
              flvSrc={liveFlvUrl}
              videoRef={video}
              onPlayingChange={setPlaying}
              probeUrl={`/api/transport-manager/buses/${detail.bus.id}/live-url?channel=${activeCh}&probe=1`}
            />
          ) : (
            <div className="p-6 text-center max-w-md space-y-3 text-white/80">
              <div aria-hidden className="mx-auto w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white">
                {noSignal || liveError ? <AlertCircle className="w-6 h-6" /> : <Radio className="w-6 h-6" />}
              </div>
              <h3 className="text-base font-semibold text-white">
                {noSignal
                  ? `${activeCh} reports no camera signal`
                  : !detail.mdvr
                    ? "No recorder linked to this bus"
                    : offline
                      ? "Recorder is offline"
                      : liveError || (starting ? `Starting ${activeCh}…` : `Live view of ${activeCh} stopped`)}
              </h3>
              <p className="text-sm text-white/70">
                {noSignal
                  ? `Pick another camera, or connect a camera to ${activeCh} on the recorder.`
                  : !detail.mdvr
                    ? "The transport admin links recorders in Bus Data Sources."
                    : offline
                      ? "Live video works only while the bus is switched on and online. Press Check now to look again."
                      : "The bus must be switched on."}
              </p>
              <div className="pt-1">
                {detail.mdvr && active && !noSignal ? (
                  offline ? (
                    <Button onClick={checkNow} loading={checking}>
                      {!checking && <RefreshCw aria-hidden className="w-4 h-4" />} Check now
                    </Button>
                  ) : (
                    <Button data-tour="tm-bus-live-start" onClick={startLive} loading={starting}>
                      {!starting && <Radio aria-hidden className="w-4 h-4" />} {liveError ? "Try again" : "Watch again"}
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
        {liveUrl && (
          <div className="flex flex-wrap gap-2 mt-3">
            <Button data-tour="tm-bus-live-snapshot" onClick={takePicture} disabled={!playing}>
              <Camera aria-hidden className="w-4 h-4" /> Take picture
            </Button>
            <Button variant="secondary" onClick={stopLive}>
              <Square aria-hidden className="w-4 h-4" /> Stop
            </Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-2">
          Tap a camera to watch it. Video uses the bus&apos;s 4G data and stops by itself after {LIVE_STOP_MIN} minutes.
        </p>
        {snapUrl && (
          <div className="mt-4 space-y-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={snapUrl} alt={`Bus ${detail.bus.busNumber} ${activeCh} picture`} className="w-full max-h-[55dvh] object-contain rounded-xl bg-black" />
            <a href={snapUrl} download={pictureName()} className="inline-flex items-center gap-2 h-11 px-4 rounded-xl border border-border bg-card text-sm font-medium hover:bg-subtle">
              <Download aria-hidden className="w-4 h-4" /> Save picture
            </a>
          </div>
        )}
      </Card>
      {detail.mdvr && <SeatCheckCard busId={detail.bus.id} />}
    </div>
  );
}
