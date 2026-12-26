"use client";

import React, { useState } from "react";
import { AlertTriangle, PlayCircle } from "lucide-react";
import { Card, cn } from "@/components/ui";
import type { SetupVideo as SetupVideoData } from "@/lib/rfid-reader/shared/api-types";

/** The RFID reader setup video (wiring, USB setup, giving cards). Never autoplays; only metadata loads until play. */
export function SetupVideo({ video, compact = false }: { video: SetupVideoData; compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <Card className="space-y-2">
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <PlayCircle aria-hidden className="w-4 h-4 text-primary" />
        {video.title} · {Math.max(1, Math.round(video.durationSec / 60))} min
      </p>
      {failed ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-foreground">
          <AlertTriangle aria-hidden className="w-4 h-4 shrink-0 text-warning" /> The video could not load. The steps on this page show the same.
        </p>
      ) : (
        <video
          src={video.url}
          poster={video.posterUrl ?? undefined}
          controls
          playsInline
          preload="metadata"
          aria-label={video.title}
          onError={() => setFailed(true)}
          className={cn("block w-full rounded-xl bg-black aspect-video object-contain", compact ? "max-h-[40dvh]" : "max-h-[60dvh]")}
        />
      )}
      <p className="text-xs text-muted-foreground">Captions are in the video.</p>
    </Card>
  );
}
