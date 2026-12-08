"use client";

import React, { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { Alert, Button, Skeleton } from "@/components/ui";
import { HomePickupSection, type HomeLocation, type PickupOption } from "@/components/portal/onboarding";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_SETTINGS_TOUR_ID, studentSettingsTourSteps } from "@/lib/tours/student";

/**
 * Settings: change home location and pickup stop. Same picker as onboarding; saved through
 * PUT /api/students/home-location. After payment, stops in another zone are shown but not accepted.
 */
export function HomeStopSettings() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [home, setHome] = useState<HomeLocation | null>(null);
  const [stopId, setStopId] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [campusId, setCampusId] = useState<string | null>(null);
  const [zoneLocked, setZoneLocked] = useState(false);
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [options, setOptions] = useState<PickupOption[]>([]);
  const [outOfArea, setOutOfArea] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const picked = useRef(true);
  // Settings tour (home stop + seat and shift preference cards below it on the same page).
  useAutoTour(STUDENT_SETTINGS_TOUR_ID, studentSettingsTourSteps, loaded && !loadError);

  useEffect(() => {
    fetch("/api/students/home-location", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) throw new Error(d.message);
        setHome(d.home);
        setStopId(d.stopId || "");
        setSavedKey(JSON.stringify([d.home, d.stopId || ""]));
        setCampusId(d.campusId);
        setZoneLocked(Boolean(d.zoneLocked));
        setZoneId(d.zoneId);
        setOptions(d.options || []);
        setOutOfArea(Boolean(d.outOfServiceArea));
      })
      .catch((e) => setLoadError(e.message || "Could not load your pickup stop."))
      .finally(() => setLoaded(true));
  }, []);

  // Reload stop options when the home pin moves.
  const lat = home?.latitude;
  const lng = home?.longitude;
  useEffect(() => {
    if (!loaded || lat == null || lng == null) return;
    const ctrl = new AbortController();
    const q = new URLSearchParams({ lat: String(lat), lng: String(lng) });
    if (campusId) q.set("campusId", campusId);
    setLoadingOptions(true);
    fetch(`/api/students/pickup-options?${q}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) return;
        const list: PickupOption[] = d.options || [];
        setOptions(list);
        setOutOfArea(Boolean(d.outOfServiceArea));
        setStopId((cur) => (picked.current && list.some((o) => o.stopId === cur && o.routeId) ? cur : d.defaultStopId || ""));
      })
      .catch(() => {})
      .finally(() => !ctrl.signal.aborted && setLoadingOptions(false));
    return () => ctrl.abort();
  }, [lat, lng, campusId, loaded]);

  if (!loaded)
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-11 w-40" />
      </div>
    );
  if (loadError)
    return (
      <Alert tone="danger" title="Could not load your pickup stop" action={<Button variant="secondary" onClick={() => window.location.reload()}>Try again</Button>}>
        {loadError}
      </Alert>
    );

  const selected = options.find((o) => o.stopId === stopId) || null;
  const otherZone = zoneLocked && selected && selected.zoneId !== zoneId;
  const dirty = JSON.stringify([home, stopId]) !== savedKey;

  const save = async () => {
    if (!home || !stopId) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/students/home-location", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...home, stopId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || "Could not save.");
      setSavedKey(JSON.stringify([home, stopId]));
      setMsg({ ok: true, text: d.message || "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-tour="student-settings-home" className="space-y-3">
      {zoneLocked && (
        <p className="text-xs text-muted-foreground flex items-start gap-1.5">
          <Lock aria-hidden className="w-4 h-4 shrink-0" />
          Your pass is paid, so you can only pick stops in your current zone. For another zone, contact the transport office.
        </p>
      )}
      <HomePickupSection
        home={home}
        stopId={stopId}
        campus={null}
        options={options}
        loadingOptions={loadingOptions}
        outOfServiceArea={outOfArea}
        onHome={(h) => {
          picked.current = false;
          setHome(h);
        }}
        onStop={(id) => {
          picked.current = true;
          setStopId(id);
        }}
        showErrors={false}
        title="Home and pickup stop"
      />
      {otherZone && <Alert tone="warning">This stop is in a different zone from your paid pass. Pick a stop in your zone.</Alert>}
      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
      <Button data-tour="student-settings-save-stop" block className="sm:w-auto" onClick={save} loading={saving} disabled={!dirty || !home || !stopId || Boolean(otherZone)}>
        Save home and stop
      </Button>
    </div>
  );
}
