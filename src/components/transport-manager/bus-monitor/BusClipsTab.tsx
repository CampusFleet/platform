"use client";

import React, { useState } from "react";
import { Download, Film, PlusCircle } from "lucide-react";
import type { BusVideoClip } from "@/lib/manager/bus-monitor";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, Input, Select } from "@/components/ui";
const CLIP_STATUS: Record<string, { label: string; tone: "green" | "red" | "amber" | "neutral" }> = {
  READY: { label: "Ready", tone: "green" },
  FAILED: { label: "Failed", tone: "red" },
  DOWNLOADING: { label: "Downloading", tone: "amber" },
  REQUESTED: { label: "Requested", tone: "neutral" },
  PENDING: { label: "Pending", tone: "neutral" },
};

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
          title="Download a 1080p clip from the bus SD card"
          subtitle="Ask the recorder for a recording of up to 30 minutes"
        />
        {!migrationReady && (
          <Alert tone="warning" title="Database update needed" className="mb-3">
            Apply <code className="font-mono">20261130_mdvr_device_config.sql</code> before requesting clips.
          </Alert>
        )}
        {feedback && (
          <Alert tone={feedback.ok ? "success" : "danger"} className="mb-3">
            {feedback.text}
          </Alert>
        )}
        <form onSubmit={handleRequest} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label="Camera">
              <Select value={channel} onChange={(e) => setChannel(e.target.value as any)}>
                <option value="CH1">CH1 · Door</option>
                <option value="CH2">CH2 · Overhead aisle</option>
                <option value="CH3">CH3 · Rear</option>
                <option value="CH4">CH4 · Aux</option>
              </Select>
            </Field>
            <Field label="Resolution">
              <Select value={resolution} onChange={(e) => setResolution(e.target.value as any)}>
                <option value="1080P">1080p (SD card HD)</option>
                <option value="720P">720p (sub-stream)</option>
              </Select>
            </Field>
            <Field label="Start time (IST)" required>
              <Input type="datetime-local" required value={startLocal} onChange={(e) => setStartLocal(e.target.value)} />
            </Field>
            <Field label="End time (IST)" required>
              <Input type="datetime-local" required value={endLocal} onChange={(e) => setEndLocal(e.target.value)} />
            </Field>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <Field label="Reason (optional)" className="flex-1">
              <Input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Stop, incident or reason"
                autoComplete="off"
              />
            </Field>
            <Button type="submit" loading={submitting} disabled={!migrationReady}>
              {!submitting && <PlusCircle aria-hidden className="w-4 h-4" />} Request clip
            </Button>
          </div>
        </form>
      </Card>
      <Card>
        <CardHeader
          icon={<Download className="w-5 h-5" />}
          title="Requested clips"
          subtitle="1080p recordings pulled from the recorder's SD card"
        />
        {clips.length === 0 ? (
          <EmptyState icon={<Film className="w-5 h-5" />} title="No clips requested yet">
            Use the form above to pull a recording for evidence.
          </EmptyState>
        ) : (
          <ul className="space-y-2">
            {clips.map((clip) => (
              <li
                key={clip.id}
                className="p-3 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm min-w-0"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">
                      {clip.channel} · {clip.resolution}
                    </Badge>
                    <Badge tone={CLIP_STATUS[clip.status]?.tone ?? "neutral"}>{CLIP_STATUS[clip.status]?.label ?? clip.status}</Badge>
                    <span className="text-xs text-muted-foreground">{formatBytes(clip.fileSizeBytes)}</span>
                  </div>
                  <p className="font-medium text-foreground truncate">
                    {new Date(clip.startedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" })} →{" "}
                    {new Date(clip.endedAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}
                  </p>
                  {clip.notes && <p className="text-xs text-muted-foreground truncate">{clip.notes}</p>}
                  {clip.error && <p className="text-xs text-danger truncate">{clip.error}</p>}
                </div>
                {clip.status === "READY" && clip.blobUrl && (
                  <a
                    href={clip.blobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-semibold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Download aria-hidden className="w-4 h-4" /> Download MP4
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
