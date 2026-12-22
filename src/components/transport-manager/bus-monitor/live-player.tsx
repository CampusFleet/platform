"use client";
import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Loader2, Maximize } from "lucide-react";
import { reportClientError } from "@/lib/client/report-error";
import { isHlsPlaylist, LAGAAM_HEVC_CODEC, stripH264Aud } from "@/lib/mdvr/hls-fix";
/**
 * CampusFleet's live camera player (manager live view and admin camera setup).
 * Plays the recorder's HTTPS HTTP-FLV live stream (Lagaam port 16604 `/3/3`) via mpegts.js (~1-3 s behind live)
 * when the browser supports MSE H.265, and falls back seamlessly to HLS (`hls.js` + `lib/mdvr/hls-fix.ts`) if FLV
 * fails before the first frame or is unsupported (e.g. older Safari/Firefox):
 * - waits up to 12 s on FLV before falling back to HLS (45 s total on HLS);
 * - when the bus loses 4G, shows "Reconnecting…" and keeps trying for 2 min instead of failing;
 * - stops downloading while the screen is hidden (tab in background, phone locked) and comes back at live;
 * - video only: live picture with a LIVE label and a full-screen button.
 * Links come from GET /api/transport-manager/buses/:busId/live-url (managers only, audit-logged).
 */
/** Lagaam's HLS server answers 404 until the recorder starts sending (often 5–20 s on 4G), so keep asking. */
const START_RETRY = { maxNumRetry: 10, retryDelayMs: 2000, maxRetryDelayMs: 3000 };
const FLV_FIRST_FRAME_MS = 12_000;
const GIVE_UP_MS = 45_000;
/** After the first picture: reconnect every 4 s for up to 2 minutes (tunnels, hills, weak 4G). */
const RECONNECT_EVERY_MS = 4_000;
const RECONNECT_FOR_MS = 120_000;
/** Link without the Lagaam session, safe for logs. */
const safeUrl = (u?: string) => {
  try {
    const x = new URL(u || "");
    return `${x.protocol}//${x.host}${x.pathname}`;
  } catch {
    return "";
  }
};
/* eslint-disable @typescript-eslint/no-explicit-any */
// hls.js loaders with the repairs. Typed loosely: hls.js loader types are internal.
const BaseLoader = Hls.DefaultConfig.loader as any;
/** Video parts: remove the H.264 delimiters that break H.265 decoding. */
class RecorderFragLoader extends BaseLoader {
  load(context: any, config: any, callbacks: any) {
    const onSuccess = callbacks.onSuccess;
    callbacks.onSuccess = (response: any, stats: any, ctx: any, net: any) => {
      if (response?.data instanceof ArrayBuffer) stripH264Aud(new Uint8Array(response.data));
      onSuccess(response, stats, ctx, net);
    };
    super.load(context, config, callbacks);
  }
}
/** Playlists: Lagaam's "server is busy" JSON (HTTP 200) becomes a retryable 503 instead of a fatal parse error. */
class RecorderPlaylistLoader extends BaseLoader {
  load(context: any, config: any, callbacks: any) {
    const onSuccess = callbacks.onSuccess;
    callbacks.onSuccess = (response: any, stats: any, ctx: any, net: any) => {
      if (!isHlsPlaylist(response?.data)) {
        callbacks.onError({ code: 503, text: "server busy" }, ctx, net, stats);
        return;
      }
      onSuccess(response, stats, ctx, net);
    };
    super.load(context, config, callbacks);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
type Probe = { status: number; playlist: boolean; segments: number; segmentScheme: string | null };
/** Plain reason from the server-side check (live-url?probe=1). */
function probeReason(p: Probe | null): string | null {
  if (!p) return null;
  if (p.status === 0) return "The video server did not answer.";
  if (p.status === 404) return "The recorder has not started sending video for this camera.";
  if (p.status === 401 || p.status === 403) return "The video server refused the request.";
  if (p.status >= 400) return `The video server answered with error ${p.status}.`;
  if (!p.playlist || p.segments === 0) return "The recorder is not sending video yet.";
  return null;
}
/** One JPEG of the picture now on screen, or null when nothing is playing. */
export async function grabFrame(video: HTMLVideoElement | null): Promise<Blob | null> {
  if (!video || video.readyState < 2 || !video.videoWidth) return null;
  const c = document.createElement("canvas");
  c.width = video.videoWidth;
  c.height = video.videoHeight;
  c.getContext("2d")?.drawImage(video, 0, 0);
  return new Promise((res) => c.toBlob(res, "image/jpeg", 0.9));
}
type MpegtsLivePlayer = {
  attachMediaElement(v: HTMLMediaElement): void;
  load(): void;
  unload(): void;
  detachMediaElement(): void;
  destroy(): void;
  on(e: string, f: (...a: unknown[]) => void): void;
};
export function LivePlayer({
  src,
  flvSrc,
  probeUrl,
  videoRef: outerRef,
  onPlayingChange,
}: {
  src: string;
  /** Optional HTTPS HTTP-FLV live stream (tried first via mpegts.js; falls back to HLS `src`). */
  flvSrc?: string | null;
  probeUrl?: string;
  videoRef?: React.MutableRefObject<HTMLVideoElement | null>;
  /** True while a picture is showing (enables "Take picture"). */
  onPlayingChange?: (playing: boolean) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<"connecting" | "playing" | "reconnecting" | "failed">("connecting");
  const [error, setError] = useState<string | null>(null);
  const [useHlsFallback, setUseHlsFallback] = useState(false);
  const onPlayingRef = useRef(onPlayingChange);
  onPlayingRef.current = onPlayingChange;
  useEffect(() => {
    setUseHlsFallback(false);
  }, [src, flvSrc]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (outerRef) outerRef.current = video;
    let disposed = false;
    let current: typeof status = "connecting";
    const show = (s: typeof status) => {
      if (disposed) return;
      current = s;
      setStatus(s);
      onPlayingRef.current?.(s === "playing");
    };
    setError(null);
    show("connecting");
    const explain = async (fallback: string) => {
      if (!probeUrl) return fallback;
      try {
        const d = await (await fetch(probeUrl, { cache: "no-store" })).json();
        return probeReason(d.probe) ?? fallback;
      } catch {
        return fallback;
      }
    };
    const failWith = (why: string, log: string, kind: "live-hls" | "live-flv" = "live-hls") => {
      if (disposed) return;
      show("failed");
      setError("Checking why…");
      void explain(why).then((m) => !disposed && setError(m));
      reportClientError(new Error(`Live video failed: ${log}`), kind);
    };
    // Short waits are normal on 4G: say "Reconnecting" only after 3 s without a picture.
    let waitTimer = 0;
    const onPlaying = () => {
      window.clearTimeout(waitTimer);
      show("playing");
    };
    const onWaiting = () => {
      window.clearTimeout(waitTimer);
      waitTimer = window.setTimeout(() => current === "playing" && show("reconnecting"), 3000);
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    const detach = () => {
      window.clearTimeout(waitTimer);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
    };
    // Primary path: HTTP-FLV live stream via mpegts.js (~1-3 s behind live). Fall back to HLS if unsupported or
    // if FLV fails before the first picture.
    if (flvSrc && !useHlsFallback) {
      let player: MpegtsLivePlayer | null = null;
      let hasPlayed = false;
      let lostAt = 0;
      let reconnectTimer = 0;
      let firstFrameTimer = 0;
      const destroyFlv = () => {
        window.clearTimeout(firstFrameTimer);
        window.clearTimeout(reconnectTimer);
        try {
          player?.destroy();
        } catch {
          /* already gone */
        }
        player = null;
      };
      const fallbackToHls = () => {
        if (disposed || hasPlayed) return;
        destroyFlv();
        setUseHlsFallback(true);
      };
      let mpegtsMod: typeof import("mpegts.js").default | null = null;
      const mountFlv = () => {
        if (disposed || !mpegtsMod) return;
        destroyFlv();
        const p = mpegtsMod.createPlayer(
          { type: "flv", isLive: true, url: flvSrc, hasAudio: false, hasVideo: true },
          {
            enableWorker: true,
            enableStashBuffer: false,
            liveBufferLatencyChasing: true,
            liveBufferLatencyMaxLatency: 3.5,
            liveBufferLatencyMinRemain: 0.8,
            autoCleanupSourceBuffer: true,
          }
        ) as unknown as MpegtsLivePlayer;
        player = p;
        p.on(mpegtsMod.Events.ERROR, (type, detail) => {
          if (disposed || player !== p) return;
          if (!hasPlayed) {
            fallbackToHls();
            return;
          }
          if (!lostAt) lostAt = Date.now();
          if (Date.now() - lostAt > RECONNECT_FOR_MS) {
            destroyFlv();
            failWith("Lost the connection to the bus for 2 minutes. Press Try again when it has signal.", `flv lost: ${String(type)} ${String(detail)}`, "live-flv");
            return;
          }
          show("reconnecting");
          window.clearTimeout(reconnectTimer);
          reconnectTimer = window.setTimeout(() => !disposed && !document.hidden && mountFlv(), RECONNECT_EVERY_MS);
        });
        p.attachMediaElement(video);
        p.load();
        video.play().catch(() => {});
        if (!hasPlayed) {
          firstFrameTimer = window.setTimeout(() => {
            if (!hasPlayed && player === p) fallbackToHls();
          }, FLV_FIRST_FRAME_MS);
        }
      };
      const onFirstPlay = () => {
        hasPlayed = true;
        lostAt = 0;
        window.clearTimeout(firstFrameTimer);
      };
      video.addEventListener("playing", onFirstPlay);
      const onFlvVisibility = () => {
        if (document.hidden) {
          destroyFlv();
          video.pause();
        } else if (mpegtsMod) {
          show("reconnecting");
          mountFlv();
        }
      };
      document.addEventListener("visibilitychange", onFlvVisibility);
      void import("mpegts.js")
        .then((m) => {
          if (disposed) return;
          const lib = m.default;
          if (!lib.isSupported() || !lib.getFeatureList().mseH265Playback) {
            fallbackToHls();
            return;
          }
          mpegtsMod = lib;
          if (!document.hidden) mountFlv();
        })
        .catch(() => fallbackToHls());
      return () => {
        disposed = true;
        video.removeEventListener("playing", onFirstPlay);
        document.removeEventListener("visibilitychange", onFlvVisibility);
        destroyFlv();
        detach();
        onPlayingRef.current?.(false);
      };
    }
    if (!Hls.isSupported()) {
      // Old iPhones (before iOS 17.1) have no Media Source: try the built-in HLS player.
      if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = src;
        video.play().catch(() => {});
        const onError = () => failWith("This phone could not play the bus video. Update the phone, or use a computer.", "native HLS error");
        video.addEventListener("error", onError);
        return () => {
          disposed = true;
          detach();
          video.removeEventListener("error", onError);
          video.removeAttribute("src");
          video.load();
        };
      }
      failWith("This browser cannot play live video. Use Chrome, Edge or Safari.", "no MSE");
      return detach;
    }
    // The bus cameras send H.265: the device needs a hardware H.265 decoder (most phones and computers since 2017).
    if (typeof MediaSource !== "undefined" && !MediaSource.isTypeSupported(LAGAAM_HEVC_CODEC)) {
      failWith("This device cannot play the bus cameras' video format (H.265). Try another phone or a computer.", "no HEVC");
      return detach;
    }
    const policy = { maxTimeToFirstByteMs: 10_000, maxLoadTimeMs: 20_000, timeoutRetry: START_RETRY, errorRetry: START_RETRY };
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      // Parts are 3 s and arrive over the bus's 4G in real time, so 6 s behind live stalled every few seconds
      // (measured on Bus 4). 12 s (4 parts) plays smoothly; catch up gently when more than 30 s behind.
      liveSyncDuration: 12,
      liveMaxLatencyDuration: 30,
      maxLiveSyncPlaybackRate: 1.25,
      maxBufferHole: 1,
      // Small buffers: a live picture needs no long history, and less memory on phones.
      maxBufferLength: 20,
      maxMaxBufferLength: 30,
      backBufferLength: 10,
      fLoader: RecorderFragLoader as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      pLoader: RecorderPlaylistLoader as any, // eslint-disable-line @typescript-eslint/no-explicit-any
      manifestLoadPolicy: { default: policy },
      playlistLoadPolicy: { default: policy },
      fragLoadPolicy: { default: { ...policy, maxLoadTimeMs: 30_000 } },
    });
    const progress = { stage: "requesting playlist", last: "", frags: 0 };
    let hasPlayed = false;
    let lostAt = 0;
    let reconnectTimer = 0;
    let mediaRecoveries = 0;
    hls.on(Hls.Events.LEVEL_LOADED, (_e, d) => (progress.stage = `playlist (${d.details.fragments.length} parts)`));
    hls.on(Hls.Events.FRAG_LOADED, () => {
      progress.frags++;
      progress.stage = "video arriving";
      lostAt = 0;
    });
    const giveUp = window.setTimeout(() => {
      if (hasPlayed) return;
      hls.destroy();
      failWith(
        progress.frags > 0 ? "Video arrives but this device cannot show it." : "No video from the recorder after 45 seconds. The bus may have weak 4G. Try again.",
        `${progress.stage}; ${progress.last}; frags=${progress.frags}`
      );
    }, GIVE_UP_MS);
    video.addEventListener(
      "playing",
      () => {
        hasPlayed = true;
        window.clearTimeout(giveUp);
      },
      { once: true }
    );
    // Screen hidden: stop downloading (saves the bus's 4G); visible again: continue from live.
    const onVisibility = () => {
      if (document.hidden) {
        hls.stopLoad();
        video.pause();
      } else {
        hls.startLoad(-1);
        const live = hls.liveSyncPosition;
        if (live != null) video.currentTime = live;
        video.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
    hls.on(Hls.Events.ERROR, (_e, data) => {
      const http = data.response?.code;
      progress.last = `${data.details}${http != null ? ` HTTP ${http}` : ""} ${safeUrl(data.url ?? data.frag?.url ?? data.context?.url)}`.trim();
      if (!data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 3) {
        mediaRecoveries++;
        hls.recoverMediaError();
        return;
      }
      if (!hasPlayed) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) return; // the 45 s timer decides
        window.clearTimeout(giveUp);
        hls.destroy();
        failWith("This device could not show the video. Try again.", `${progress.stage}; ${progress.last}`);
        return;
      }
      // Was playing: the bus lost 4G. Keep trying for 2 minutes.
      if (!lostAt) lostAt = Date.now();
      if (Date.now() - lostAt > RECONNECT_FOR_MS) {
        hls.destroy();
        failWith("Lost the connection to the bus for 2 minutes. Press Try again when it has signal.", `lost: ${progress.last}`);
        return;
      }
      show("reconnecting");
      window.clearTimeout(reconnectTimer);
      reconnectTimer = window.setTimeout(() => {
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
        else hls.startLoad(-1);
      }, RECONNECT_EVERY_MS);
    });
    hls.loadSource(src);
    hls.attachMedia(video);
    return () => {
      disposed = true;
      window.clearTimeout(giveUp);
      window.clearTimeout(reconnectTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      detach();
      hls.destroy();
      onPlayingRef.current?.(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, flvSrc, useHlsFallback]);
  return (
    <div className="relative w-full h-full flex items-center justify-center bg-black">
      {/* No controls: a live camera has nothing to seek, pause or unmute. */}
      <video ref={videoRef} crossOrigin="anonymous" autoPlay muted playsInline disablePictureInPicture disableRemotePlayback className="w-full h-full object-contain bg-black" />
      {status === "playing" && (
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-xs font-semibold text-white">
          <span aria-hidden className="w-2 h-2 rounded-full bg-danger animate-pulse" /> LIVE
        </span>
      )}
      <button
        type="button"
        aria-label="Full screen"
        title="Full screen"
        onClick={() => {
          const box = videoRef.current?.parentElement;
          if (document.fullscreenElement) void document.exitFullscreen();
          else if (box?.requestFullscreen) void box.requestFullscreen();
          else (videoRef.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
        }}
        className="absolute bottom-3 right-3 w-11 h-11 rounded-xl bg-black/60 text-white inline-flex items-center justify-center hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Maximize aria-hidden className="w-5 h-5" />
      </button>
      {(status === "connecting" || status === "reconnecting") && (
        <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90 text-sm pointer-events-none bg-black/30">
          <Loader2 aria-hidden className="w-6 h-6 animate-spin" />
          <span>{status === "connecting" ? "Connecting to the bus… up to 20 seconds." : "Weak signal on the bus. Reconnecting…"}</span>
        </div>
      )}
      {status === "failed" && error && (
        <div role="alert" className="absolute inset-x-4 bottom-4 rounded-xl bg-black/80 border border-white/20 px-3 py-2 text-sm text-white flex items-center gap-2">
          <AlertCircle aria-hidden className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
