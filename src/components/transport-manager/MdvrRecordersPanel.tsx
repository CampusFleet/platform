"use client";

import React, { useCallback, useState } from "react";
import { Link2, Video } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Select } from "@/components/ui";

/** Shape returned by GET /api/transport-manager/mdvr/devices (see discoverDevices in src/lib/mdvr/sync.ts). */
interface Recorder {
  deviceId: string;
  plate: string;
  channels: string[];
  linkedBusId: number | null;
  suggestedBusId: number | null;
  suggestedBusNumber: number | null;
}

/**
 * Lagaam (CMSV6) recorders: lists what the Lagaam account can see and links each recorder to a CampusFleet bus.
 * The bus is suggested from the plate name Lagaam reports (e.g. "Bus4" → Bus 4); the manager confirms.
 */
export default function MdvrRecordersPanel({
  buses,
  onLinked,
}: {
  buses: { id: number; busNumber: number }[];
  onLinked: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<Recorder[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/transport-manager/mdvr/devices", { cache: "no-store" });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.error || "Could not load recorders.");
      setConfigured(Boolean(data.configured));
      setDevices(Array.isArray(data.devices) ? data.devices : []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const link = async (d: Recorder, busId: number) => {
    setSaving(d.deviceId);
    setError(null);
    try {
      const res = await fetch("/api/transport-manager/mdvr/devices", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId: d.deviceId, busId }),
      });
      const data = await res.json();
      if (!data?.success) throw new Error(data?.error || "Could not link recorder.");
      await load();
      onLinked();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const busLabel = (id: number | null) => {
    const b = buses.find((x) => x.id === id);
    return b ? `Bus ${b.busNumber}` : "a bus";
  };

  return (
    <Card>
      <CardHeader
        icon={<Video className="w-5 h-5" />}
        title="Lagaam recorders"
        subtitle="Link each bus recorder once. GPS and alarms then update every minute."
        action={
          <Button
            data-tour="tm-buses-recorders-show"
            variant="secondary"
            aria-expanded={open}
            loading={loading}
            onClick={() => {
              setOpen(true);
              void load();
            }}
          >
            {open ? "Refresh" : "Show"}
          </Button>
        }
      />

      {open && (
        <div className="space-y-2">
          {error && <Alert tone="danger" title="Recorder problem">{error}</Alert>}
          {!configured && (
            <Alert tone="warning" title="Lagaam is not connected">
              Set <code className="font-mono">CMSV6_BASE_URL</code>, <code className="font-mono">CMSV6_USER</code> and{" "}
              <code className="font-mono">CMSV6_PASSWORD</code> in Vercel.
            </Alert>
          )}
          {configured && !loading && !error && devices.length === 0 && <p className="text-sm text-muted-foreground">No recorders on this Lagaam account.</p>}

          {devices.map((d) => {
            const picked = choice[d.deviceId] ?? (d.suggestedBusId != null ? String(d.suggestedBusId) : "");
            return (
              <div key={d.deviceId} className="flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-border p-3 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground truncate">{d.plate || "No plate name"}</p>
                  <p className="text-xs font-mono text-muted-foreground truncate">
                    {d.deviceId}
                    {d.channels.length > 0 ? ` · ${d.channels.length} cameras` : ""}
                  </p>
                </div>
                {d.linkedBusId != null ? (
                  <Badge tone="green" dot>
                    Linked to {busLabel(d.linkedBusId)}
                  </Badge>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <Select
                      aria-label={`Bus for recorder ${d.deviceId}`}
                      value={picked}
                      onChange={(e) => setChoice((c) => ({ ...c, [d.deviceId]: e.target.value }))}
                      className="min-w-0 flex-1 sm:w-40"
                    >
                      <option value="">Choose bus</option>
                      {buses.map((b) => (
                        <option key={b.id} value={b.id}>
                          Bus {b.busNumber}
                          {b.id === d.suggestedBusId ? " (suggested)" : ""}
                        </option>
                      ))}
                    </Select>
                    <Button disabled={!picked} loading={saving === d.deviceId} onClick={() => link(d, Number(picked))}>
                      <Link2 aria-hidden className="w-4 h-4" /> Link
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
