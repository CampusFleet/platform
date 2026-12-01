"use client";

import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Radio, Settings2, Video } from "lucide-react";
import type { BusMonitorDetail } from "@/lib/manager/bus-monitor";
import { Badge, Button, Card, CardHeader, cn } from "@/components/ui";

const CHANNEL_META = [
  { id: "CH1" as const, label: "CH1 · Door Gate", note: "Entry / exit face capture (720p live / 1080p SD)" },
  { id: "CH2" as const, label: "CH2 · Overhead Aisle", note: "Cabin interior & seat presence view" },
  { id: "CH3" as const, label: "CH3 · Rear Cabin", note: "Back row coverage (optional camera)" },
  { id: "CH4" as const, label: "CH4 · Auxiliary", note: "Driver / exterior view" },
];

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
        <div className="absolute inset-x-4 bottom-4 rounded-xl bg-black/80 border border-rose-500/40 px-3 py-2 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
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
  const defaultChannel = (["CH1", "CH2", "CH3", "CH4"] as const).find(
    (ch) => detail.mdvr?.channels?.[ch] === "ACTIVE"
  ) ?? "CH2";

  const [activeCh, setActiveCh] = useState<"CH1" | "CH2" | "CH3" | "CH4">(defaultChannel);
  const streamUrl = detail.mdvr?.streamLiveUrl || null;
  const chStatus = detail.mdvr?.channels?.[activeCh] ?? null;

  const resolvedChannelUrl = streamUrl
    ? streamUrl
        .replace(/\{channel\}/gi, activeCh.toLowerCase())
        .replace(/\{ch_num\}/gi, activeCh.slice(2))
        .replace(/\{chn\}/gi, String(Number(activeCh.slice(2)) - 1))
    : null;

  const isDirectVideo = Boolean(resolvedChannelUrl && /\.(m3u8|mp4|webm)(\?|$)/i.test(resolvedChannelUrl));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          icon={<Video className="w-5 h-5" />}
          title="Live 720p Cabin Stream"
          subtitle={
            detail.mdvr
              ? `MDVR #${detail.mdvr.deviceIdNo} · CMSV6: ${detail.mdvr.server1Host || detail.mdvr.cmsv6BaseUrl || "Not set"}`
              : "Configure MDVR Device ID and live HLS/CMSV6 stream URL to view real-time video"
          }
          action={
            <Badge tone={chStatus === "ACTIVE" ? "green" : chStatus === "VIDEO_LOSS" ? "amber" : "neutral"} dot={chStatus === "ACTIVE"}>
              {activeCh}: {chStatus || "Not set"}
            </Badge>
          }
        />

        {/* Channel Switcher */}
        <div className="flex gap-2 overflow-x-auto pb-2 mb-3">
          {CHANNEL_META.map((ch) => {
            const st = detail.mdvr?.channels?.[ch.id];
            const selected = activeCh === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setActiveCh(ch.id)}
                className={cn(
                  "shrink-0 px-3 py-2 rounded-xl border text-left transition-colors min-w-[140px]",
                  selected
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-gray-50 dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 text-gray-800 dark:text-gray-200 hover:border-blue-400"
                )}
              >
                <div className="text-xs font-black flex items-center justify-between gap-2">
                  <span>{ch.id}</span>
                  <span
                    className={cn(
                      "w-2 h-2 rounded-full",
                      st === "ACTIVE" ? "bg-emerald-400" : st === "VIDEO_LOSS" ? "bg-amber-400" : "bg-gray-400"
                    )}
                  />
                </div>
                <div className={cn("text-[11px] truncate mt-0.5", selected ? "text-blue-100" : "text-gray-500")}>
                  {ch.label.replace(`${ch.id} · `, "")}
                </div>
              </button>
            );
          })}
        </div>

        {/* Viewport */}
        <div className="rounded-2xl overflow-hidden border border-gray-200 dark:border-zinc-800 bg-black aspect-video max-h-[55dvh] w-full flex items-center justify-center">
          {resolvedChannelUrl && chStatus !== "VIDEO_LOSS" && chStatus !== "EMPTY" ? (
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
            <div className="p-6 text-center max-w-md space-y-3 text-gray-300">
              <div className="mx-auto w-12 h-12 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-blue-400">
                {chStatus === "VIDEO_LOSS" || chStatus === "EMPTY" ? (
                  <AlertCircle className="w-6 h-6 text-amber-400" />
                ) : (
                  <Radio className="w-6 h-6" />
                )}
              </div>
              <h3 className="text-sm font-black text-white">
                {chStatus === "VIDEO_LOSS" || chStatus === "EMPTY"
                  ? `${activeCh} has no camera connected (${chStatus.replace("_", " ")})`
                  : "Live 720p stream URL not linked yet"}
              </h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                {chStatus === "VIDEO_LOSS" || chStatus === "EMPTY"
                  ? `Select an active channel or connect an AHD camera to ${activeCh} on the HasH MDVR.`
                  : "Set Live 720p Stream URL (e.g. https://<your-oracle-bridge>/hls/<busId>/{channel}/index.m3u8) in Overview → Configure MDVR."}
              </p>
              <div className="pt-1">
                <Button size="sm" variant="secondary" onClick={onJumpToOverview}>
                  <Settings2 className="w-3.5 h-3.5" /> Configure MDVR / Stream URL
                </Button>
              </div>
            </div>
          )}
        </div>

        <p className="text-[11px] text-gray-500 mt-2">
          Active channel: {CHANNEL_META.find((c) => c.id === activeCh)?.note}. Live streaming runs on-demand to conserve 4G SIM data.
        </p>
      </Card>
    </div>
  );
}
