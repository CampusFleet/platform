"use client";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Crosshair, Fuel, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, Button, Card, CardHeader, EmptyState, Field, IconButton, Input, Sheet, Skeleton, useConfirm, useToast } from "@/components/ui";
import { AreaPickerMap } from "@/components/maps/AreaPickerMap";
import { BILL_RULES } from "@/lib/fuel/bills";
import type { FuelPumpRow } from "@/lib/fuel/bills-server";
import { FuelPointsMap } from "./FuelPointsMap";

/** Pumps tab (docs/FUEL_BILLS.md): approved pumps of the campus on a map; add, move or remove (transport admin). */
const API = "/api/transport-admin/fuel/pumps";
type CampusLite = { id: string; name: string; latitude: number | null; longitude: number | null };
type Data = { canEdit: boolean; campuses: CampusLite[]; pumps: FuelPumpRow[] };

export function FuelPumpsSection({ campusId, readOnly }: { campusId: string; readOnly: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FuelPumpRow | "new" | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`${API}${campusId ? `?campusId=${encodeURIComponent(campusId)}` : ""}`, { cache: "no-store" });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not load the pumps.");
      setData(d);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [campusId]);
  useEffect(() => {
    void load();
  }, [load]);
  const canEdit = !readOnly && Boolean(data?.canEdit);
  const names = useMemo(() => new Map((data?.campuses ?? []).map((c) => [c.id, c.name])), [data]);
  const campus = data?.campuses[0] ?? null;
  const centre = campus?.latitude != null && campus?.longitude != null ? { latitude: campus.latitude, longitude: campus.longitude } : null;
  const remove = async (p: FuelPumpRow) => {
    const ok = await confirm({ title: `Remove ${p.name}?`, message: "Bills taken there after this are flagged “Away from approved pumps”. Old bills keep the pump name.", confirmLabel: "Remove pump", destructive: true });
    if (!ok) return;
    const res = await fetch(`${API}?id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) return toast(d.error || "Could not remove the pump.", { tone: "error" });
    toast(`${p.name} removed.`);
    void load();
  };
  if (!data && !error) return <Skeleton className="h-64 w-full" />;
  return (
    <div className="space-y-3">
      {error && <Alert tone="danger">{error}</Alert>}
      {data && (
        <>
          <FuelPointsMap
            points={data.pumps.map((p) => ({ id: p.id, kind: "pump", latitude: p.latitude, longitude: p.longitude, label: p.name, radiusM: p.radiusM }))}
            center={centre}
            ariaLabel={`Map of ${data.pumps.length} approved pumps`}
            className="h-64 sm:h-80 w-full rounded-2xl border border-border overflow-hidden"
          />
          <Card>
            <CardHeader
              title="Approved pumps"
              subtitle="A bill photo taken outside every pump circle is flagged “Away from approved pumps”."
              action={
                canEdit ? (
                  <Button size="sm" onClick={() => setEditing("new")}>
                    <Plus aria-hidden className="w-4 h-4" /> Add pump
                  </Button>
                ) : undefined
              }
            />
            {data.pumps.length === 0 ? (
              <EmptyState icon={<Fuel className="w-6 h-6" />} title="No approved pumps yet">
                {canEdit ? "Add the pumps your buses use. Until then every bill is flagged “Away from approved pumps”." : "The transport admin adds the pumps the buses use."}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-border">
                {data.pumps.map((p) => (
                  <li key={p.id} className="py-2 flex items-center gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-foreground truncate">{p.name}</p>
                      <p className="text-xs text-muted-foreground truncate">{`${p.radiusM} m circle${data.campuses.length > 1 ? ` · ${names.get(p.campusId) ?? p.campusId}` : ""}`}</p>
                    </div>
                    {canEdit && (
                      <>
                        <IconButton label={`Edit ${p.name}`} icon={<Pencil className="w-4 h-4" />} onClick={() => setEditing(p)} />
                        <IconButton label={`Remove ${p.name}`} icon={<Trash2 className="w-4 h-4" />} onClick={() => void remove(p)} />
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
      {editing && (
        <PumpSheet
          pump={editing === "new" ? null : editing}
          campusId={campusId || campus?.id || ""}
          start={editing === "new" ? centre : null}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function PumpSheet({ pump, campusId, start, onClose, onSaved }: { pump: FuelPumpRow | null; campusId: string; start: { latitude: number; longitude: number } | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(pump?.name ?? "");
  const [radius, setRadius] = useState(String(pump?.radiusM ?? BILL_RULES.defaultPumpRadiusM));
  const [pos, setPos] = useState<{ latitude: number; longitude: number } | null>(pump ? { latitude: pump.latitude, longitude: pump.longitude } : start);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const radiusM = Math.min(2000, Math.max(25, Number(radius) || BILL_RULES.defaultPumpRadiusM));
  const here = () => {
    if (!navigator.geolocation) return setError("Location is not available in this browser.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLocating(false);
        setPos({ latitude: Number(p.coords.latitude.toFixed(6)), longitude: Number(p.coords.longitude.toFixed(6)) });
      },
      () => {
        setLocating(false);
        setError("Allow location, or tap the map to place the pump.");
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };
  // Without a campus point, start from the phone's position.
  useEffect(() => {
    if (!pos) here();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    if (!name.trim()) return setError("Enter the pump name.");
    if (!pos) return setError("Place the pump on the map.");
    const r = Number(radius);
    if (!(r >= 25 && r <= 2000)) return setError("The circle must be 25 to 2000 m.");
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...(pump ? { id: pump.id } : {}), ...(campusId ? { campusId } : {}), name: name.trim(), latitude: pos.latitude, longitude: pos.longitude, radiusM: Math.round(r) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.error || "Could not save the pump.");
      toast(`${name.trim()} saved.`);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={pump ? `Edit ${pump.name}` : "Add pump"} footer={<Button block loading={busy} onClick={save}>Save pump</Button>}>
      <div className="space-y-3 min-w-0">
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Pump name" required>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Indian Oil, Haldwani Road" />
        </Field>
        <Field label="Circle (m)" hint="Bills inside this circle count as at the pump">
          <Input inputMode="numeric" value={radius} onChange={(e) => setRadius(e.target.value)} />
        </Field>
        {pos ? (
          <AreaPickerMap value={pos} radiusM={radiusM} onChange={setPos} className="h-64 w-full rounded-2xl border border-border overflow-hidden" />
        ) : (
          <p className="text-sm text-muted-foreground rounded-xl border border-border p-3">{locating ? "Finding your position…" : "Use your position to start the map."}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" loading={locating} onClick={here}>
            <Crosshair aria-hidden className="w-4 h-4" /> Use my position
          </Button>
          {pos && <span className="text-xs text-muted-foreground">{`${pos.latitude.toFixed(5)}, ${pos.longitude.toFixed(5)}`}</span>}
        </div>
        <p className="text-xs text-muted-foreground">Drag the pin or tap the map to move the pump.</p>
      </div>
    </Sheet>
  );
}
