"use client";

import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Camera, Radio, Settings2, Video } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { CHANNEL_STATE_META, ChannelDot, ChannelHealthBadge, healthAgeText } from "./channel-health";
import { Alert, Button, Card, CardHeader, cn } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps } from "@/lib/tours/transport-manager";


function HlsVideoPlayer({ src }: { src: string }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    setStreamError(null);

    const isM3u8 = /\.m3u8(\?|$)/i.test(src);
    if (!isM3u8) {
      video.src = src;
      return;
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = src;
      video.play().catch(() => {});
      return;
    }

    if (!Hls.isSupported()) {
      setStreamError("Your browser does not support HLS video playback.");
      return;
    }

    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 30,
    });
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => {});
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        setStreamError(`Stream unavailable (${data.details || "network error"}). Check if the bus MDVR is online.`);
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
        } else {
          hls.destroy();
        }
      }
    });

    return () => {
      hls.destroy();
    };
  }, [src]);

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-black">
      <video
        ref={videoRef}
        controls
        autoPlay
        muted
        playsInline
        className="w-full h-full object-contain bg-black"
      />
      {streamError && (
        <div role="alert" className="absolute inset-x-4 bottom-4 rounded-xl bg-black/80 border border-white/20 px-3 py-2 text-sm text-white flex items-center gap-2">
          <AlertCircle aria-hidden className="w-4 h-4 shrink-0" />
          <span>{streamError}</span>
        </div>
      )}
    </div>
  );
}

export function BusLiveFeedTab({
  detail,
  onJumpToOverview,
}: {
  detail: BusMonitorDetail;
  onJumpToOverview: () => void;
}) {
  const channels = detail.mdvr?.channels ?? [];
  const defaultChannel = channels.find((c) => c.state === "LIVE")?.id ?? channels[0]?.id ?? "CH1";
  const [activeCh, setActiveCh] = useState<string>(defaultChannel);
  const active = channels.find((c) => c.id === activeCh);
  // Only a fresh "no signal" report blocks the buttons; UNKNOWN still lets the manager try.
  const noSignal = active?.state === "NO_SIGNAL";
  // Live link comes from our server (Lagaam HTTPS port 16604, manager only, audit-logged). It is
  // fetched only when the manager presses "Start", to save the bus's 4G data.
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // Snapshot: one 1024×768 picture from the recorder (cheaper than live video on 4G).
  const [snapUrl, setSnapUrl] = useState<string | null>(null);
  const [snapError, setSnapError] = useState<string | null>(null);
  const [snapping, setSnapping] = useState(false);
  // Tour only once a recorder is linked: before that the live and snapshot buttons are not shown.
  useAutoTour(TM_BUS_LIVE_TOUR_ID, tmBusLiveTourSteps, Boolean(detail.mdvr));
  useEffect(() => {
    setLiveUrl(null);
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
  const takeSnapshot = async () => {
    setSnapping(true);
    setSnapError(null);
    try {
      const r = await fetch(`/api/transport-manager/buses/${detail.bus.id}/snapshot?channel=${activeCh}`, { cache: "no-store" });
      if (!r.ok || !(r.headers.get("content-type") || "").startsWith("image/")) {
        const d = await r.json().catch(() => ({}));
        throw new Error(d.error || "Could not take a snapshot.");
      }
      const url = URL.createObjectURL(await r.blob());
      setSnapUrl(url);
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
      if (!r.ok || !d.success) throw new Error(d.error || "Could not start live video.");
      setLiveUrl(d.url);
    } catch (e) {
      setLiveError((e as Error).message);
    } finally {
      setStarting(false);
    }
  };
  const resolvedChannelUrl = liveUrl;

  const isDirectVideo = Boolean(resolvedChannelUrl && /\.(m3u8|mp4|webm)(\?|$)/i.test(resolvedChannelUrl));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          icon={<Video className="w-5 h-5" />}
          title={active ? `Live camera · ${active.id} ${active.name}` : "Live camera"}
          subtitle={detail.mdvr ? `Recorder ${detail.mdvr.deviceIdNo} · ${detail.mdvr.online === false ? "offline" : healthAgeText(detail.mdvr.channelHealthAt)}` : "No recorder linked"}
          action={active ? <ChannelHealthBadge channel={active} /> : undefined}
        />

        {/* Channel Switcher */}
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
                  selected
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card border-border text-foreground hover:border-primary/50"
                )}
              >
                <div className="text-sm font-semibold flex items-center justify-between gap-2">
                  <span>{ch.id}</span>
                  <ChannelDot state={ch.state} />
                </div>
                <div className={cn("text-xs truncate mt-0.5", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>
                  {ch.name}
                </div>
                <div className={cn("text-xs mt-0.5", selected ? "text-primary-foreground/80" : "text-muted-foreground")}>{CHANNEL_STATE_META[ch.state].label}</div>
              </button>
            );
          })}
        </div>

        {/* Viewport */}
        <div className="rounded-2xl overflow-hidden border border-border bg-black aspect-video max-h-[55dvh] w-full flex items-center justify-center">
          {resolvedChannelUrl && !noSignal ? (
            isDirectVideo ? (
              <HlsVideoPlayer key={resolvedChannelUrl} src={resolvedChannelUrl} />
            ) : (
              <iframe
                key={resolvedChannelUrl}
                src={resolvedChannelUrl}
                title={`Bus ${detail.bus.busNumber} ${activeCh} live stream`}
                allow="autoplay; fullscreen"
                className="w-full h-full border-0"
              />
            )
          ) : (
            <div className="p-6 text-center max-w-md space-y-3 text-white/80">
              <div aria-hidden className="mx-auto w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white">
                {noSignal ? (
                  <AlertCircle className="w-6 h-6" />
                ) : (
                  <Radio className="w-6 h-6" />
                )}
              </div>
              <h3 className="text-base font-semibold text-white">
                {noSignal
                  ? `${activeCh} reports no camera signal`
                  : detail.mdvr
                    ? liveError || `Live view of ${activeCh} is off`
                    : "No Lagaam recorder linked to this bus"}
              </h3>
              <p className="text-sm text-white/70">
                {noSignal
                  ? `Pick another camera, or connect a camera to ${activeCh} on the recorder.`
                  : detail.mdvr
                    ? "Starts the recorder's live stream over HTTPS. The bus must be switched on."
                    : "Link the recorder on the bus monitor page (Lagaam recorders → Link)."}
              </p>
              <div className="pt-1">
                {detail.mdvr && active && !noSignal ? (
                  <Button data-tour="tm-bus-live-start" onClick={startLive} loading={starting}>
                    {!starting && <Radio aria-hidden className="w-4 h-4" />} Start live view
                  </Button>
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
          Live video starts only when you press Start, to save the bus&apos;s 4G data.
        </p>
      </Card>

      {detail.mdvr && active && !noSignal && (
        <Card>
          <CardHeader
            icon={<Camera className="w-5 h-5" />}
            title={`Snapshot · ${activeCh}`}
            subtitle="One 1024×768 picture from the recorder. Not stored."
            action={
              <Button data-tour="tm-bus-live-snapshot" variant="secondary" onClick={takeSnapshot} loading={snapping}>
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
