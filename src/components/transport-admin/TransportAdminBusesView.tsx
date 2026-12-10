"use client";

import React, { useEffect, useState } from "react";
import { store } from "@/lib/client-store";
import { Bus, VehicleStatus, Route, Trip } from "@/lib/types";
import { seatsFromMap, templateSeatMap, type SeatMap } from "@/lib/seat-map";
import { BusFront, Plus, Edit2, Trash2, Search, MapPin, QrCode, Printer, Video } from "lucide-react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { Badge, Button, Card, EmptyState, Field, IconButton, Input, PageHeader, Select, Sheet, useConfirm, useToast } from "@/components/ui";
import { TransportAdminBusForm } from "./TransportAdminBusForm";
import { BusCamerasSheet } from "./BusCamerasSheet";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_BUSES_TOUR_ID, taBusesTourSteps } from "@/lib/tours/transport-admin";

export interface TransportAdminBusesProps {
  initialBuses?: Bus[];
  initialRoutes?: Route[];
  initialTrips?: Trip[];
}

export default function TransportAdminBusesView({
  initialBuses = [],
  initialRoutes = [],
  initialTrips = [],
}: TransportAdminBusesProps = {}) {
  const [buses, setBuses] = useState<Bus[]>(() => initialBuses.length > 0 ? initialBuses : store.getBuses());
  const [routes, setRoutes] = useState<Route[]>(() => initialRoutes.length > 0 ? initialRoutes : store.getRoutes());
  const [trips, setTrips] = useState<Trip[]>(() => initialTrips.length > 0 ? initialTrips : store.getTrips());
  const [searchQuery, setSearchQuery] = useState("");
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingBus, setEditingBus] = useState<Bus | null>(null);
  const [allocatingBus, setAllocatingBus] = useState<Bus | null>(null);
  const [viewingQrBus, setViewingQrBus] = useState<Bus | null>(null);
  const [selectedRouteIdToAllocate, setSelectedRouteIdToAllocate] = useState("");
  const [camerasBus, setCamerasBus] = useState<Bus | null>(null);
  const toast = useToast();
  const confirmDialog = useConfirm();
  useAutoTour(TA_BUSES_TOUR_ID, taBusesTourSteps);

  const [formData, setFormData] = useState<{
    busNumber: number;
    registrationNo: string;
    model: string;
    capacity: number;
    seatLayout: string;
    totalRows?: number;
    status: VehicleStatus;
    gpsDeviceId: string;
    insuranceExpiry: string;
    maintenanceDueDate: string;
  }>({
    busNumber: -1,
    registrationNo: "",
    model: "",
    capacity: 0,
    seatLayout: "NONE",
    totalRows: undefined,
    status: "ACTIVE",
    gpsDeviceId: "",
    insuranceExpiry: "",
    maintenanceDueDate: "",
  });

  /** The bus's real seats (src/lib/seat-map.ts), edited in the form and saved with the bus. */
  const [seatMap, setSeatMap] = useState<SeatMap>(() => templateSeatMap({ capacity: 41, seatLayout: "2x2", totalRows: 10 }));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const unsub = store.subscribe(() => {
      setBuses(store.getBuses());
      setRoutes(store.getRoutes());
      setTrips(store.getTrips());
    });
    return unsub;
  }, []);

  const handleOpenAddModal = () => {
    setEditingBus(null);
    const map = templateSeatMap({ capacity: 41, seatLayout: "2x2", totalRows: 10 });
    setSeatMap(map);
    const initialCap = seatsFromMap(map).length;
    setFormData({
      busNumber: -1,
      registrationNo: "",
      model: "",
      capacity: initialCap,
      seatLayout: "2x2",
      totalRows: 10,
      status: "ACTIVE",
      gpsDeviceId: "",
      insuranceExpiry: "",
      maintenanceDueDate: "",
    });
    setIsAddModalOpen(true);
  };

  const handleCreateOrUpdateBus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formData.busNumber <= 0 || !formData.registrationNo || !formData.gpsDeviceId) {
      toast("Fill in all required fields and enter a valid bus number", { tone: "error" });
      return;
    }

    // Capacity, layout and rows always follow the seat map.
    const payload = {
      ...formData,
      busNumber: Number(formData.busNumber) || 0,
      capacity: seatsFromMap(seatMap).length,
      seatLayout: seatMap.layout,
      totalRows: seatMap.rows,
    };
    setSaving(true);
    try {
      let busId: number;
      if (editingBus) {
        await store.updateBus(editingBus.id, payload);
        busId = editingBus.id;
      } else {
        busId = (await store.createBus(payload)).id;
      }
      // Seat map: one transaction on the server (also frees bookings on seats that were removed).
      const res = await fetch(`/api/transport-admin/buses/${busId}/seat-map`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seatMap }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) toast(`Bus saved, but not its seat map: ${d.error || "try again"}`, { tone: "error" });
      else {
        setBuses((list) => list.map((b) => (b.id === busId ? { ...b, ...payload, seatMap } : b)));
        toast(`Bus ${payload.busNumber}: ${d.seats} seats saved.${d.freed ? ` ${d.freed} rider${d.freed === 1 ? "" : "s"} on removed seats will get a new seat.` : ""}`);
      }
      setEditingBus(null);
      setIsAddModalOpen(false);
    } catch (err) {
      toast((err as Error).message || "Could not save the bus.", { tone: "error" });
      return;
    } finally {
      setSaving(false);
    }

    setFormData({
      busNumber: -1,
      registrationNo: "",
      model: "",
      capacity: 0,
      seatLayout: "NONE",
      totalRows: undefined,
      status: "ACTIVE",
      gpsDeviceId: "",
      insuranceExpiry: "",
      maintenanceDueDate: "",
    });
  };

  const handleEditClick = (bus: Bus) => {
    setEditingBus(bus);
    const map = bus.seatMap ?? templateSeatMap(bus);
    setSeatMap(map);
    setFormData({
      busNumber: bus.busNumber,
      registrationNo: bus.registrationNo,
      model: bus.model,
      capacity: bus.capacity,
      seatLayout: bus.seatLayout,
      totalRows: map.rows,
      status: bus.status,
      gpsDeviceId: bus.gpsDeviceId,
      insuranceExpiry: bus.insuranceExpiry,
      maintenanceDueDate: bus.maintenanceDueDate,
    });
    setIsAddModalOpen(true);
  };

  const handleDeleteBus = async (busId: number, busNumber: number) => {
    const ok = await confirmDialog({
      title: `Delete bus ${busNumber}?`,
      message: "It will be unassigned from all active schedules.",
      confirmLabel: "Delete bus",
      destructive: true,
    });
    if (ok) {
      await store.deleteBus(busId);
      toast(`Bus ${busNumber} deleted`);
    }
  };

  const handleAllocateRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allocatingBus || !selectedRouteIdToAllocate) return;
    await store.allocateBusToRoute(allocatingBus.id, selectedRouteIdToAllocate);
    toast(`Bus ${allocatingBus.busNumber} allocated to the route`);
    setAllocatingBus(null);
  };

  const filteredBuses = buses.filter(
    b =>
      String(b.busNumber).includes(searchQuery.toLowerCase()) ||
      b.registrationNo.toLowerCase().includes(searchQuery.toLowerCase()) ||
      b.model.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const statusTone = (status: VehicleStatus): "green" | "amber" | "neutral" => (status === "ACTIVE" ? "green" : status === "MAINTENANCE" ? "amber" : "neutral");
  const statusLabel = (status: VehicleStatus) =>
    status === "ACTIVE" ? "Active" : status === "MAINTENANCE" ? "Maintenance" : status === "DECOMMISSIONED" ? "Decommissioned" : String(status);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <PageHeader
        title="Bus fleet"
        description="Add buses, set seat layouts and allocate buses to routes."
        actions={
          <Button onClick={handleOpenAddModal} data-tour="transport-admin-add-bus">
            <Plus aria-hidden className="w-4 h-4" />
            Add bus
          </Button>
        }
      />

      <Card className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <Field label="Search buses" className="w-full sm:max-w-sm">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Bus number, registration, model"
              data-tour="transport-admin-bus-search"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          Showing {filteredBuses.length} of {buses.length} buses
        </p>
      </Card>

      {buses.length === 0 && (
        <Card>
          <EmptyState
            icon={<BusFront className="w-6 h-6" />}
            title="No buses yet"
            action={
              <Button onClick={handleOpenAddModal}>
                <Plus aria-hidden className="w-4 h-4" />
                Add your first bus
              </Button>
            }
          >
            Add your buses so you can allocate them to routes, stops and shifts.
          </EmptyState>
        </Card>
      )}

      {buses.length > 0 && filteredBuses.length === 0 && (
        <Card>
          <EmptyState icon={<Search className="w-6 h-6" />} title="No buses match your search" action={<Button variant="secondary" onClick={() => setSearchQuery("")}>Clear search</Button>}>
            Try a bus number, registration number or model.
          </EmptyState>
        </Card>
      )}

      <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredBuses.map((bus) => {
          // Find assigned trips and routes
          const assignedTrips = trips.filter((t) => t.busId === bus.id);
          const assignedRouteIds = Array.from(new Set(assignedTrips.map((t) => t.routeId)));
          const assignedRoutes = routes.filter((r) => assignedRouteIds.includes(r.id));

          return (
            <li key={bus.id} className="min-w-0">
              <Card className="h-full flex flex-col justify-between gap-4" data-tour="transport-admin-bus-card">
                <div className="space-y-4 min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-foreground truncate">Bus {bus.busNumber}</h2>
                      <p className="text-xs font-mono text-muted-foreground truncate">{bus.registrationNo}</p>
                    </div>
                    <Badge tone={statusTone(bus.status)}>{statusLabel(bus.status)}</Badge>
                  </div>

                  <p className="text-sm text-muted-foreground truncate">
                    Model: <span className="font-medium text-foreground">{bus.model || "Not set"}</span>
                  </p>

                  <dl className="grid grid-cols-2 gap-3 p-3 bg-subtle rounded-xl">
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Capacity</dt>
                      <dd className="text-sm font-semibold text-foreground tabular-nums">
                        {bus.capacity} seats
                        <span className="block text-xs font-normal text-muted-foreground">
                          {bus.seatLayout !== "NONE" ? bus.seatLayout : "Layout not set"}
                          {bus.totalRows ? ` · ${bus.totalRows} rows` : ""}
                        </span>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">GPS device</dt>
                      <dd className="text-sm font-mono text-foreground truncate">{bus.gpsDeviceId || "Not set"}</dd>
                    </div>
                  </dl>

                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-foreground flex items-center gap-1">
                      <MapPin aria-hidden className="w-3.5 h-3.5 text-primary" /> Routes ({assignedRoutes.length})
                    </p>
                    {assignedRoutes.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {assignedRoutes.map((r) => (
                          <Badge key={r.id} className="max-w-full">
                            <span className="truncate">{r.name}</span>
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">No routes allocated yet</p>
                    )}
                  </div>

                  <dl className="text-xs space-y-1 pt-3 border-t border-border">
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Insurance expiry</dt>
                      <dd className="font-medium text-foreground">{bus.insuranceExpiry || "Not set"}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-muted-foreground">Maintenance due</dt>
                      <dd className="font-medium text-foreground">{bus.maintenanceDueDate || "Not set"}</dd>
                    </div>
                  </dl>
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-border">
                  <Button variant="secondary" className="flex-1" onClick={() => setViewingQrBus(bus)} data-tour="transport-admin-bus-qr">
                    <QrCode aria-hidden className="w-4 h-4" />
                    QR
                  </Button>
                  <Button variant="secondary" className="flex-1" onClick={() => setAllocatingBus(bus)} data-tour="transport-admin-bus-allocate">
                    <MapPin aria-hidden className="w-4 h-4" />
                    Allocate
                  </Button>
                  <IconButton label={`Cameras of bus ${bus.busNumber}`} icon={<Video className="w-4 h-4" />} variant="secondary" onClick={() => setCamerasBus(bus)} data-tour="transport-admin-bus-cameras" />
                  <IconButton label={`Edit bus ${bus.busNumber}`} icon={<Edit2 className="w-4 h-4" />} variant="secondary" onClick={() => handleEditClick(bus)} />
                  <IconButton
                    label={`Delete bus ${bus.busNumber}`}
                    icon={<Trash2 className="w-4 h-4" />}
                    variant="secondary"
                    className="text-danger hover:bg-danger-soft"
                    onClick={() => handleDeleteBus(bus.id, bus.busNumber)}
                  />
                </div>
              </Card>
            </li>
          );
        })}
      </ul>

      <BusCamerasSheet
        open={camerasBus != null}
        busId={camerasBus ? Number(camerasBus.id) : null}
        busLabel={camerasBus ? `Bus ${camerasBus.busNumber}` : ""}
        onClose={() => setCamerasBus(null)}
      />

      <TransportAdminBusForm
        open={Boolean(isAddModalOpen || editingBus)}
        editingBus={editingBus}
        formData={formData}
        setFormData={setFormData}
        seatMap={seatMap}
        setSeatMap={setSeatMap}
        teacherSeats={editingBus?.teacherSeatsCount ?? 0}
        saving={saving}
        onSubmit={handleCreateOrUpdateBus}
        onCancel={() => {
          setIsAddModalOpen(false);
          setEditingBus(null);
        }}
      />

      <Sheet
        open={allocatingBus != null}
        onClose={() => setAllocatingBus(null)}
        title="Allocate bus to a route"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setAllocatingBus(null)}>
              Cancel
            </Button>
            <Button type="submit" form="allocate-bus-route-form" disabled={!selectedRouteIdToAllocate}>
              Allocate
            </Button>
          </div>
        }
      >
        {allocatingBus && (
          <form id="allocate-bus-route-form" onSubmit={handleAllocateRoute} className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Bus {allocatingBus.busNumber} ({allocatingBus.registrationNo})
            </p>
            <Field label="Route">
              <Select value={selectedRouteIdToAllocate} onChange={(e) => setSelectedRouteIdToAllocate(e.target.value)}>
                <option value="">Choose a route</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.stops.length} stops
                  </option>
                ))}
              </Select>
            </Field>
          </form>
        )}
      </Sheet>

      <Sheet open={viewingQrBus != null} onClose={() => setViewingQrBus(null)} title="Bus boarding QR" className="sm:max-w-sm">
        {viewingQrBus && (
          <div className="text-center space-y-5">
            <div className="bg-white p-4 rounded-2xl inline-block border border-border">
              <QRCodeSVG
                value={JSON.stringify({ type: "BUS_QR", busId: viewingQrBus.id })}
                size={200}
                bgColor="#ffffff"
                fgColor="#000000"
                level="H"
                title={`Bus ${viewingQrBus.busNumber} boarding QR code`}
              />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground tabular-nums">Bus {viewingQrBus.busNumber}</p>
              <p className="text-sm font-mono text-muted-foreground mt-1">{viewingQrBus.registrationNo}</p>
              <p className="text-sm text-muted-foreground mt-3">
                Print this QR code and stick it on the bus door. Students scan it with the CampusFleet app to mark attendance.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex gap-2">
                <Button variant="secondary" className="flex-1" onClick={() => setViewingQrBus(null)}>
                  Close
                </Button>
                <Button className="flex-1" onClick={() => window.print()}>
                  <Printer aria-hidden className="w-4 h-4" />
                  Print bus QR
                </Button>
              </div>
              <Link
                href={`/transport-admin/buses/${viewingQrBus.id}/seat-qrs`}
                className="inline-flex items-center justify-center h-11 px-4 rounded-xl border border-border bg-card text-sm font-semibold text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                Print seat QR codes ({viewingQrBus.capacity} seats)
              </Link>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}
