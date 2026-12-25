"use client";
import React, { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { GuideVideo as GuideVideoData } from "@/lib/guides/videos";
import { cn } from "@/components/ui";

/** Phones get the 9:16 file; everything wider the 16:9 one. */
const PORTRAIT_QUERY = "(max-width: 640px)";

/**
 * One "How the portal works" video. Native controls, never autoplay or loop; only metadata loads until play.
 * SSR renders the landscape file; the portrait file is picked after mount on narrow screens (and follows resizes).
 * Captions are burnt into the video, so there is no <track>.
 */
export function GuideVideo({ video, onEnded, compact = false }: { video: GuideVideoData; onEnded?: () => void; compact?: boolean }) {
  const [portrait, setPortrait] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(PORTRAIT_QUERY);
    const apply = () => setPortrait(mq.matches);
    apply();
    mq.addEventListener?.("change", apply);
    return () => mq.removeEventListener?.("change", apply);
  }, []);
  const file = portrait ? video.portrait : video.landscape;
  useEffect(() => setFailed(false), [file.url]);
  return (
    <figure className="space-y-2">
      {failed ? (
        <div role="alert" className="flex items-start gap-2 rounded-2xl border border-border bg-subtle p-4 text-sm text-foreground">
          <AlertTriangle aria-hidden className="w-5 h-5 shrink-0 text-warning" />
          <span>Video could not load. The steps below show the same.</span>
        </div>
      ) : (
        <video
          key={file.url}
          src={file.url}
          poster={file.poster}
          controls
          playsInline
          preload="metadata"
          aria-label={video.title}
          onEnded={onEnded}
          onError={() => setFailed(true)}
          className={cn(
            "block w-full mx-auto rounded-2xl bg-black object-contain",
            portrait ? "aspect-[9/16]" : "aspect-video",
            compact ? (portrait ? "max-h-[50dvh]" : "max-h-[40dvh]") : portrait ? "max-h-[70dvh]" : "max-h-[60dvh]"
          )}
        />
      )}
      <figcaption className="text-xs text-muted-foreground">
        {compact && <span className="font-medium text-foreground">{video.title}. </span>}
        Captions are in the video.
      </figcaption>
    </figure>
  );
}
