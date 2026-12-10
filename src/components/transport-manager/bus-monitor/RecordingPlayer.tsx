"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2, Maximize, Pause, Play, RotateCcw, RotateCw, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/components/ui";
import { reportClientError } from "@/lib/client/report-error";
/**
 * Plays one recording from the bus recorder's disk (Lagaam HTTPS FLV: H.265 1080p + sound) with mpegts.js
 * (Apache-2.0). The stream cannot be seeked in the browser, so jumping (timeline, ±10 s) asks our server for
 * a new link that starts at that point (Lagaam PLAYBEG). Times shown are the recorder's clock (IST).
 * The bus sends recordings over 4G at about 0.7–0.9 Mbps for 1.4 Mbps video, so it pauses to load now and then.
 * The recorder sometimes leaves a request hanging for about a minute while a new one answers in 2 s
 * (measured on Bus 4), so when no picture comes within 10 s the player asks again, up to 4 times.
 */
const RETRY_AFTER_MS = 10_000;
const MAX_TRIES = 4;
type MpegtsPlayer = { attachMediaElement(v: HTMLMediaElement): void; load(): void; destroy(): void; on(e: string, f: (...a: unknown[]) => void): void };
const clock = (s: number) => {
  const t = ((Math.floor(s) % 86400) + 86400) % 86400;
  return [Math.floor(t / 3600), Math.floor((t % 3600) / 60), t % 60].map((n) => String(n).padStart(2, "0")).join(":");
};
export function RecordingPlayer({ busId, date, channel, startS, endS, title }: { busId: number; date: string; channel: string; startS: number; endS: number; title: string }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playerRef = useRef<MpegtsPlayer | null>(null);
  const duration = Math.max(1, endS - startS);
  /** Seconds into the file where the current stream starts. */
  const [base, setBase] = useState(0);
  const [pos, setPos] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const watchdog = useRef(0);
  const destroy = () => {
    window.clearTimeout(watchdog.current);
    try {
      playerRef.current?.destroy();
    } catch {
      /* already gone */
    }
    playerRef.current = null;
  };
  const open = useCallback(
    async (offsetS: number, attempt = 1) => {
      const video = videoRef.current;
      if (!video) return;
      destroy();
      setError(null);
      setLoading(true);
      setRetrying(attempt > 1);
      setPos(offsetS);
      try {
        const r = await fetch(`/api/transport-manager/buses/${busId}/recordings/play?date=${date}&channel=${channel}&startS=${startS}&offsetS=${Math.floor(offsetS)}`, { cache: "no-store" });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.error || "Could not open the recording.");
        const mpegts = (await import("mpegts.js")).default;
        if (!mpegts.getFeatureList().mseH265Playback) throw new Error("This device cannot play the recorder's video format (H.265). Try another phone or a computer.");
        const p = mpegts.createPlayer(
          { type: "flv", isLive: false, url: d.url, hasAudio: true, hasVideo: true },
          { enableWorker: true, enableStashBuffer: true, lazyLoad: false, autoCleanupSourceBuffer: true }
        ) as unknown as MpegtsPlayer;
        p.on(mpegts.Events.ERROR, (type, detail) => {
          setError("The recording stopped loading. The bus may have weak 4G. Press play to try again.");
          setLoading(false);
          reportClientError(new Error(`Recording playback failed: ${String(type)} ${String(detail)}`), "recording-flv");
        });
        playerRef.current = p;
        setBase(d.offsetS ?? offsetS);
        p.attachMediaElement(video);
        p.load();
        video.play().catch(() => {});
        // No picture yet: the recorder may be holding this request. Ask again.
        const startedAt = video.currentTime;
        watchdog.current = window.setTimeout(() => {
          if (playerRef.current !== p || video.currentTime > startedAt + 0.1) return;
          if (attempt < MAX_TRIES) void open(offsetS, attempt + 1);
          else {
            destroy();
            setLoading(false);
            setError("The recorder did not send this recording. The bus may have weak 4G. Press play to try again.");
          }
        }, RETRY_AFTER_MS);
      } catch (e) {
        setError((e as Error).message);
        setLoading(false);
      }
    },
    [busId, date, channel, startS]
  );
  useEffect(() => {
    void open(0);
    return destroy;
  }, [open]);
  // Picture and position.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onTime = () => setPos(base + v.currentTime);
    const onPlaying = () => {
      setLoading(false);
      setPaused(false);
    };
    const onWaiting = () => setLoading(true);
    const onPause = () => setPaused(true);
    v.addEventListener("timeupdate", onTime);
    v.addEventListener("playing", onPlaying);
    v.addEventListener("waiting", onWaiting);
    v.addEventListener("pause", onPause);
    return () => {
      v.removeEventListener("timeupdate", onTime);
      v.removeEventListener("playing", onPlaying);
      v.removeEventListener("waiting", onWaiting);
      v.removeEventListener("pause", onPause);
    };
  }, [base]);
  const jump = (to: number) => void open(Math.min(Math.max(0, to), duration - 5));
  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (error || !playerRef.current) return jump(pos);
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };
  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (boxRef.current?.requestFullscreen) void boxRef.current.requestFullscreen();
    else (videoRef.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  };
  const shown = drag ?? pos;
  const btn = "w-11 h-11 shrink-0 rounded-xl inline-flex items-center justify-center text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <div ref={boxRef} className="rounded-2xl overflow-hidden bg-black w-full">
      <div className="relative aspect-video w-full max-h-[60dvh]">
        <video ref={videoRef} muted playsInline disablePictureInPicture disableRemotePlayback onClick={togglePlay} className="w-full h-full object-contain bg-black" aria-label={title} />
        {loading && !error && (
          <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90 text-sm pointer-events-none bg-black/30">
            <Loader2 aria-hidden className="w-6 h-6 animate-spin" />
            <span>{retrying ? "Still loading from the bus… asking again" : "Loading from the bus…"}</span>
          </div>
        )}
        {error && (
          <div role="alert" className="absolute inset-x-4 top-4 rounded-xl bg-black/80 border border-white/20 px-3 py-2 text-sm text-white flex items-center gap-2">
            <AlertCircle aria-hidden className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
      {/* Controls: play/pause, ±10 s, timeline in recorder time, sound, full screen. */}
      <div className="bg-neutral-950 text-white px-2 py-2 space-y-1">
        <input
          type="range"
          min={0}
          max={duration}
          step={1}
          value={Math.min(shown, duration)}
          aria-label="Position in the recording"
          aria-valuetext={clock(startS + shown)}
          onChange={(e) => setDrag(Number(e.target.value))}
          onPointerUp={() => drag != null && (jump(drag), setDrag(null))}
          onKeyUp={(e) => ["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key) && drag != null && (jump(drag), setDrag(null))}
          className="w-full h-2 accent-primary cursor-pointer"
        />
        <div className="flex items-center gap-1">
          <button type="button" className={btn} onClick={togglePlay} aria-label={paused || error ? "Play" : "Pause"} title={paused || error ? "Play" : "Pause"}>
            {paused || error ? <Play aria-hidden className="w-5 h-5" /> : <Pause aria-hidden className="w-5 h-5" />}
          </button>
          <button type="button" className={btn} onClick={() => jump(pos - 10)} aria-label="Back 10 seconds" title="Back 10 seconds">
            <RotateCcw aria-hidden className="w-5 h-5" />
          </button>
          <button type="button" className={btn} onClick={() => jump(pos + 10)} aria-label="Forward 10 seconds" title="Forward 10 seconds">
            <RotateCw aria-hidden className="w-5 h-5" />
          </button>
          <span className="min-w-0 truncate text-xs sm:text-sm tabular-nums text-white/90 px-1">
            {clock(startS + shown)} <span className="text-white/50">/ {clock(endS)}</span>
          </span>
          <span className="flex-1" />
          <button type="button" className={btn} onClick={toggleMute} aria-label={muted ? "Sound on" : "Sound off"} title={muted ? "Sound on" : "Sound off"}>
            {muted ? <VolumeX aria-hidden className="w-5 h-5" /> : <Volume2 aria-hidden className="w-5 h-5" />}
          </button>
          <button type="button" className={cn(btn)} onClick={fullscreen} aria-label="Full screen" title="Full screen">
            <Maximize aria-hidden className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
