"use client";
import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Loader2 } from "lucide-react";
import { reportClientError } from "@/lib/client/report-error";
/**
 * Live camera players shared by the manager live view and the admin camera setup sheet.
 * - LagaamPlayerFrame: Lagaam's own H5 player page (same as the Lagaam portal) in a sandboxed iframe.
 * - HlsVideoPlayer: hls.js (or native HLS on Safari) on Lagaam's HTTPS HLS port 16604.
 * Links come from GET /api/transport-manager/buses/:busId/live-url.
 */
export type PlayerMode = "lagaam" | "hls";
export type LiveLinks = { playerUrl: string; hlsUrl: string };
const PLAYER_KEY = "cf.liveView.player";
export function readPlayerMode(): PlayerMode {
  try {
    return window.localStorage.getItem(PLAYER_KEY) === "hls" ? "hls" : "lagaam";
  } catch {
    return "lagaam";
  }
}
export function savePlayerMode(m: PlayerMode) {
  try {
    window.localStorage.setItem(PLAYER_KEY, m);
  } catch {
    /* private mode: keep the choice for this page only */
  }
}
export function LagaamPlayerFrame({ src, title }: { src: string; title: string }) {
  return (
    <iframe
      src={src}
      title={title}
      allow="autoplay; fullscreen"
      allowFullScreen
      sandbox="allow-scripts allow-same-origin"
      referrerPolicy="no-referrer"
      className="w-full h-full border-0 bg-black"
    />
  );
}
/** Lagaam's HLS server answers 404 until the recorder starts sending (often 5–20 s on 4G), so keep asking for ~40 s. */
const HLS_START_RETRY = { maxNumRetry: 10, retryDelayMs: 2000, maxRetryDelayMs: 3000 };
/** Give up (and say why) when no picture has played after this long. */
const HLS_GIVE_UP_MS = 45_000;
/** Link without the Lagaam session, safe for logs: "fleet.lagaam.in:16604/hls/1_118…_0_1.m3u8". */
const safeUrl = (u?: string) => {
  try {
    const x = new URL(u || "");
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch {
    return "";
  }
};
export function HlsVideoPlayer({ src }: { src: string }) {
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
    // How far the stream got, so a failure says where it stopped (and the report in the server log shows it).
    const progress = { stage: "requesting playlist", last: "", frags: 0 };
    let done = false;
    const fail = (why: string) => {
      if (done) return;
      done = true;
      setStreamError(why);
      reportClientError(new Error(`HLS live failed: ${progress.stage}; ${progress.last || "no error event"}; frags=${progress.frags}`), "live-hls");
      hls.destroy();
    };
    hls.on(Hls.Events.MANIFEST_LOADED, () => (progress.stage = "playlist loaded"));
    hls.on(Hls.Events.LEVEL_LOADED, (_e, d) => (progress.stage = `level loaded (${d.details.fragments.length} segments${d.details.live ? ", live" : ""})`));
    hls.on(Hls.Events.FRAG_LOADED, () => {
      progress.frags++;
      progress.stage = "video arriving";
    });
    const giveUp = window.setTimeout(
      () => fail(progress.frags > 0 ? "Video arrives but cannot be played in this browser. Use the Lagaam player." : `No video from the recorder after ${HLS_GIVE_UP_MS / 1000} s (${progress.stage}). Use the Lagaam player.`),
      HLS_GIVE_UP_MS
    );
    video.addEventListener("playing", () => window.clearTimeout(giveUp), { once: true });
    hls.loadSource(src);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => {});
    });
    hls.on(Hls.Events.ERROR, (_event, data) => {
      const http = data.response?.code;
      progress.last = `${data.details}${http != null ? ` HTTP ${http}` : ""} ${safeUrl(data.url ?? data.frag?.url ?? data.context?.url)}`.trim();
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 2) {
        mediaRecoveries++;
        hls.recoverMediaError();
        return;
      }
      window.clearTimeout(giveUp);
      // http 0 = blocked before an answer (CORS, mixed http content or no connection).
      const why = http === 0 ? "the browser blocked the stream" : http ? `HTTP ${http}` : data.details;
      fail(`The recorder's HLS stream did not start (${why}). Use the Lagaam player.`);
    });
    return () => {
      done = true;
      window.clearTimeout(giveUp);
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
