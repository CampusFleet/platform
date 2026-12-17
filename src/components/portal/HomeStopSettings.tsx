"use client";

import React, { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Lock, Wallet } from "lucide-react";
import { Alert, Button, Card, LinkButton, Skeleton } from "@/components/ui";
import { HomePickupSection, type HomeLocation, type PickupOption } from "@/components/portal/onboarding";
import { formatRupees, topupPrefillRupees } from "@/lib/fares/wallet-shared";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_SETTINGS_TOUR_ID, studentSettingsTourSteps } from "@/lib/tours/student";

type ZoneState = "FREE" | "ACTIVE_PASS" | "PENDING_PAYMENT";

interface UpgradeQuote {
  fromZoneName: string;
  toZoneName: string;
  fromFeePaise: number;
  toFeePaise: number;
  totalDays: number;
  remainingDays: number;
  upgradePaise: number;
  availablePaise: number;
  shortPaise: number;
  endDate: string;
}

/**
 * Settings: change home location and pickup stop.
 * - Per-trip / expired / unpaid: free update (future rides price by stop distance).
 * - Pending payment: cross-zone changes locked until resolved.
 * - Active semester pass: same-zone free; higher zone shows prorated wallet upgrade quote; lower zone locked until expiry.
 */
export function HomeStopSettings() {
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [home, setHome] = useState<HomeLocation | null>(null);
  const [stopId, setStopId] = useState("");
  const [savedKey, setSavedKey] = useState("");
  const [campusId, setCampusId] = useState<string | null>(null);
  const [zoneState, setZoneState] = useState<ZoneState>("FREE");
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [currentZoneFeePaise, setCurrentZoneFeePaise] = useState<number | null>(null);
  const [expiryDate, setExpiryDate] = useState<string | null>(null);
  const [options, setOptions] = useState<PickupOption[]>([]);
  const [outOfArea, setOutOfArea] = useState(false);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [upgradeQuote, setUpgradeQuote] = useState<UpgradeQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const picked = useRef(true);
  const idemKeyRef = useRef<{ stopId: string; key: string } | null>(null);

  useAutoTour(STUDENT_SETTINGS_TOUR_ID, studentSettingsTourSteps, loaded && !loadError);

  const loadSettings = async () => {
    const r = await fetch("/api/students/home-location", { cache: "no-store" });
    const d = await r.json();
    if (!d.success) throw new Error(d.message);
    setHome(d.home);
    setStopId(d.stopId || "");
    setSavedKey(JSON.stringify([d.home, d.stopId || ""]));
    setCampusId(d.campusId);
    setZoneState((d.zoneState as ZoneState) || (d.zoneLocked ? "ACTIVE_PASS" : "FREE"));
    setZoneId(d.zoneId);
    setCurrentZoneFeePaise(d.currentZoneFeePaise ?? null);
    setExpiryDate(d.subscriptionExpiryDate || null);
    setOptions(d.options || []);
    setOutOfArea(Boolean(d.outOfServiceArea));
  };

  useEffect(() => {
    loadSettings()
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

  const selected = options.find((o) => o.stopId === stopId) || null;
  const changingZone = Boolean(selected && selected.zoneId !== zoneId);
  const selectedFeePaise = selected?.semesterFee != null ? Math.round(Number(selected.semesterFee) * 100) : null;
  const isHigherZoneUpgrade =
    zoneState === "ACTIVE_PASS" && changingZone && currentZoneFeePaise != null && selectedFeePaise != null && selectedFeePaise > currentZoneFeePaise;
  const isLowerZoneDowngrade =
    zoneState === "ACTIVE_PASS" && changingZone && currentZoneFeePaise != null && selectedFeePaise != null && selectedFeePaise < currentZoneFeePaise;
  const isBlockedOtherZone =
    changingZone && (zoneState === "PENDING_PAYMENT" || (zoneState === "ACTIVE_PASS" && !isHigherZoneUpgrade));

  // Fetch server-computed prorated quote whenever a higher-priced zone stop is selected during an active pass.
  useEffect(() => {
    if (!isHigherZoneUpgrade || !stopId) {
      setUpgradeQuote(null);
      setQuoteError(null);
      return;
    }
    const ctrl = new AbortController();
    setQuoteLoading(true);
    setQuoteError(null);
    fetch(`/api/students/home-location/upgrade?stopId=${encodeURIComponent(stopId)}`, { signal: ctrl.signal, cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) throw new Error(d.message || d.error || "Could not calculate upgrade price.");
        setUpgradeQuote(d.quote);
      })
      .catch((e) => {
        if (e?.name !== "AbortError") {
          setUpgradeQuote(null);
          setQuoteError(e.message || "Could not calculate upgrade price.");
        }
      })
      .finally(() => !ctrl.signal.aborted && setQuoteLoading(false));
    return () => ctrl.abort();
  }, [isHigherZoneUpgrade, stopId]);

  if (!loaded) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-40" />
        <Skeleton className="h-11 w-40" />
      </div>
    );
  }
  if (loadError) {
    return (
      <Alert tone="danger" title="Could not load your pickup stop" action={<Button variant="secondary" onClick={() => window.location.reload()}>Try again</Button>}>
        {loadError}
      </Alert>
    );
  }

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
      setZoneId(d.pickup?.zoneId ?? zoneId);
      setMsg({ ok: true, text: d.message || "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const payUpgrade = async () => {
    if (!home || !stopId || !upgradeQuote) return;
    setSaving(true);
    setMsg(null);
    try {
      if (!idemKeyRef.current || idemKeyRef.current.stopId !== stopId) {
        const key = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `zupg-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        idemKeyRef.current = { stopId, key };
      }
      const res = await fetch("/api/students/home-location/upgrade", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idemKeyRef.current.key,
        },
        body: JSON.stringify({ ...home, stopId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) throw new Error(d.message || d.error || "Could not upgrade zone.");
      idemKeyRef.current = null;
      await loadSettings();
      setUpgradeQuote(null);
      setMsg({ ok: true, text: d.message || "Zone upgraded." });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-tour="student-settings-home" className="space-y-3">
      {zoneState === "ACTIVE_PASS" && (
        <p className="text-xs text-muted-foreground flex items-start gap-1.5">
          <Lock aria-hidden className="w-4 h-4 shrink-0" />
          Same-zone stop changes are free. Moving to a higher-priced zone charges the prorated difference from your wallet for the remaining pass days
          {expiryDate ? ` (pass valid until ${expiryDate})` : ""}. Lower zones unlock after your pass ends.
        </p>
      )}
      {zoneState === "PENDING_PAYMENT" && (
        <Alert tone="warning">Finish or cancel your pending payment before changing zones. Stops in your current zone can still be updated.</Alert>
      )}
      {zoneState === "FREE" && (
        <p className="text-xs text-muted-foreground">Changing your stop applies to future trips. Any ride already booked keeps its current bus and fare.</p>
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

      {isLowerZoneDowngrade && (
        <Alert tone="warning">
          This stop is in a lower-priced zone than your active pass{expiryDate ? ` (ends ${expiryDate})` : ""}. You can switch to a lower zone after your pass ends.
        </Alert>
      )}
      {isBlockedOtherZone && !isLowerZoneDowngrade && (
        <Alert tone="warning">
          {zoneState === "PENDING_PAYMENT"
            ? "Finish or cancel your pending payment before switching to a different zone."
            : "This stop is in a different zone from your active pass. Contact the transport office for help."}
        </Alert>
      )}

      {isHigherZoneUpgrade && (
        <Card className="p-4 space-y-3 border-primary/40 bg-brand-50/40 dark:bg-brand-950/30">
          <div className="flex items-start gap-2">
            <ArrowUpRight aria-hidden className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">Upgrade required for this zone</p>
              <p className="text-xs text-muted-foreground">Applies to future trips only. Any ride already booked today keeps its current bus.</p>
            </div>
          </div>
          {quoteLoading && <Skeleton className="h-16 w-full" />}
          {quoteError && <Alert tone="danger">{quoteError}</Alert>}
          {upgradeQuote && (
            <div className="space-y-2 text-xs tabular-nums">
              <div className="grid grid-cols-2 gap-1.5 text-muted-foreground">
                <span>Current zone</span>
                <span className="text-right text-foreground font-medium">{upgradeQuote.fromZoneName} ({formatRupees(upgradeQuote.fromFeePaise)})</span>
                <span>New zone</span>
                <span className="text-right text-foreground font-medium">{upgradeQuote.toZoneName} ({formatRupees(upgradeQuote.toFeePaise)})</span>
                <span>Remaining days</span>
                <span className="text-right text-foreground font-medium">{upgradeQuote.remainingDays} of {upgradeQuote.totalDays} days</span>
                <span>Wallet balance</span>
                <span className="text-right text-foreground font-medium">{formatRupees(upgradeQuote.availablePaise)}</span>
                <span className="text-sm font-semibold text-foreground pt-1 border-t border-border">Upgrade amount</span>
                <span className="text-sm font-bold text-foreground text-right pt-1 border-t border-border">{formatRupees(upgradeQuote.upgradePaise)}</span>
              </div>
              {upgradeQuote.shortPaise > 0 ? (
                <div className="space-y-2 pt-1">
                  <Alert tone="warning">
                    Add at least {formatRupees(upgradeQuote.shortPaise)} to your wallet to upgrade (suggested top-up: ₹{topupPrefillRupees(upgradeQuote.shortPaise)}).
                  </Alert>
                  <LinkButton href="/portal/plan" block className="sm:w-auto">
                    <Wallet aria-hidden className="w-4 h-4" /> Add money to wallet
                  </LinkButton>
                </div>
              ) : (
                <Button block className="sm:w-auto" onClick={payUpgrade} loading={saving}>
                  Pay {formatRupees(upgradeQuote.upgradePaise)} from wallet & upgrade
                </Button>
              )}
            </div>
          )}
        </Card>
      )}

      {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}

      {!isHigherZoneUpgrade && (
        <Button data-tour="student-settings-save-stop" block className="sm:w-auto" onClick={save} loading={saving} disabled={!dirty || !home || !stopId || isBlockedOtherZone}>
          Save home and stop
        </Button>
      )}
    </div>
  );
}
