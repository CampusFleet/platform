"use client";
import { usePathname } from "next/navigation";

import React, { useCallback, useEffect, useState } from "react";
import { Camera, KeyRound, RefreshCw, Trash2, Wifi, WifiOff } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, IconButton, Input, Select, useConfirm, useToast } from "@/components/ui";
import { guideHref } from "@/lib/guides/guide-href";

interface DeviceRow {
  id: string;
  device_mac: string;
  kind: "PI_GATE" | "ESP32_RFID" | "PHONE" | "MDVR_STREAM";
  bus_id: number | null;
  busNumber: number | null;
  door: "IN" | "OUT" | "BOTH" | "CABIN";
  label: string | null;
  key_version: number;
  last_seen_at: string | null;
  revoked_at: string | null;
  firmware_version: string | null;
  online: boolean;
  health: { queueDepth?: number; cameras?: Record<string, boolean>; gps?: { fix?: boolean }; diskFreeMb?: number } | null;
}

interface BusOption {
  id: number;
  busNumber: number | string;
}

/**
 * Transport Admin: pair door cameras / RFID readers by MAC (same workflow as RFID),
 * see their health, rotate or revoke keys. The device key is shown once at pairing.
 */
export function GateDevicesPanel({ buses }: { buses: BusOption[] }) {
  const helpHref = guideHref((usePathname() || "").split("/")[1] || "");
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [mac, setMac] = useState("");
  const [busId, setBusId] = useState<string>("");
  const [door, setDoor] = useState<"IN" | "OUT" | "BOTH" | "CABIN">("CABIN");
  const [kind, setKind] = useState<"PI_GATE" | "ESP32_RFID" | "MDVR_STREAM">("MDVR_STREAM");
  const [issued, setIssued] = useState<{ mac: string; key: string; busNumber: number; keyVersion: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmDialog = useConfirm();
  const toast = useToast();

  const load = useCallback(async () => {
    const res = await fetch("/api/gate/devices", { cache: "no-store" });
    if (res.ok) setDevices((await res.json()).devices || []);
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const pair = async (overrideMac?: string, overrideBus?: number, overrideDoor?: string, overrideKind?: string) => {
    setBusy(true);
    setError(null);
    setIssued(null);
    try {
      const res = await fetch("/api/gate/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mac: overrideMac ?? mac,
          busId: overrideBus ?? Number(busId),
          door: overrideDoor ?? door,
          kind: overrideKind ?? kind,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Pairing failed");
      setIssued({ mac: data.mac, key: data.deviceKey, busNumber: data.busNumber, keyVersion: data.keyVersion });
      setMac("");
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    const ok = await confirmDialog({
      title: "Revoke this device?",
      message: "It will stop being able to send data immediately.",
      confirmLabel: "Revoke device",
      destructive: true,
    });
    if (!ok) return;
    await fetch(`/api/gate/devices?id=${id}`, { method: "DELETE" });
    toast("Device revoked");
    load();
  };

  const statusBadge = (d: DeviceRow) =>
    d.revoked_at ? (
      <Badge>Revoked</Badge>
    ) : d.online ? (
      <Badge tone="green">
        <Wifi aria-hidden className="w-3.5 h-3.5" /> Online
      </Badge>
    ) : (
      <Badge>
        <WifiOff aria-hidden className="w-3.5 h-3.5" /> Offline
      </Badge>
    );

  const healthText = (d: DeviceRow) =>
    (d.health?.cameras ? Object.entries(d.health.cameras).map(([k, v]) => `${k}:${v ? "ok" : "FAIL"}`).join(" ") : "—") +
    (d.health?.gps ? ` · GPS ${d.health.gps.fix ? "fix" : "no fix"}` : "");

  const actions = (d: DeviceRow) => (
    <div className="flex items-center justify-end gap-2">
      {d.kind !== "PHONE" && !d.revoked_at && d.bus_id && (
        <IconButton
          label={`Rotate key for ${d.device_mac}`}
          icon={<KeyRound className="w-4 h-4" />}
          onClick={() => pair(d.device_mac, d.bus_id!, d.door, d.kind)}
        />
      )}
      {!d.revoked_at && (
        <IconButton
          label={`Revoke ${d.device_mac}`}
          icon={<Trash2 className="w-4 h-4" />}
          onClick={() => revoke(d.id)}
          className="text-danger hover:bg-danger-soft"
        />
      )}
    </div>
  );

  return (
    <Card className="space-y-4">
      <CardHeader
        icon={<Camera className="w-5 h-5" />}
        title="Door cameras and readers"
        subtitle="Pair, check health, rotate or revoke keys."
        info={{ text: "Pair each door camera or reader by its MAC address.", href: helpHref }}
        action={<IconButton label="Refresh devices" icon={<RefreshCw className="w-4 h-4" />} variant="secondary" onClick={load} />}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
        <Field label="MAC address" className="lg:col-span-1">
          <Input
            value={mac}
            onChange={(e) => setMac(e.target.value)}
            placeholder="D8:3A:DD:12:34:56"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="font-mono"
          />
        </Field>
        <Field label="Bus">
          <Select value={busId} onChange={(e) => setBusId(e.target.value)}>
            <option value="">Choose a bus</option>
            {buses.map((b) => (
              <option key={b.id} value={b.id}>
                Bus {b.busNumber}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Device type">
          <Select
            value={`${kind}:${door}`}
            onChange={(e) => {
              const [k, d] = e.target.value.split(":");
              setKind(k as any);
              setDoor(d as any);
            }}
          >
            <option value="MDVR_STREAM:CABIN">Cabin MDVR (1 camera)</option>
            <option value="PI_GATE:CABIN">Pi camera, cabin (1 camera)</option>
            <option value="ESP32_RFID:BOTH">ESP32 RFID reader</option>
          </Select>
        </Field>
        <Button disabled={!mac || !busId} loading={busy} onClick={() => pair()}>
          Pair device
        </Button>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}

      {issued && (
        <Alert
          tone="warning"
          title={`Device key for ${issued.mac} (Bus ${issued.busNumber}, v${issued.keyVersion})`}
        >
          <div className="space-y-2">
            <code className="block break-all text-xs p-2 rounded-lg bg-card border border-border text-foreground select-all">{issued.key}</code>
            <p className="text-xs">
              Put this in the device config now (<code>/etc/campusfleet/agent.env</code> → <code>CF_DEVICE_KEY</code>). It is not shown again; pair again to rotate it.
            </p>
            <Button size="sm" variant="secondary" onClick={() => setIssued(null)}>
              I have saved it
            </Button>
          </div>
        </Alert>
      )}

      {devices.length === 0 ? (
        <EmptyState icon={<Camera className="w-6 h-6" />} title="No devices paired yet">
          Enter a MAC address and choose a bus above to pair the first device.
        </EmptyState>
      ) : (
        <>
          {/* Phones: stacked cards */}
          <ul className="sm:hidden space-y-3">
            {devices.map((d) => (
              <li key={d.id} className={`rounded-xl border border-border p-3 space-y-2 min-w-0 ${d.revoked_at ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <p className="font-mono text-sm text-foreground truncate">{d.device_mac}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {d.kind} · key v{d.key_version} {d.firmware_version ? `· fw ${d.firmware_version}` : ""}
                    </p>
                  </div>
                  {statusBadge(d)}
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted-foreground">Bus</dt>
                  <dd className="text-foreground">{d.busNumber ? `Bus ${d.busNumber}` : "—"}</dd>
                  <dt className="text-muted-foreground">Door</dt>
                  <dd className="text-foreground">{d.door}</dd>
                  <dt className="text-muted-foreground">Queue</dt>
                  <dd className="text-foreground tabular-nums">{d.health?.queueDepth ?? "—"}</dd>
                  <dt className="text-muted-foreground">Cameras / GPS</dt>
                  <dd className="text-foreground break-words">{healthText(d)}</dd>
                  <dt className="text-muted-foreground">Last seen</dt>
                  <dd className="text-foreground">{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : "Never"}</dd>
                </dl>
                {actions(d)}
              </li>
            ))}
          </ul>

          {/* sm and up: table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground bg-subtle">
                <tr>
                  <th scope="col" className="py-2 px-2 font-medium">Device</th>
                  <th scope="col" className="px-2 font-medium">Bus</th>
                  <th scope="col" className="px-2 font-medium">Door</th>
                  <th scope="col" className="px-2 font-medium">Status</th>
                  <th scope="col" className="px-2 font-medium">Queue</th>
                  <th scope="col" className="px-2 font-medium">Cameras / GPS</th>
                  <th scope="col" className="px-2 font-medium">Last seen</th>
                  <th scope="col" className="px-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {devices.map((d) => (
                  <tr key={d.id} className={d.revoked_at ? "opacity-60" : ""}>
                    <td className="py-2 px-2 font-mono">
                      {d.device_mac}
                      <div className="text-xs text-muted-foreground font-sans">
                        {d.kind} · key v{d.key_version} {d.firmware_version ? `· fw ${d.firmware_version}` : ""}
                      </div>
                    </td>
                    <td className="px-2">{d.busNumber ? `Bus ${d.busNumber}` : "—"}</td>
                    <td className="px-2">{d.door}</td>
                    <td className="px-2">{statusBadge(d)}</td>
                    <td className="px-2 tabular-nums">{d.health?.queueDepth ?? "—"}</td>
                    <td className="px-2 text-xs">{healthText(d)}</td>
                    <td className="px-2 text-xs">{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString() : "Never"}</td>
                    <td className="px-2">{actions(d)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}
