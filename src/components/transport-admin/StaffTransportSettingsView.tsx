"use client";

import React, { useEffect, useState, useCallback } from "react";
import { AlertTriangle, ArrowRightLeft, BellRing, CheckCircle2, CreditCard, LifeBuoy, MapPin, Navigation, Route, Save, ScanFace, ScanLine, Shield } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, PageHeader, Select, Skeleton, cn, useConfirm, useToast } from "@/components/ui";
import { BusScopePicker, toggleBusId, type CampusBus } from "./BusScopePicker";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_TRANSIT_TOUR_ID, taTransitTourSteps } from "@/lib/tours/transport-admin";
import type { TransportSettings, ValidationLocksConfig } from "@/lib/types";
import { DEFAULT_VALIDATION_LOCKS, GPS_RADIUS_MAX_M, GPS_RADIUS_MIN_M } from "@/lib/types";
import { ALWAYS_ON_BACKUPS, broadcastAttendanceModeChange } from "@/lib/attendance";
import { activeMethodCount, normalizeLocks } from "@/lib/attendance/locks";
import { attendanceModeFor } from "@/lib/settings/validation-locks";
import { store } from "@/lib/client-store";

// ─── Default settings (before DB load) ──────────────────────────────────────

const DEFAULT_SETTINGS: TransportSettings = {
  id: "",
  maxWalkDistanceKm: 3.0,
  autoAssignmentEnabled: true,
  seatSelectionMode: "AT_ATTENDANCE",
  attendanceMode: "ALL",
  validationLocks: DEFAULT_VALIDATION_LOCKS,
  minFillPercent: 60,
  maxRideTimeMins: 90,
  capacityBufferPercent: 10,
  switchAutoApproveBelowPct: 90,
  rollCallMinutesBefore: 5,
};

// ─── Component ──────────────────────────────────────────────────────────────

type Targets = { campuses: { id: string; name: string; hasOwn: boolean }[]; canEditDefault: boolean };
type SwitchKey = "gps" | "faceId" | "rfid" | "dynamicQr";

/** `readOnlyReason`: shown when the viewer may not change technical setup (src/lib/security/engineering.ts). */
export default function StaffTransportSettingsView({ readOnlyReason = null }: { readOnlyReason?: string | null } = {}) {
  const [settings, setSettings] = useState<TransportSettings>(DEFAULT_SETTINGS);
  const [originalSettings, setOriginalSettings] = useState<TransportSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  useAutoTour(TA_TRANSIT_TOUR_ID, taTransitTourSteps, !loading);
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [hasChanges, setHasChanges] = useState(false);
  // Which settings are shown: "default" (shared by all campuses) or a campus id. Engineers only get their campuses.
  const [target, setTarget] = useState<string | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [source, setSource] = useState<"campus" | "default">("default");
  // Buses of the selected campus (bus chips) and whether Face ID / RFID / the door display run on some buses only.
  const [buses, setBuses] = useState<CampusBus[]>([]);
  const [pilot, setPilot] = useState(false);
  const [rfidSome, setRfidSome] = useState(false);
  const [doorSome, setDoorSome] = useState(false);

  const fetchSettings = useCallback(async (which: string | null) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/fleet/settings${which ? `?campusId=${encodeURIComponent(which)}` : ""}`, { cache: "no-store" });
      const data = await res.json();
      if (data.success && data.settings) {
        setSettings(data.settings);
        setOriginalSettings(data.settings);
        setPilot(Boolean(data.settings.validationLocks?.faceIdBusIds?.length));
        setRfidSome(Boolean(data.settings.validationLocks?.rfidBusIds?.length));
        setDoorSome(Boolean(data.settings.validationLocks?.dynamicQrBusIds?.length));
        setBuses(Array.isArray(data.buses) ? data.buses : []);
        setSource(data.source === "campus" ? "campus" : "default");
        if (data.targets) setTargets(data.targets);
        if (!which && data.targets) {
          // First load: global roles start on the shared settings, everyone else on their first campus.
          const first = data.targets.canEditDefault ? "default" : data.targets.campuses[0]?.id ?? "default";
          setTarget(first);
          if (first !== "default") return fetchSettings(first);
        }
      }
    } catch (err) {
      console.error("Failed to load transport settings:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSettings(null);
  }, [fetchSettings]);

  const confirm = useConfirm();
  const pick = async (which: string) => {
    if (hasChanges && !(await confirm({ title: "Leave without saving?", message: "Your changes to these settings are not saved.", confirmLabel: "Leave" }))) return;
    setTarget(which);
    void fetchSettings(which);
  };
  const campusName = targets?.campuses.find((c) => c.id === target)?.name ?? null;
  const editingCampus = Boolean(target && target !== "default");
  const noTarget = Boolean(targets && !targets.canEditDefault && targets.campuses.length === 0);
  const readOnly = Boolean(readOnlyReason) || noTarget;

  const useShared = async () => {
    if (!editingCampus || !target) return;
    const res = await fetch(`/api/fleet/settings?campusId=${encodeURIComponent(target)}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!data.success) return showToast(data.error || "Could not reset the campus.", "error");
    showToast(`${campusName ?? "This campus"} uses the shared settings again.`, "success");
    void fetchSettings(target);
  };

  // Track changes
  useEffect(() => {
    const changed = JSON.stringify(settings) !== JSON.stringify(originalSettings);
    setHasChanges(changed);
  }, [settings, originalSettings]);

  // Save handler
  const handleSave = async () => {
    setSaving(true);
    try {
      const currentUser = store.getCurrentUser();
      const res = await fetch("/api/fleet/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...settings,
          campusId: target ?? "default",
          updatedBy: currentUser?.id || undefined,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setOriginalSettings(data.settings);
        setSettings(data.settings);
        setPilot(Boolean(data.settings.validationLocks?.faceIdBusIds?.length));
        setRfidSome(Boolean(data.settings.validationLocks?.rfidBusIds?.length));
        setDoorSome(Boolean(data.settings.validationLocks?.dynamicQrBusIds?.length));
        setSource(data.source === "campus" ? "campus" : "default");
        if (data.settings?.attendanceMode) {
          broadcastAttendanceModeChange(data.settings.attendanceMode, data.settings.validationLocks);
        }
        showToast(editingCampus ? `Saved for ${campusName ?? "this campus"}.` : "Shared settings saved for every campus without its own.", "success");
      } else {
        showToast(data.error || data.message || "Failed to save settings.", "error");
      }
    } catch (err) {
      showToast("Network error. Please try again.", "error");
    } finally {
      setSaving(false);
    }
  };

  const showToast = (message: string, type: "success" | "error") => {
    toast(message, { tone: type });
  };

  const resetToDefaults = () => {
    setSettings(DEFAULT_SETTINGS);
    setPilot(false);
    setRfidSome(false);
    setDoorSome(false);
  };

  // Update individual setting
  const updateSetting = <K extends keyof TransportSettings>(key: K, value: TransportSettings[K]) => {
    setSettings(prev => ({ ...prev, [key]: value }));
  };

  const currentLocks: ValidationLocksConfig = normalizeLocks(settings.validationLocks ?? DEFAULT_VALIDATION_LOCKS);
  // Always-on backups (conductor's QR, campus QR, pass scan, card check) are not counted.
  const activeLocksCount = activeMethodCount(currentLocks);

  const setLocks = (next: ValidationLocksConfig) => {
    setSettings((prev) => ({ ...prev, validationLocks: next, attendanceMode: attendanceModeFor(next) }));
  };

  const toggleLock = (lockKey: SwitchKey) => {
    const isCurrentlyActive = currentLocks[lockKey];
    if (isCurrentlyActive && activeLocksCount <= 1) {
      showToast("Keep at least one boarding check on so students can board.", "error");
      return;
    }
    setLocks({ ...currentLocks, [lockKey]: !isCurrentlyActive });
  };

  const setPilotMode = (mode: "all" | "some") => {
    setPilot(mode === "some");
    if (mode === "all") setLocks({ ...currentLocks, faceIdBusIds: [] });
  };

  const togglePilotBus = (busId: number) => setLocks({ ...currentLocks, faceIdBusIds: toggleBusId(currentLocks.faceIdBusIds, busId) });

  const setRfidMode = (mode: "all" | "some") => {
    setRfidSome(mode === "some");
    if (mode === "all") setLocks({ ...currentLocks, rfidBusIds: [] });
  };
  const setDoorMode = (mode: "all" | "some") => {
    setDoorSome(mode === "some");
    if (mode === "all") setLocks({ ...currentLocks, dynamicQrBusIds: [] });
  };
  const toggleDoorBus = (busId: number) => setLocks({ ...currentLocks, dynamicQrBusIds: toggleBusId(currentLocks.dynamicQrBusIds, busId) });

  const toggleRfidBus = (busId: number) => setLocks({ ...currentLocks, rfidBusIds: toggleBusId(currentLocks.rfidBusIds, busId) });

  const radius = currentLocks.gpsRadiusM;
  const rawRadius = Number(settings.validationLocks?.gpsRadiusM);
  const radiusError =
    currentLocks.gps && !(Number.isInteger(rawRadius) && rawRadius >= GPS_RADIUS_MIN_M && rawRadius <= GPS_RADIUS_MAX_M)
      ? `Enter a whole number from ${GPS_RADIUS_MIN_M} to ${GPS_RADIUS_MAX_M}.`
      : null;
  const pilotError = currentLocks.faceId && pilot && currentLocks.faceIdBusIds.length === 0 ? "Pick at least one bus, or choose “All buses”." : null;
  const rfidError = currentLocks.rfid && rfidSome && currentLocks.rfidBusIds.length === 0 ? "Pick at least one bus, or choose “All buses”." : null;
  const doorError = currentLocks.dynamicQr && doorSome && currentLocks.dynamicQrBusIds.length === 0 ? "Pick at least one bus, or choose “All buses”." : null;
  const blockSave = Boolean(radiusError || pilotError || rfidError || doorError);

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6" aria-busy="true">
        <span role="status" className="sr-only">
          Loading transport settings…
        </span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-72 rounded-2xl" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Skeleton className="h-48 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      </div>
    );
  }

  const LOCKS: { key: SwitchKey; icon: React.ReactNode; title: string; badge?: string; description: string }[] = [
    {
      key: "gps",
      icon: <Navigation className="w-5 h-5" />,
      title: "GPS check-in",
      badge: "Default",
      description: "Students tap “Mark me on the bus” near their own bus.",
    },
    {
      key: "faceId",
      icon: <ScanFace className="w-5 h-5" />,
      title: "Face ID",
      description: "The bus camera checks the student's face.",
    },
    {
      key: "rfid",
      icon: <CreditCard className="w-5 h-5" />,
      title: "RFID smart card",
      description: "Students tap a card on the door reader (ESP32/RC522). Works offline and syncs later.",
    },
    {
      key: "dynamicQr",
      icon: <ScanLine className="w-5 h-5" />,
      title: "ESP32 door display",
      description: "Rolling QR on a screen at the bus door.",
    },
  ];

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <PageHeader
        title={editingCampus && targets && targets.campuses.length === 1 && !targets.canEditDefault ? `Transit settings for ${campusName}` : "Transit settings"}
        description="Boarding checks, walking distance, ride time and bus switch rules."
        actions={
          <>
            <Button variant="secondary" onClick={resetToDefaults} disabled={readOnly}>
              Reset to defaults
            </Button>
            <Button onClick={handleSave} loading={saving} disabled={!hasChanges || readOnly || blockSave} data-tour="transport-admin-save-settings">
              {!saving && <Save aria-hidden className="w-4 h-4" />}
              {saving ? "Saving…" : "Save settings"}
            </Button>
          </>
        }
      />
      {targets && (targets.campuses.length > 1 || (targets.canEditDefault && targets.campuses.length > 0)) && (
        <Field label="Settings for" className="max-w-md">
          <Select value={target ?? "default"} onChange={(e) => void pick(e.target.value)} data-tour="transit-settings-campus">
            {targets.canEditDefault && <option value="default">Shared settings (every campus without its own)</option>}
            {targets.campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.hasOwn ? " · own settings" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {editingCampus && (
        <Alert
          tone={source === "campus" ? "success" : "info"}
          title={source === "campus" ? `${campusName} uses its own settings` : `${campusName} uses the shared settings`}
          action={
            source === "campus" && !readOnly ? (
              <Button variant="ghost" size="sm" onClick={useShared}>
                Use the shared settings again
              </Button>
            ) : undefined
          }
        >
          {source === "campus" ? "Changes here apply only to this campus's buses and students." : "Using the shared settings until you save. Saving gives this campus its own settings."}
        </Alert>
      )}
      {noTarget && !readOnlyReason && (
        <Alert tone="info" title="View only">
          You have no campus yet. Ask your administrator to assign your campus on Accounts and roles.
        </Alert>
      )}
      {readOnlyReason && (
        <Alert tone="info" title="View only">
          {readOnlyReason}
        </Alert>
      )}

      {hasChanges && (
        <Alert tone={blockSave ? "warning" : "info"} title="Unsaved changes">
          {blockSave ? "Fix the boarding checks below before saving." : "Save to apply these settings to all buses."}
        </Alert>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SettingsCard
          fullWidth
          icon={<ScanFace className="w-5 h-5" />}
          title="Boarding checks"
          description="Turn on the ways students can check in at their bus. All checks that are on work at the same time; a student is only counted once."
        >
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-subtle border border-border" data-tour="transport-admin-checks-summary">
              <p className="text-sm font-semibold text-foreground flex flex-wrap items-center gap-2">
                <span className="tabular-nums">{activeLocksCount} of {LOCKS.length} checks on</span>
                <Badge tone={activeLocksCount > 1 ? "green" : "blue"}>{activeLocksCount > 1 ? "Any check works" : "Single check"}</Badge>
              </p>
              <p className="text-xs text-muted-foreground">At least one check must stay on.</p>
            </div>

            <ul className="space-y-2" data-tour="transport-admin-boarding-checks">
              {LOCKS.map((lock) => {
                const on = currentLocks[lock.key];
                return (
                  <li key={lock.key} className={cn("rounded-xl border transition-colors", on ? "border-primary/40 bg-brand-50/60 dark:bg-brand-950/30" : "border-border bg-card")}>
                    <label className={cn("flex items-center justify-between gap-4 p-4 select-none", readOnly ? "cursor-default" : "cursor-pointer")}>
                      <span className="flex items-start gap-3 min-w-0">
                        <span
                          aria-hidden
                          className={cn("p-2.5 rounded-xl shrink-0", on ? "bg-primary text-primary-foreground" : "bg-subtle text-muted-foreground")}
                        >
                          {lock.icon}
                        </span>
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">{lock.title}</span>
                            {lock.badge && <Badge tone="brand">{lock.badge}</Badge>}
                          </span>
                          <span className="block text-xs text-muted-foreground mt-1">{lock.description}</span>
                        </span>
                      </span>
                      <span className="flex items-center gap-3 shrink-0">
                        <span className={cn("text-xs font-medium hidden sm:inline", on ? "text-primary" : "text-muted-foreground")}>{on ? "On" : "Off"}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          checked={on}
                          disabled={readOnly}
                          onChange={() => toggleLock(lock.key)}
                          className="peer sr-only"
                          aria-label={lock.title}
                        />
                        <span
                          aria-hidden
                          className={cn(
                            "relative inline-flex h-7 w-12 items-center rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-60",
                            on ? "bg-primary" : "bg-muted-foreground/40"
                          )}
                        >
                          <span className={cn("inline-block h-5 w-5 rounded-full bg-white transition-transform", on ? "translate-x-6" : "translate-x-1")} />
                        </span>
                      </span>
                    </label>

                    {lock.key === "gps" && on && (
                      <div className="px-4 pb-4" data-tour="transit-gps-distance">
                        <Field
                          label="Check-in distance (metres)"
                          error={radiusError}
                          hint={`How close the student's phone must be to the bus's live GPS (${GPS_RADIUS_MIN_M}–${GPS_RADIUS_MAX_M} m). Default 100 m.`}
                          className="max-w-xs"
                        >
                          <Input
                            type="number"
                            inputMode="numeric"
                            min={GPS_RADIUS_MIN_M}
                            max={GPS_RADIUS_MAX_M}
                            step={10}
                            disabled={readOnly}
                            value={Number.isFinite(rawRadius) ? rawRadius : ""}
                            onChange={(e) => setLocks({ ...currentLocks, gpsRadiusM: e.target.value === "" ? Number.NaN : Number(e.target.value) })}
                            onBlur={() => setLocks({ ...currentLocks, gpsRadiusM: radius })}
                          />
                        </Field>
                      </div>
                    )}

                    {lock.key === "faceId" && on && (
                      <div className="px-4 pb-4" data-tour="transit-face-id-buses">
                        <BusScopePicker
                          label="Buses that use Face ID"
                          groupLabel="Face ID buses"
                          some={pilot}
                          onModeChange={(v) => {
                            if (v === "some" && !editingCampus) {
                              showToast("Pick a campus first. The shared settings cannot have a Face ID pilot.", "error");
                              return;
                            }
                            setPilotMode(v);
                          }}
                          buses={buses}
                          selected={currentLocks.faceIdBusIds}
                          onToggle={togglePilotBus}
                          readOnly={readOnly}
                          error={pilotError}
                          hint="Face ID is optional at onboarding while it runs on some buses."
                        />
                      </div>
                    )}

                    {lock.key === "rfid" && on && (
                      <div className="px-4 pb-4" data-tour="transit-rfid-buses">
                        <BusScopePicker
                          label="Buses that use RFID"
                          groupLabel="RFID buses"
                          some={rfidSome}
                          onModeChange={(v) => {
                            if (v === "some" && !editingCampus) {
                              showToast("Pick a campus first. The shared settings cannot have RFID buses.", "error");
                              return;
                            }
                            setRfidMode(v);
                          }}
                          buses={buses}
                          selected={currentLocks.rfidBusIds}
                          onToggle={toggleRfidBus}
                          readOnly={readOnly}
                          error={rfidError}
                          canPick={(bus) => bus.readerInstalled === true}
                          hint="Only buses with a reader can be picked. Readers on other buses still read cards, but nobody is marked there."
                        />
                      </div>
                    )}
                    {lock.key === "dynamicQr" && on && (
                      <div className="px-4 pb-4" data-tour="transit-door-display-buses">
                        <BusScopePicker
                          label="Buses that use the door display"
                          groupLabel="Door display buses"
                          some={doorSome}
                          onModeChange={(v) => {
                            if (v === "some" && !editingCampus) {
                              showToast("Pick a campus first. The shared settings cannot have a door display bus list.", "error");
                              return;
                            }
                            setDoorMode(v);
                          }}
                          buses={buses}
                          selected={currentLocks.dynamicQrBusIds}
                          onToggle={toggleDoorBus}
                          readOnly={readOnly}
                          error={doorError}
                          canPick={(bus) => bus.displayInstalled === true}
                          hint="Only buses with a door display can be picked. Students on other buses use the other checks."
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            <p className="flex items-start gap-2 text-xs text-muted-foreground" data-tour="transit-always-on">
              <LifeBuoy aria-hidden className="w-4 h-4 shrink-0 mt-px" />
              <span>{ALWAYS_ON_BACKUPS}</span>
            </p>
          </div>
        </SettingsCard>

        <SettingsCard tour="transport-admin-walk-distance" icon={<MapPin className="w-5 h-5" />} title="Walking distance" description="How far a student may walk from home to their bus stop.">
          <div className="space-y-4">
            <RangeField
              id="max-walk"
              label="Max walking distance"
              min={0.5}
              max={10}
              step={0.5}
              value={settings.maxWalkDistanceKm}
              unit="km"
              onChange={(v) => updateSetting("maxWalkDistanceKm", v)}
              hint={`Students farther than this are flagged for review. At 5 km/h that is about ${Math.round((settings.maxWalkDistanceKm / 5) * 60)} minutes.`}
            />
            <Alert tone="info">
              When a student saves their home location, the nearest stop within this distance is assigned. Bus switch requests also use this value.
            </Alert>
          </div>
        </SettingsCard>

        <SettingsCard icon={<Route className="w-5 h-5" />} title="Ride time" description="Longest ride allowed on one route.">
          <RangeField
            id="max-ride"
            label="Max ride time per route"
            min={30}
            max={1440}
            step={15}
            value={settings.maxRideTimeMins}
            unit="min"
            onChange={(v) => updateSetting("maxRideTimeMins", v)}
            hint={`The route generator won't create routes longer than this (${formatHoursMins(settings.maxRideTimeMins)}). Up to 24 hours.`}
          />
        </SettingsCard>

        <SettingsCard
          tour="ta-transit-rollcall"
          icon={<BellRing className="w-5 h-5" />}
          title="Roll call before departure"
          description="Asks every student on the bus list: are you in the bus?"
        >
          <RangeField
            id="roll-call-minutes"
            label="Start the roll call this long before the bus leaves"
            min={1}
            max={30}
            step={1}
            value={settings.rollCallMinutesBefore ?? 5}
            unit="min"
            onChange={(v) => updateSetting("rollCallMinutesBefore", v)}
            hint={`Students get a notification ${settings.rollCallMinutesBefore ?? 5} min before the shift starts, and one reminder 2 min before. The conductor can also start it.`}
          />
        </SettingsCard>

        <SettingsCard
          fullWidth
          icon={<ArrowRightLeft className="w-5 h-5" />}
          title="Bus switch requests"
          description="When a student's request to change bus is approved automatically."
        >
          <div className="space-y-4">
            <RangeField
              id="switch-auto"
              label="Auto-approve when the new bus is less full than"
              min={50}
              max={100}
              step={5}
              value={settings.switchAutoApproveBelowPct}
              unit="%"
              onChange={(v) => updateSetting("switchAutoApproveBelowPct", v)}
              hint="Requests above this go to the transport manager for review."
            />

            <div className="rounded-xl border border-border p-3 sm:p-4">
              <p className="text-sm font-semibold text-foreground mb-3">What happens to a request</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <DecisionPreview
                  icon={<CheckCircle2 aria-hidden className="w-4 h-4 text-success" />}
                  title="Approved automatically"
                  description={`All checks pass. New bus under ${settings.switchAutoApproveBelowPct}% full and walk under ${settings.maxWalkDistanceKm} km.`}
                  color="green"
                />
                <DecisionPreview
                  icon={<AlertTriangle aria-hidden className="w-4 h-4 text-warning" />}
                  title="Manager review"
                  description={`Some concerns, e.g. bus ${settings.switchAutoApproveBelowPct}–100% full or walk ${settings.maxWalkDistanceKm}–${settings.maxWalkDistanceKm + 1} km.`}
                  color="amber"
                />
                <DecisionPreview
                  icon={<Shield aria-hidden className="w-4 h-4 text-danger" />}
                  title="Denied automatically"
                  description={`Bus full, walk over ${settings.maxWalkDistanceKm + 1} km, or a compliance problem. The manager can override.`}
                  color="red"
                />
              </div>
            </div>
          </div>
        </SettingsCard>
      </div>
    </div>
  );
}

// ─── Sub-components ─────────────────────────────────────────────────────────

function SettingsCard({
  icon,
  title,
  description,
  children,
  fullWidth,
  tour,
}: {
  /** data-tour on the card (coach-mark anchor). */
  tour?: string;
  icon: React.ReactNode;
  title: string;
  description: string;
  children: React.ReactNode;
  fullWidth?: boolean;
}) {
  return (
    <Card className={fullWidth ? "lg:col-span-2" : ""} data-tour={tour}>
      <CardHeader icon={icon} title={title} subtitle={description} />
      {children}
    </Card>
  );
}

function RangeField({
  id,
  label,
  min,
  max,
  step,
  value,
  unit,
  onChange,
  hint,
}: {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
  onChange: (v: number) => void;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-foreground">
        {label}
      </label>
      <div className="flex items-center gap-4">
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-describedby={hint ? `${id}-hint` : undefined}
          aria-valuetext={`${value} ${unit}`}
          onChange={(e) => onChange(step < 1 ? parseFloat(e.target.value) : parseInt(e.target.value))}
          className="flex-1 h-11 cursor-pointer accent-primary"
        />
        <output htmlFor={id} className="shrink-0 min-w-[4.5rem] px-3 py-2 rounded-xl bg-subtle border border-border text-center">
          <span className="text-2xl font-bold tabular-nums text-foreground">{value}</span>
          <span className="text-xs text-muted-foreground ml-0.5">{unit}</span>
        </output>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}

function DecisionPreview({
  icon,
  title,
  description,
  color,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  color: "green" | "amber" | "red";
}) {
  const bgMap = {
    green: "bg-success-soft border-success/30",
    amber: "bg-warning-soft border-warning/30",
    red: "bg-danger-soft border-danger/30",
  };

  return (
    <div className={cn("p-3 rounded-xl border", bgMap[color])}>
      <div className="flex items-center gap-1.5 mb-1.5">
        {icon}
        <span className="text-sm font-semibold text-foreground">{title}</span>
      </div>
      <p className="text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

/** 90 → "1 h 30 min", 120 → "2 hours", 45 → "45 min". */
function formatHoursMins(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} ${h === 1 ? "hour" : "hours"}`;
  return `${h} h ${m} min`;
}
