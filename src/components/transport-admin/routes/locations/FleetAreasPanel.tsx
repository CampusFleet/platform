"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Crosshair, MapPin, ParkingSquare, RefreshCw, Warehouse } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Sheet, Skeleton, useToast } from "@/components/ui";
import { MIN_RADIUS_M } from "@/lib/fleet/areas";
import { AreaPickerMap } from "@/components/maps/AreaPickerMap";

/** About 150 m north of the gate: a starting spot for a new parking area, near campus but not on the gate. */
const PARKING_START_OFFSET_DEG = 0.00135;

interface DepotPlace {
  id: string;
  name: string;
  code: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  capacity: number | null;
  hasPolygon: boolean;
  routes: number;
  homeBuses: number;
  drive: { distanceM: number; durationMin: number; updatedAt: string } | null;
}
interface CampusPlaces {
  campus: {
    id: string;
    name: string;
    gate: { latitude: number | null; longitude: number | null; radiusM: number; hasPolygon: boolean };
    parking: { latitude: number | null; longitude: number | null; radiusM: number; capacity: number | null; hasPolygon: boolean };
  };
  depots: DepotPlace[];
}

type Editing =
  | { kind: "GATE"; campus: CampusPlaces["campus"] }
  | { kind: "PARKING"; campus: CampusPlaces["campus"] }
  | { kind: "DEPOT"; depot: DepotPlace };

/**
 * Fleet areas (fleet plan Task 2): each campus's gate area and the parking area where buses wait between shifts,
 * each rest depot's area and capacity, and the empty-drive time between campus and depot (Google road data).
 * A bus counts as "at" a place anywhere inside its area (src/lib/fleet/areas.ts).
 */
export function FleetAreasPanel() {
  const toast = useToast();
  const [places, setPlaces] = useState<CampusPlaces[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [form, setForm] = useState({ latitude: "", longitude: "", radius: "", capacity: "" });
  const [saving, setSaving] = useState(false);
  const [timing, setTiming] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/transport-admin/fleet-areas", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the areas.");
      setPlaces(d.places);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const open = (e: Editing) => {
    setEditing(e);
    if (e.kind === "GATE") setForm({ latitude: "", longitude: "", radius: String(e.campus.gate.radiusM), capacity: "" });
    if (e.kind === "PARKING") {
      const { parking, gate } = e.campus;
      const start =
        parking.latitude != null && parking.longitude != null
          ? { latitude: parking.latitude, longitude: parking.longitude }
          : gate.latitude != null && gate.longitude != null
          ? { latitude: Number((gate.latitude + PARKING_START_OFFSET_DEG).toFixed(6)), longitude: gate.longitude }
          : null;
      setForm({
        latitude: start ? String(start.latitude) : "",
        longitude: start ? String(start.longitude) : "",
        radius: String(e.campus.parking.radiusM),
        capacity: e.campus.parking.capacity != null ? String(e.campus.parking.capacity) : "",
      });
    }
    if (e.kind === "DEPOT") setForm({ latitude: "", longitude: "", radius: String(e.depot.radiusM), capacity: e.depot.capacity != null ? String(e.depot.capacity) : "" });
  };

  const useMyPosition = () => {
    if (!("geolocation" in navigator)) return toast("This browser cannot read your location.", { tone: "error" });
    navigator.geolocation.getCurrentPosition(
      (p) => setForm((f) => ({ ...f, latitude: p.coords.latitude.toFixed(6), longitude: p.coords.longitude.toFixed(6) })),
      () => toast("Could not read your location. Allow location for this site.", { tone: "error" }),
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  const save = async () => {
    if (!editing) return;
    const radius = Math.round(Number(form.radius));
    const capacity = form.capacity === "" ? undefined : Math.round(Number(form.capacity));
    let body: Record<string, unknown>;
    if (editing.kind === "GATE") body = { target: "CAMPUS", campusId: editing.campus.id, gateRadiusM: radius };
    else if (editing.kind === "DEPOT") body = { target: "DEPOT", restZoneId: editing.depot.id, radiusM: radius, ...(capacity !== undefined ? { capacity } : {}) };
    else {
      const latitude = Number(form.latitude);
      const longitude = Number(form.longitude);
      if (!form.latitude || !form.longitude || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return toast("Enter the parking area's position, or use your current position.", { tone: "error" });
      body = { target: "CAMPUS", campusId: editing.campus.id, parking: { latitude, longitude, radiusM: radius, capacity: capacity ?? 0 } };
    }
    setSaving(true);
    try {
      const r = await fetch("/api/transport-admin/fleet-areas", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save the area.");
      toast("Area saved.");
      setEditing(null);
      load();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  const workOutTimes = async (campusId: string) => {
    setTiming(campusId);
    try {
      const r = await fetch("/api/transport-admin/fleet-areas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "DRIVE_TIMES", campusId }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not work out the drive times.");
      toast(d.failed?.length ? `${d.done} depots done. ${d.failed.join("; ")}` : `Drive times worked out for ${d.done} depots.`, { tone: d.failed?.length ? "error" : "success" });
      load();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setTiming(null);
    }
  };

  if (error) return <Alert tone={error.includes("20270102") ? "warning" : "danger"} title="Bus areas">{error}</Alert>;
  if (!places) return <Skeleton className="h-48 rounded-2xl" />;

  const min = editing ? MIN_RADIUS_M[editing.kind === "GATE" ? "CAMPUS_GATE" : editing.kind === "PARKING" ? "CAMPUS_PARKING" : "REST_DEPOT"] : 100;

  return (
    <section className="space-y-4" aria-labelledby="fleet-areas-title">
      <div>
        <h2 id="fleet-areas-title" className="text-base font-semibold text-foreground">Bus areas</h2>
        <p className="text-sm text-muted-foreground">
          A bus counts as at a place anywhere inside its area, so GPS error does not hide a parked bus. Buses wait in the campus parking area between shifts and sleep at their depot.
        </p>
      </div>
      {places.map((p) => (
        <Card key={p.campus.id} className="space-y-4">
          <CardHeader title={p.campus.name} subtitle="Campus gate, parking and depots" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AreaRow
              icon={<MapPin className="w-4 h-4" />}
              title="Campus gate"
              lines={[`Area ${p.campus.gate.radiusM} m around the campus position${p.campus.gate.hasPolygon ? " (drawn shape)" : ""}`]}
              onEdit={() => open({ kind: "GATE", campus: p.campus })}
            />
            <AreaRow
              icon={<ParkingSquare className="w-4 h-4" />}
              title="Campus parking"
              lines={
                p.campus.parking.latitude == null
                  ? ["Not set. Buses waiting between shifts are counted at the gate."]
                  : [`Area ${p.campus.parking.radiusM} m`, p.campus.parking.capacity != null ? `${p.campus.parking.capacity} buses fit` : "Capacity not set"]
              }
              warn={p.campus.parking.latitude == null}
              onEdit={() => open({ kind: "PARKING", campus: p.campus })}
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-foreground">Rest depots ({p.depots.length})</h3>
              <Button size="sm" variant="secondary" loading={timing === p.campus.id} disabled={!p.depots.length} onClick={() => workOutTimes(p.campus.id)}>
                <RefreshCw aria-hidden className="w-4 h-4" /> Work out drive times
              </Button>
            </div>
            {p.depots.length === 0 ? (
              <p className="text-sm text-muted-foreground">No depot yet. Add one in the corridor studio.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {p.depots.map((d) => (
                  <AreaRow
                    key={d.id}
                    icon={<Warehouse className="w-4 h-4" />}
                    title={d.name}
                    badge={d.capacity != null && d.homeBuses > d.capacity ? <Badge tone="amber">Over by {d.homeBuses - d.capacity}</Badge> : undefined}
                    lines={[
                      `Area ${d.radiusM} m · ${d.capacity != null ? `${d.capacity} buses fit` : "capacity not set"}`,
                      `${d.routes} ${d.routes === 1 ? "route" : "routes"} · ${d.homeBuses} ${d.homeBuses === 1 ? "bus sleeps" : "buses sleep"} here`,
                      d.drive ? `${d.drive.durationMin} min, ${(d.drive.distanceM / 1000).toFixed(1)} km to campus` : "Drive time not worked out",
                    ]}
                    warn={!d.drive}
                    onEdit={() => open({ kind: "DEPOT", depot: d })}
                  />
                ))}
              </div>
            )}
          </div>
        </Card>
      ))}

      <Sheet
        open={editing != null}
        onClose={() => setEditing(null)}
        title={editing?.kind === "GATE" ? "Campus gate area" : editing?.kind === "PARKING" ? "Campus parking area" : editing ? `${editing.depot.name} area` : ""}
        className="sm:max-w-md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} loading={saving}>Save area</Button>
          </div>
        }
      >
        <div className="space-y-3">
          {editing?.kind === "PARKING" && (
            <>
              <p className="text-sm text-muted-foreground">
                {editing.campus.parking.latitude == null ? "The pin starts near the campus gate. " : ""}Drag the pin, or tap the map, to the middle of the parking area. The circle shows the area.
              </p>
              {Number.isFinite(Number(form.latitude)) && Number.isFinite(Number(form.longitude)) && form.latitude !== "" && form.longitude !== "" ? (
                <AreaPickerMap
                  value={{ latitude: Number(form.latitude), longitude: Number(form.longitude) }}
                  radiusM={Math.max(min, Number(form.radius) || min)}
                  reference={editing.campus.gate.latitude != null && editing.campus.gate.longitude != null ? { latitude: editing.campus.gate.latitude, longitude: editing.campus.gate.longitude } : null}
                  referenceLabel="Gate"
                  onChange={(p) => setForm((f) => ({ ...f, latitude: String(p.latitude), longitude: String(p.longitude) }))}
                  className="h-64 sm:h-72 w-full rounded-xl border border-border overflow-hidden"
                />
              ) : (
                <p className="text-sm text-muted-foreground rounded-xl border border-border p-3">This campus has no position yet, so the map cannot start near it. Use your position or enter it below.</p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Field label="Latitude"><Input inputMode="decimal" value={form.latitude} onChange={(e) => setForm({ ...form, latitude: e.target.value })} /></Field>
                <Field label="Longitude"><Input inputMode="decimal" value={form.longitude} onChange={(e) => setForm({ ...form, longitude: e.target.value })} /></Field>
              </div>
              <Button variant="secondary" block onClick={useMyPosition}><Crosshair aria-hidden className="w-4 h-4" /> Use my current position</Button>
            </>
          )}
          <Field label="Area size (metres from the centre)" hint={`At least ${min} m (GPS is often 20–50 m off).`}>
            <Input inputMode="numeric" value={form.radius} onChange={(e) => setForm({ ...form, radius: e.target.value.replace(/[^0-9]/g, "") })} />
          </Field>
          {editing?.kind !== "GATE" && (
            <Field label="Buses that fit">
              <Input inputMode="numeric" value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value.replace(/[^0-9]/g, "") })} />
            </Field>
          )}
        </div>
      </Sheet>
    </section>
  );
}

function AreaRow({ icon, title, lines, onEdit, warn, badge }: { icon: React.ReactNode; title: string; lines: string[]; onEdit: () => void; warn?: boolean; badge?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border p-3 min-w-0 flex gap-3">
      <span aria-hidden className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${warn ? "bg-warning-soft text-warning" : "bg-subtle text-primary"}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{title}</p>
          {badge}
        </div>
        {lines.map((l, i) => (
          <p key={i} className="text-xs text-muted-foreground">{l}</p>
        ))}
      </div>
      <Button size="sm" variant="secondary" onClick={onEdit} className="shrink-0">Edit</Button>
    </div>
  );
}
