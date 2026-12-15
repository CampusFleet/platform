"use client";
import React from "react";
import { ExternalLink, MapPin } from "lucide-react";
import { cn } from "@/components/ui";
import { accuracyLabel, mapPreview, mapsUrl, type SharedLocation } from "@/lib/chat/location";

const W = 256;
const H = 144;

/** A shared location in a chat bubble: small map with a pin; tapping opens the place in the maps app. */
export function ChatLocationCard({ location, isMe, senderName, time }: { location: SharedLocation; isMe: boolean; senderName: string; time: React.ReactNode }) {
  const preview = mapPreview(location, W, H);
  const acc = accuracyLabel(location);
  return (
    <div
      className={cn(
        "w-[256px] max-w-[calc(100%-3rem)] rounded-2xl overflow-hidden border shadow-sm min-w-0",
        isMe ? "bg-primary text-primary-foreground border-primary rounded-tr-md" : "bg-card border-border text-foreground rounded-tl-md"
      )}
    >
      <a
        href={mapsUrl(location)}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${senderName}'s location in Maps`}
        className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative overflow-hidden bg-subtle" style={{ height: H }}>
          {preview.tiles.map((t) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={t.url} src={t.url} alt="" width={256} height={256} loading="lazy" draggable={false} className="absolute max-w-none select-none" style={{ left: t.left, top: t.top }} />
          ))}
          <MapPin
            aria-hidden
            className="absolute w-8 h-8 text-danger fill-danger/30 drop-shadow"
            style={{ left: preview.pinX - 16, top: preview.pinY - 30 }}
          />
          <span className="absolute bottom-0 right-0 px-1 text-xs leading-4 bg-white/80 text-black">© OpenStreetMap</span>
        </div>
        <div className="px-3 py-2 flex items-center gap-2 min-w-0">
          <MapPin aria-hidden className="w-4 h-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold truncate">Location</p>
            <p className={cn("text-xs truncate tabular-nums", isMe ? "opacity-80" : "text-muted-foreground")}>
              {location.latitude.toFixed(5)}, {location.longitude.toFixed(5)}
              {acc ? ` · ${acc}` : ""}
            </p>
          </div>
          <ExternalLink aria-hidden className="w-4 h-4 shrink-0 opacity-80" />
        </div>
      </a>
      <div className={cn("px-3 pb-2 text-xs text-right tabular-nums", isMe ? "opacity-80" : "text-muted-foreground")}>{time}</div>
    </div>
  );
}
