"use client";

import React, { useState } from "react";
import { Download, Film, PlusCircle } from "lucide-react";
import type { BusVideoClip } from "@/lib/manager/bus-monitor";
import { Badge, Button, Card, CardHeader, EmptyState } from "@/components/ui";

function formatBytes(bytes: number | null) {
  if (!bytes) return "Size pending";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function localDatetimeDefault(offsetMinutes: number) {
  const d = new Date(Date.now() + offsetMinutes * 60_000 + 5.5 * 3600_000);
  return d.toISOString().slice(0, 16);
}

export function BusClipsTab({
  busId,
  migrationReady,
  clips,
  onRefresh,
}: {
  busId: number;
  migrationReady: boolean;
  clips: BusVideoClip[];
  onRefresh: () => Promise<void>;
}) {
  const [channel, setChannel] = useState<"CH1" | "CH2" | "CH3" | "CH4">("CH2");
  const [resolution, setResolution] = useState<"1080P" | "720P">("1080P");
  const [startLocal, setStartLocal] = useState(() => localDatetimeDefault(-10));
  const [endLocal, setEndLocal] = useState(() => localDatetimeDefault(0));
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const startedAt = `${startLocal}:00+05:30`;
      const endedAt = `${endLocal}:00+05:30`;
      const res = await fetch(`/api/transport-manager/buses/${busId}/clips`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          channel,
          resolution,
          startedAt,
          endedAt,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data?.error || "Failed to queue clip download." });
      } else {
        setFeedback({
          ok: true,
          text: `Queued ${resolution} clip request on ${channel}. The MDVR bridge will upload it when connected.`,
        });
        setNotes("");
        await onRefresh();
      }
    } catch (err: any) {
      setFeedback({ ok: false, text: err?.message || "Network error." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          icon={<Film className="w-5 h-5" />}
          title="Download 1080p Clip from Bus SD Card"
          subtitle="Queue a time-bounded recording pull from the MDVR SD card (up to 30 min per clip)"
        />

        {!migrationReady && (
          <div className="mb-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-2.5 text-xs text-amber-800 dark:text-amber-200">
            Apply <code className="font-mono">20261130_mdvr_device_config.sql</code> before submitting clip download requests.
          </div>
        )}

        {feedback && (
          <div
            className={`mb-3 rounded-xl border p-2.5 text-xs font-semibold ${
              feedback.ok
                ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200"
                : "border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200"
            }`}
          >
            {feedback.text}
          </div>
        )}

        <form onSubmit={handleRequest} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Channel</span>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
              >
                <option value="CH1">CH1 · Door</option>
                <option value="CH2">CH2 · Overhead Aisle</option>
                <option value="CH3">CH3 · Rear</option>
                <option value="CH4">CH4 · Aux</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Resolution</span>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as any)}
                className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
              >
                <option value="1080P">1080P (SD Card HD)</option>
                <option value="720P">720P (Sub-stream)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">Start Time (IST)</span>
              <input
                type="datetime-local"
                required
                value={startLocal}
                onChange={(e) => setStartLocal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-gray-600 dark:text-gray-400">End Time (IST)</span>
              <input
                type="datetime-local"
                required
                value={endLocal}
                onChange={(e) => setEndLocal(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
              />
            </label>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Reason / stop / incident reference (optional)..."
              className="flex-1 px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
            />
            <Button type="submit" size="sm" loading={submitting} disabled={!migrationReady}>
              <PlusCircle className="w-3.5 h-3.5" /> Queue 1080p Clip
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader
          icon={<Download className="w-5 h-5" />}
          title="Requested & Downloaded Clips"
          subtitle="Selective 1080p recordings pulled from MDVR SD storage"
        />

        {clips.length === 0 ? (
          <EmptyState icon={<Film className="w-7 h-7" />} title="No clips requested yet">
            Use the form above to pull a 1080p recording segment for evidence audit.
          </EmptyState>
        ) : (
          <div className="space-y-2">
            {clips.map((clip) => (
              <div
                key={clip.id}
                className="p-3 rounded-xl border border-gray-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">
                      {clip.channel} · {clip.resolution}
                    </Badge>
                    <Badge
                      tone={
                        clip.status === "READY"
                          ? "green"
                          : clip.status === "FAILED"
                          ? "red"
                          : clip.status === "DOWNLOADING"
                          ? "amber"
                          : "neutral"
                      }
                    >
                      {clip.status}
                    </Badge>
                    <span className="text-gray-500">{formatBytes(clip.fileSizeBytes)}</span>
                  </div>
                  <p className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                    {new Date(clip.startedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })} →{" "}
                    {new Date(clip.endedAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}
                  </p>
                  {clip.notes && <p className="text-gray-500 truncate">{clip.notes}</p>}
                  {clip.error && <p className="text-rose-500 truncate">{clip.error}</p>}
                </div>

                {clip.status === "READY" && clip.blobUrl && (
                  <a
                    href={clip.blobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" /> Download MP4
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

