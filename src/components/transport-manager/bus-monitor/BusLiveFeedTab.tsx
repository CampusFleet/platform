"use client";

import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Camera, Loader2, Radio, RefreshCw, Settings2, Square, Video } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { CHANNEL_STATE_META, ChannelDot, ChannelHealthBadge, healthAgeText } from "./channel-health";
import { Alert, Button, Card, CardHeader, Segmented, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps } from "@/lib/tours/transport-manager";


/** Lagaam's HLS server answers 404 until the recorder starts sending (often 5–20 s on 4G), so keep asking for ~40 s. */
const HLS_START_RETRY = { maxNumRetry: 12, retryDelayMs: 2000, maxRetryDelayMs: 4000 };
function HlsVideoPlayer({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setStreamError(null);
    setPlaying(false);
    const onPlaying = () => setPlaying(true);
    video.addEventListener("playing", onPlaying);
    const cleanupVideo = () => video.removeEventListener("playing", onPlaying);
    // Safari / iOS play HLS natively.
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      video.play().catch(() => {});
      const onError = () => setStreamError("The recorder did not send video. Try again, or switch to the Lagaam player.");
      video.addEventListener("error", onError);
      return () => {
        cleanupVideo();
        video.removeEventListener("error", onError);
        video.removeAttribute("src");
        video.load();
      };
    }
    if (!Hls.isSupported()) {
      setStreamError("This browser cannot play HLS video. Use the Lagaam player.");
      return cleanupVideo;
    }
    const policy = { maxTimeToFirstByteMs: 10_000, maxLoadTimeMs: 20_000, timeoutRetry: HLS_START_RETRY, errorRetry: HLS_START_RETRY };
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false, // Lagaam serves plain HLS (no LL-HLS parts)
      liveSyncDurationCount: 2,
      backBufferLength: 30,
      manifestLoadPolicy: { default: policy },
      playlistLoadPolicy: { default: policy },
      fragLoadPolicy: { default: { ...policy, maxLoadTimeMs: 30_000 } },
    });
    let mediaRecoveries = 0;
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => {});
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
        mediaRecoveries++;
        hls.recoverMediaError();
        return;
      }
      const code = "response" in data && data.response?.code ? ` (HTTP ${data.response.code})` : "";
      setStreamError(`The recorder did not start the stream${code}. Try again, or switch to the Lagaam player.`);
      hls.destroy();
    });
    return () => {
      cleanupVideo();
      hls.destroy();
    };
  }, [src]);
  return (
    <div className="relative w-full h-full flex items-center justify-center bg-black">
      <video ref={videoRef} controls autoPlay muted playsInline className="w-full h-full object-contain bg-black" />
      {!playing && !streamError && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80 text-sm pointer-events-none">
          <Loader2 aria-hidden className="w-6 h-6 animate-spin" />
          <span>Connecting to the bus… this can take up to 20 seconds.</span>
        </div>
      )}
      {streamError && (
        <div role="alert" className="absolute inset-x-4 bottom-4 rounded-xl bg-black/80 border border-white/20 px-3 py-2 text-sm text-white flex items-center gap-2">
          <AlertCircle aria-hidden className="w-4 h-4 shrink-0" />
          <span>{streamError}</span>
        </div>
      )}
    </div>
  );
}
/** "Offline · last online 2 h ago" from the recorder's last heartbeat. */
function offlineText(lastHeartbeat: string | null, nowMs = Date.now()): string {
  if (!lastHeartbeat) return "Offline";
  const min = Math.max(0, Math.round((nowMs - new Date(lastHeartbeat).getTime()) / 60_000));
  const ago = min < 60 ? `${min} min` : min < 48 * 60 ? `${Math.round(min / 60)} h` : `${Math.round(min / 1440)} days`;
  return `Offline · last online ${ago} ago`;
}
type PlayerMode = "lagaam" | "hls";
const PLAYER_KEY = "cf.liveView.player";
type LiveLinks = { playerUrl: string; hlsUrl: string };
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
  useEffect(() => {
    const saved = window.localStorage.getItem(PLAYER_KEY);
    if (saved === "hls" || saved === "lagaam") setMode(saved);
  }, []);
  const chooseMode = (m: PlayerMode) => {
    setMode(m);
    window.localStorage.setItem(PLAYER_KEY, m);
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
  const takeSnapshot = async () => {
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
              <HlsVideoPlayer key={links.hlsUrl} src={links.hlsUrl} />
            ) : (
              <iframe
                key={links.playerUrl}
                src={links.playerUrl}
                title={`Bus ${detail.bus.busNumber} ${activeCh} live video`}
                allow="autoplay; fullscreen"
                allowFullScreen
                sandbox="allow-scripts allow-same-origin"
                referrerPolicy="no-referrer"
                className="w-full h-full border-0 bg-black"
              />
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
