"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bus as BusIcon, Cpu, Plus, Power, Radio, Search, Trash2 } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Segmented, useConfirm, useToast } from "@/components/ui";
import { ESP32AssignSheet, ESP32ManualSheet } from "./ESP32ReaderSheets";
import type { Bus, Route, Stop } from "@/lib/types";

export interface ESP32CardHolderIssuanceViewProps {
  initialBuses?: Bus[];
  initialRoutes?: Route[];
  initialStops?: Stop[];
}

interface DetectedESP32 {
  deviceId: string;
  detectedAt: string;
  lastCardUid?: string | null;
  busId?: number | null;
  busNumber?: number | string | null;
}

interface HardwareStatus {
  deviceId: string;
  busId: number;
  busNumber: number;
  isMapped: boolean;
  lastSeen: string;
}

export default function ESP32CardHolderIssuanceView({
  initialBuses = [],
  initialRoutes = [],
  initialStops = [],
}: ESP32CardHolderIssuanceViewProps) {
  // RFID card issuance lives in the transport engineer portal only.
  const rfidHref = (usePathname() || "").startsWith("/engineer") ? "/engineer/rfid" : null;
  const [buses, setBuses] = useState<Bus[]>(initialBuses);
  const [routes] = useState<Route[]>(initialRoutes);
  const [stops] = useState<Stop[]>(initialStops);

  // Unassigned ESP32 readers detected on the network (newest first)
  const [unmappedDevices, setUnmappedDevices] = useState<DetectedESP32[]>([]);
  const [hardwareStatus, setHardwareStatus] = useState<HardwareStatus | null>(null);
  const [isPolling, setIsPolling] = useState(true);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const [lastPollTime, setLastPollTime] = useState<Date>(new Date());

  // Search & Filter state
  const [filterQuery, setFilterQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"ALL" | "DETECTED" | "ASSIGNED">("ALL");

  // Assignment Modal State
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [activeDeviceToAssign, setActiveDeviceToAssign] = useState<string>("");
  const [selectedBusForAssign, setSelectedBusForAssign] = useState<Bus | null>(null);
  const [busSearchInput, setBusSearchInput] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Manual Add Device Modal State
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualDeviceInput, setManualDeviceInput] = useState("");

  // Toast notification
  const toast = useToast();
  const confirmDialog = useConfirm();

  const showToast = (type: "success" | "error" | "info", message: string) => {
    toast(message.replace(/^✓\s*/, ""), { tone: type });
  };

function formatTimeAgo(isoString?: string | null): string {
  if (!isoString) return "";
  const sec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (sec < 10) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ago`;
}

  const isHardwareActive = useMemo(() => {
    if (!hardwareStatus?.lastSeen) return false;
    const diffMs = Date.now() - new Date(hardwareStatus.lastSeen).getTime();
    return diffMs < 45 * 1000; // Active if packet received within 45 seconds
  }, [hardwareStatus, lastPollTime]);

  // Poll for newly detected ESP32 devices & live telematics status every 1.5 seconds
  useEffect(() => {
    let interval: NodeJS.Timeout;
    const fetchLatestHardware = async () => {
      try {
        const res = await fetch(`/api/telematics/rfid/latest-tap?_t=${Date.now()}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
        });
        const data = await res.json();
        if (data.success) {
          if (Array.isArray(data.unmappedDevices)) {
            setUnmappedDevices(data.unmappedDevices);
          }
          if (Array.isArray(data.buses)) {
            setBuses(data.buses);
          }
          setHardwareStatus(data.hardwareStatus || null);
          setLastPollTime(new Date());
        }
      } catch (err) {
        // silent fallback
      }
    };

    fetchLatestHardware();
    if (isPolling) {
      interval = setInterval(fetchLatestHardware, 1500);
    }
    return () => clearInterval(interval);
  }, [isPolling]);

  // Open modal to assign a bus to a specific ESP32 Device ID / MAC
  const handleOpenAssignModal = (deviceId: string, preselectedBusId?: number) => {
    setActiveDeviceToAssign(deviceId);
    const existingBus = preselectedBusId !== undefined
      ? buses.find((b) => b.id === preselectedBusId)
      : buses.find((b) => b.rfidDeviceId === deviceId);

    setSelectedBusForAssign(existingBus || null);
    setBusSearchInput(existingBus ? String(existingBus.busNumber) : "");
    setAssignModalOpen(true);
  };

  // Submit device-to-bus assignment
  const handleConfirmAssign = async () => {
    if (!selectedBusForAssign) {
      showToast("error", "Please select a bus asset to pair with this reader.");
      return;
    }
    if (!activeDeviceToAssign.trim()) {
      showToast("error", "Missing ESP32 Device ID or MAC Address.");
      return;
    }

    try {
      setIsSubmitting(true);
      const cleanDeviceId = activeDeviceToAssign.trim();
      const res = await fetch("/api/telematics/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          busId: selectedBusForAssign.id,
          deviceId: cleanDeviceId,
        }),
      });

      const data = await res.json();
      if (!data.success) {
        showToast("error", data.error || data.message || "Failed to pair ESP32 reader.");
        return;
      }

      // Update buses in local state
      setBuses((prev) =>
        prev.map((b) => {
          if (b.id === selectedBusForAssign.id) {
            return {
              ...b,
              rfidDeviceId: cleanDeviceId,
            };
          }
          if (b.rfidDeviceId === cleanDeviceId && b.id !== selectedBusForAssign.id) {
            return { ...b, rfidDeviceId: undefined };
          }
          return b;
        })
      );

      // Remove from unmapped detected list
      setUnmappedDevices((prev) => prev.filter((d) => d.deviceId !== cleanDeviceId));

      // Update live hardwareStatus if applicable
      if (hardwareStatus && hardwareStatus.deviceId === cleanDeviceId) {
        setHardwareStatus({
          ...hardwareStatus,
          busId: selectedBusForAssign.id,
          busNumber: selectedBusForAssign.busNumber,
          isMapped: true,
        });
      }

      setAssignModalOpen(false);
      showToast(
        "success",
        `✓ ESP32 Reader [${cleanDeviceId}] assigned to ${selectedBusForAssign.busNumber}!`
      );
    } catch (err: any) {
      showToast("error", err.message || "Network error occurred.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Unlink/clear an ESP32 reader from a bus
  const handleUnlinkDevice = async (busId: number, deviceId: string) => {
    const ok = await confirmDialog({
      title: `Unlink reader ${deviceId}?`,
      message: "The bus will stop reporting card taps until you pair a reader again.",
      confirmLabel: "Unlink reader",
      destructive: true,
    });
    if (!ok) {
      return;
    }

    try {
      const res = await fetch("/api/telematics/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          busId,
          deviceId: null,
        }),
      });

      const data = await res.json();
      if (data.success) {
        setBuses((prev) =>
          prev.map((b) => (b.id === busId ? { ...b, rfidDeviceId: undefined } : b))
        );
        if (deviceId) {
          setUnmappedDevices((prev) => [
            {
              deviceId,
              detectedAt: new Date().toISOString(),
              lastCardUid: null,
            },
            ...prev.filter((d) => d.deviceId !== deviceId),
          ]);
        }
        if (hardwareStatus && (hardwareStatus.deviceId === deviceId || hardwareStatus.busId === busId)) {
          setHardwareStatus({
            ...hardwareStatus,
            busId: -1,
            busNumber: -1,
            isMapped: false,
          });
        }
        showToast("info", `✓ ESP32 reader unlinked and moved to detected list.`);
      }
    } catch (err: any) {
      showToast("error", "Failed to unlink reader.");
    }
  };

  // Dismiss / delete unmapped ESP32 tap from memory
  const handleDeleteUnmappedDevice = async (deviceId: string) => {
    try {
      setUnmappedDevices((prev) => prev.filter((d) => d.deviceId !== deviceId));
      await fetch(
        `/api/telematics/rfid/latest-tap?deviceId=${encodeURIComponent(deviceId)}`,
        { method: "DELETE" }
      );
      showToast("info", `Device ${deviceId} dismissed from detected list.`);
    } catch (_) {}
  };

  // Submit manually entered Device ID or MAC
  const handleConfirmManualDevice = () => {
    const clean = manualDeviceInput.trim();
    if (!clean) {
      showToast("error", "Please enter a valid Device ID or MAC Address.");
      return;
    }
    setManualModalOpen(false);
    setManualDeviceInput("");
    handleOpenAssignModal(clean);
  };

  // Filtered bus list for the assignment modal
  const filteredBusesForModal = useMemo(() => {
    if (!busSearchInput.trim()) return buses.slice(0, 10);
    const q = busSearchInput.toLowerCase().trim();
    return buses.filter(
      (b) =>
        String(b.busNumber).includes(q) ||
        b.registrationNo?.toLowerCase().includes(q) ||
        b.model?.toLowerCase().includes(q) ||
        b.rfidDeviceId?.toLowerCase().includes(q)
    ).slice(0, 8);
  }, [buses, busSearchInput]);

  // Buses with assigned readers
  const assignedBusesList = useMemo(() => {
    return buses.filter((b) => Boolean(b.rfidDeviceId));
  }, [buses]);

  // Only devices that are NOT mapped to any bus in the fleet (guarantees zero duplication)
  const validUnmappedDevices = useMemo(() => {
    const mappedMacs = new Set(
      buses
        .map((b) => (b.rfidDeviceId ? b.rfidDeviceId.toLowerCase().trim() : null))
        .filter(Boolean)
    );
    return unmappedDevices.filter(
      (d) => d.deviceId && !mappedMacs.has(d.deviceId.toLowerCase().trim())
    );
  }, [unmappedDevices, buses]);

  // Combined search filtering for main table
  const filteredUnmapped = useMemo(() => {
    if (!filterQuery.trim()) return validUnmappedDevices;
    const q = filterQuery.toLowerCase().trim();
    return validUnmappedDevices.filter((d) => d.deviceId?.toLowerCase().includes(q));
  }, [validUnmappedDevices, filterQuery]);

  const filteredAssigned = useMemo(() => {
    if (!filterQuery.trim()) return assignedBusesList;
    const q = filterQuery.toLowerCase().trim();
    return assignedBusesList.filter(
      (b) =>
        String(b.busNumber).includes(q) ||
        b.registrationNo?.toLowerCase().includes(q) ||
        b.rfidDeviceId?.toLowerCase().includes(q) ||
        b.model?.toLowerCase().includes(q)
    );
  }, [assignedBusesList, filterQuery]);

  // Resolve currently active bus from hardwareStatus deviceId or busId
  const activeMappedBus = useMemo(() => {
    if (!hardwareStatus?.deviceId) return null;
    const cleanMac = hardwareStatus.deviceId.toLowerCase().trim();
    return buses.find((b) => b.rfidDeviceId && b.rfidDeviceId.toLowerCase().trim() === cleanMac) || null;
  }, [hardwareStatus, buses]);

  const isCurrentlyMapped = Boolean(
    activeMappedBus || (hardwareStatus?.isMapped && hardwareStatus?.busNumber && hardwareStatus?.busId > 0)
  );
  const activeBusNumber = activeMappedBus?.busNumber || hardwareStatus?.busNumber;

  const statusTitle = isHardwareActive
    ? isCurrentlyMapped
      ? `Live: Bus ${activeBusNumber}`
      : "Reader online (not assigned)"
    : isCurrentlyMapped
    ? `Offline: Bus ${activeBusNumber}`
    : "Reader offline";
  const statusSub = hardwareStatus?.deviceId
    ? `${hardwareStatus.deviceId} · ${isHardwareActive ? "active now" : `last seen ${formatTimeAgo(hardwareStatus.lastSeen)}`}`
    : "Waiting for a signal…";

  const showUnmapped = activeTab === "ALL" || activeTab === "DETECTED";
  const showAssigned = activeTab === "ALL" || activeTab === "ASSIGNED";
  const nothing = filteredUnmapped.length === 0 && filteredAssigned.length === 0;
  const detectedTime = (device: DetectedESP32) =>
    mounted && device.detectedAt ? new Date(device.detectedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--:--:--";
  const busRow = (bus: Bus) => {
    const isReportingLive =
      isHardwareActive &&
      (hardwareStatus?.busId === bus.id ||
        Boolean(hardwareStatus?.deviceId && bus.rfidDeviceId && hardwareStatus.deviceId.toLowerCase().trim() === bus.rfidDeviceId.toLowerCase().trim()));
    const assignedRoute = routes.find((r) => r.id === bus.currentRouteId);
    const status = isReportingLive ? (
      <Badge tone="green" dot>
        Live
      </Badge>
    ) : (
      <span className="inline-flex flex-col gap-0.5">
        <Badge>Offline / standby</Badge>
        {hardwareStatus?.busId === bus.id && hardwareStatus?.lastSeen && (
          <span className="text-xs text-muted-foreground">Last seen {formatTimeAgo(hardwareStatus.lastSeen)}</span>
        )}
      </span>
    );
    return { status, assignedRoute };
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <nav aria-label="Hardware desk" className="flex gap-2">
        {rfidHref && (
        <Link
          href={rfidHref}
          className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-card border border-border text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Radio aria-hidden className="w-4 h-4" />
          RFID cards
        </Link>
        )}
        <span aria-current="page" className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-primary text-primary-foreground text-sm font-medium">
          <Cpu aria-hidden className="w-4 h-4" />
          ESP32 readers
          {validUnmappedDevices.length > 0 && <span className="px-1.5 rounded-full bg-white/20 text-xs tabular-nums">{validUnmappedDevices.length} new</span>}
        </span>
      </nav>

      <PageHeader
        title="ESP32 bus readers"
        description="New readers appear at the top. Assign each reader to a bus."
        actions={
          <>
            <div className="flex items-center gap-2 min-h-11 px-3 py-1.5 rounded-xl border border-border bg-card min-w-0">
              <Badge tone={isHardwareActive ? "green" : "neutral"} dot={isHardwareActive}>
                {isHardwareActive ? "Online" : "Offline"}
              </Badge>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-foreground truncate">{statusTitle}</span>
                <span className="block text-xs text-muted-foreground font-mono truncate">{statusSub}</span>
              </span>
              {hardwareStatus && (
                <IconButton
                  label="Clear heartbeat status"
                  icon={<Power className="w-4 h-4" />}
                  onClick={async () => {
                    await fetch("/api/telematics/rfid/latest-tap?clearStatus=true", { method: "DELETE" });
                    setHardwareStatus(null);
                    showToast("info", "Heartbeat status cleared.");
                  }}
                />
              )}
            </div>
            <Button onClick={() => setManualModalOpen(true)}>
              <Plus aria-hidden className="w-4 h-4" />
              Enter MAC / ID
            </Button>
          </>
        }
      />

      <Card className="p-0 sm:p-0 overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-border flex flex-col md:flex-row md:items-end justify-between gap-3">
          <Segmented
            label="Reader filter"
            value={activeTab}
            onChange={setActiveTab}
            options={[
              { value: "ALL", label: `All (${validUnmappedDevices.length + assignedBusesList.length})` },
              { value: "DETECTED", label: `New (${validUnmappedDevices.length})` },
              { value: "ASSIGNED", label: `Paired (${assignedBusesList.length})` },
            ]}
          />
          <Field label="Search readers" className="w-full md:max-w-xs">
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
              <Input type="search" autoComplete="off" value={filterQuery} onChange={(e) => setFilterQuery(e.target.value)} placeholder="MAC, bus number, registration" className="pl-9" />
            </div>
          </Field>
        </div>

        {nothing ? (
          <EmptyState
            icon={<Cpu className="w-6 h-6" />}
            title="No readers found"
            action={
              <Button variant="secondary" onClick={() => setManualModalOpen(true)}>
                Enter MAC / ID
              </Button>
            }
          >
            Power on an ESP32 reader, or enter its MAC address to pair it by hand.
          </EmptyState>
        ) : (
          <>
            <ul className="sm:hidden divide-y divide-border">
              {showUnmapped &&
                filteredUnmapped.map((device) => (
                  <li key={device.deviceId} className="p-4 space-y-3 bg-warning-soft/40">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-semibold text-foreground break-all">{device.deviceId}</p>
                        <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                          {detectedTime(device)}
                          {device.lastCardUid && <span className="font-mono"> (card {device.lastCardUid})</span>}
                        </p>
                      </div>
                      <Badge tone="amber">New</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button className="flex-1" onClick={() => handleOpenAssignModal(device.deviceId)}>
                        <BusIcon aria-hidden className="w-4 h-4" />
                        Assign bus
                      </Button>
                      <IconButton
                        label={`Dismiss ${device.deviceId}`}
                        icon={<Trash2 className="w-4 h-4" />}
                        variant="secondary"
                        className="text-danger"
                        onClick={() => handleDeleteUnmappedDevice(device.deviceId)}
                      />
                    </div>
                  </li>
                ))}
              {showAssigned &&
                filteredAssigned.map((bus) => {
                  const { status, assignedRoute } = busRow(bus);
                  return (
                    <li key={bus.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground">Bus {bus.busNumber}</p>
                          <p className="text-xs font-mono text-muted-foreground break-all">{bus.rfidDeviceId}</p>
                        </div>
                        {status}
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                        <dt className="text-muted-foreground">Registration</dt>
                        <dd className="text-foreground font-mono truncate">{bus.registrationNo || "—"}</dd>
                        <dt className="text-muted-foreground">Seats</dt>
                        <dd className="text-foreground">
                          {bus.capacity}
                          {bus.seatLayout ? ` (${bus.seatLayout})` : ""}
                        </dd>
                        <dt className="text-muted-foreground">Route</dt>
                        <dd className="text-foreground truncate">{assignedRoute?.name || "Not set"}</dd>
                      </dl>
                      <div className="flex items-center gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => handleOpenAssignModal(bus.rfidDeviceId!, bus.id)}>
                          Reassign
                        </Button>
                        <IconButton
                          label={`Unlink reader from bus ${bus.busNumber}`}
                          icon={<Trash2 className="w-4 h-4" />}
                          variant="secondary"
                          className="text-danger"
                          onClick={() => handleUnlinkDevice(bus.id, bus.rfidDeviceId!)}
                        />
                      </div>
                    </li>
                  );
                })}
            </ul>

            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-subtle text-xs text-muted-foreground border-b border-border">
                  <tr>
                    <th scope="col" className="p-3 font-medium">Device ID / MAC</th>
                    <th scope="col" className="p-3 font-medium">Status</th>
                    <th scope="col" className="p-3 font-medium">Bus</th>
                    <th scope="col" className="p-3 font-medium">Registration</th>
                    <th scope="col" className="p-3 font-medium">Seats</th>
                    <th scope="col" className="p-3 font-medium">Route</th>
                    <th scope="col" className="p-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {showUnmapped &&
                    filteredUnmapped.map((device) => (
                      <tr key={device.deviceId} className="bg-warning-soft/40">
                        <td className="p-3 font-mono font-semibold">{device.deviceId}</td>
                        <td className="p-3">
                          <Badge tone="amber">New</Badge>
                          <div className="text-xs text-muted-foreground mt-1" suppressHydrationWarning>
                            {detectedTime(device)}
                            {device.lastCardUid && <span className="font-mono"> (card {device.lastCardUid})</span>}
                          </div>
                        </td>
                        <td className="p-3 text-muted-foreground">Not assigned yet</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3 text-muted-foreground">—</td>
                        <td className="p-3">
                          <div className="flex items-center justify-end gap-2">
                            <Button size="sm" onClick={() => handleOpenAssignModal(device.deviceId)}>
                              <BusIcon aria-hidden className="w-4 h-4" />
                              Assign bus
                            </Button>
                            <IconButton
                              size="sm"
                              label={`Dismiss ${device.deviceId}`}
                              icon={<Trash2 className="w-4 h-4" />}
                              className="text-danger hover:bg-danger-soft"
                              onClick={() => handleDeleteUnmappedDevice(device.deviceId)}
                            />
                          </div>
                        </td>
                      </tr>
                    ))}
                  {showAssigned &&
                    filteredAssigned.map((bus) => {
                      const { status, assignedRoute } = busRow(bus);
                      return (
                        <tr key={bus.id} className="hover:bg-subtle/60 transition-colors">
                          <td className="p-3 font-mono font-semibold">{bus.rfidDeviceId}</td>
                          <td className="p-3">{status}</td>
                          <td className="p-3">
                            <div className="font-semibold">Bus {bus.busNumber}</div>
                            <div className="text-xs text-muted-foreground">{bus.model || "Model not set"}</div>
                          </td>
                          <td className="p-3 font-mono">{bus.registrationNo || "—"}</td>
                          <td className="p-3 text-muted-foreground">
                            {bus.capacity}
                            {bus.seatLayout ? ` (${bus.seatLayout})` : ""}
                          </td>
                          <td className="p-3 text-muted-foreground">{assignedRoute?.name || "Not set"}</td>
                          <td className="p-3">
                            <div className="flex items-center justify-end gap-2">
                              <Button size="sm" variant="secondary" onClick={() => handleOpenAssignModal(bus.rfidDeviceId!, bus.id)}>
                                Reassign
                              </Button>
                              <IconButton
                                size="sm"
                                label={`Unlink reader from bus ${bus.busNumber}`}
                                icon={<Trash2 className="w-4 h-4" />}
                                className="text-danger hover:bg-danger-soft"
                                onClick={() => handleUnlinkDevice(bus.id, bus.rfidDeviceId!)}
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <ESP32AssignSheet
        open={assignModalOpen}
        deviceId={activeDeviceToAssign}
        buses={filteredBusesForModal}
        selected={selectedBusForAssign}
        onSelect={setSelectedBusForAssign}
        search={busSearchInput}
        setSearch={setBusSearchInput}
        isSubmitting={isSubmitting}
        onConfirm={handleConfirmAssign}
        onClose={() => setAssignModalOpen(false)}
      />

      <ESP32ManualSheet
        open={manualModalOpen}
        value={manualDeviceInput}
        setValue={setManualDeviceInput}
        onNext={handleConfirmManualDevice}
        onClose={() => setManualModalOpen(false)}
      />
    </div>
  );
}
