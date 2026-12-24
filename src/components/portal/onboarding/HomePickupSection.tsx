"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Check, Crosshair, MapPin, Search, X } from "lucide-react";
import type { Stop } from "@/lib/types";
import { MapBoundary } from "@/components/maps/MapBoundary";
import { Alert, Badge, Button, Card, CardHeader, cn, Field, Input, Skeleton } from "@/components/ui";
import type { CampusOption, HomeLocation, PickupOption } from "./form";

const OnboardingPinMap = dynamic(() => import("@/components/maps/OnboardingPinMap"), {
  ssr: false,
  loading: () => <Skeleton className="w-full h-[260px] rounded-2xl" />,
});

interface Suggestion {
  formattedAddress: string;
  mainText?: string;
  secondaryText?: string;
  latitude: number;
  longitude: number;
}

/**
 * Section 2: home location and pickup stop. The student searches an address, uses GPS, or drags the
 * pin. Stops, zone and fee come from GET /api/students/pickup-options; the server re-checks the
 * choice on save. A stop with no route cannot be chosen; a stop with no zone shows "Fee not set".
 */
export function HomePickupSection({
  home,
  stopId,
  campus,
  options,
  loadingOptions,
  outOfServiceArea,
  onHome,
  onStop,
  showErrors,
  title = "2. Home and pickup stop",
}: {
  home: HomeLocation | null;
  stopId: string;
  campus: CampusOption | null;
  options: PickupOption[];
  loadingOptions: boolean;
  outOfServiceArea: boolean;
  onHome: (h: HomeLocation) => void;
  onStop: (id: string) => void;
  showErrors: boolean;
  title?: string;
}) {
  const [query, setQuery] = useState(home?.address || "");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const debounce = useRef<ReturnType<typeof setTimeout>>();
  const typed = useRef(false);

  useEffect(() => {
    if (!typed.current && home?.address) setQuery(home.address);
  }, [home?.address]);

  const search = (text: string) => {
    typed.current = true;
    setQuery(text);
    setNotice(null);
    if (debounce.current) clearTimeout(debounce.current);
    if (text.trim().length < 3) {
      setSuggestions([]);
      return;
    }
    debounce.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/geo/geocode?address=${encodeURIComponent(text.trim())}`);
        const data = await res.json();
        const list: Suggestion[] = data.results?.length ? data.results : data.isFuzzy ? data.suggestions || [] : [];
        setSuggestions(list.slice(0, 6));
        if (!list.length) setNotice("No match. Add your area or city, or drop the pin on the map.");
        else if (data.isFuzzy) setNotice("No exact match. Did you mean one of these?");
      } catch {
        setNotice("Address search is not available. Use GPS or the map.");
      } finally {
        setSearching(false);
      }
    }, 350);
  };

  const pick = (s: Suggestion) => {
    typed.current = false;
    setSuggestions([]);
    setNotice(null);
    setQuery(s.formattedAddress);
    onHome({ latitude: Number(s.latitude), longitude: Number(s.longitude), address: s.formattedAddress });
  };

  const reverse = async (lat: number, lng: number, fallback: string) => {
    let address = fallback;
    try {
      const res = await fetch(`/api/geo/reverse-geocode?lat=${lat}&lng=${lng}`);
      const data = await res.json();
      if (data.success && data.address) address = data.address;
    } catch {
      /* keep fallback */
    }
    typed.current = false;
    setQuery(address);
    onHome({ latitude: lat, longitude: lng, address });
  };

  const reverseRef = useRef(reverse);
  reverseRef.current = reverse;
  const homeRef = useRef(home);
  homeRef.current = home;

  const gps = () => {
    if (!navigator.geolocation) {
      setNotice("Location is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        void reverse(pos.coords.latitude, pos.coords.longitude, query);
      },
      (e) => {
        setLocating(false);
        setNotice(e.code === e.PERMISSION_DENIED ? "Location permission denied. Search your address instead." : "Could not get your location. Search your address instead.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const selected = options.find((o) => o.stopId === stopId) || null;
  // Stable object so the map does not redraw the stop on every render.
  const mapStop = useMemo(
    () => (selected ? ({ id: selected.stopId, name: selected.name, latitude: selected.latitude, longitude: selected.longitude } as unknown as Stop) : null),
    [selected?.stopId, selected?.latitude, selected?.longitude, selected?.name]
  );
  const onPinMove = useCallback((lat: number, lng: number) => void reverseRef.current(lat, lng, homeRef.current?.address || ""), []);

  return (
    <Card>
      <CardHeader icon={<MapPin className="w-5 h-5" />} title={title} subtitle="We suggest the nearest stop on a bus route" />

      <div className="space-y-3">
        <div className="relative">
          <Field label="Home address" error={showErrors && !home ? "Choose your home location" : null}>
            <div className="relative">
              <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
              <Input value={query} onChange={(e) => search(e.target.value)} placeholder="House, street, area, city" className="pl-9 pr-11" type="text" inputMode="search" enterKeyHint="search" autoComplete="street-address" aria-autocomplete="list" aria-expanded={suggestions.length > 0} />
              {query && (
                <button
                  type="button"
                  aria-label="Clear address"
                  onClick={() => { setQuery(""); setSuggestions([]); }}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 inline-flex items-center justify-center rounded-xl text-muted-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="w-4 h-4" />
                </button>
              )}
            </div>
          </Field>
          {suggestions.length > 0 && (
            <ul aria-label="Address suggestions" className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-border bg-card shadow-lg overflow-hidden">
              {suggestions.map((s, i) => (
                <li key={`${s.latitude},${s.longitude},${i}`}>
                  <button type="button" onClick={() => pick(s)} className="w-full text-left min-h-[44px] px-3 py-2.5 hover:bg-subtle focus-visible:outline-none focus-visible:bg-subtle min-w-0">
                    <span className="block text-sm font-semibold text-foreground truncate">{s.mainText || s.formattedAddress}</span>
                    {s.secondaryText && <span className="block text-xs text-muted-foreground truncate">{s.secondaryText}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {(notice || searching) && <p className="text-xs text-muted-foreground" role="status">{searching ? "Searching…" : notice}</p>}

        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={gps} loading={locating}>
            <Crosshair aria-hidden className="w-4 h-4" /> Use my location
          </Button>
          {!home && campus && (
            <Button variant="ghost" onClick={() => void reverse(campus.latitude, campus.longitude, "")}>
              <MapPin aria-hidden className="w-4 h-4" /> Pick on map
            </Button>
          )}
        </div>

        {home && (
          <>
            <MapBoundary where="onboarding">
            <OnboardingPinMap
                latitude={home.latitude}
                longitude={home.longitude}
                onLocationChange={onPinMove}
                assignedStop={mapStop}
                walkingDistanceMeters={selected ? Math.round(selected.distanceKm * 1000) : undefined}
                walkingTimeMins={selected?.walkMins}
                height="260px"
                zoom={15}
              />
            </MapBoundary>
            <p className="text-xs text-muted-foreground">Drag the pin to your exact gate if it is off, or search the address again.</p>
          </>
        )}

        {home && outOfServiceArea && !loadingOptions && (
          <Alert tone="warning">Your home is far from every bus stop. Pick the stop you can reach each day.</Alert>
        )}

        {home && (
          <div className="space-y-2" role="radiogroup" aria-labelledby="pickup-stop-label" aria-busy={loadingOptions || undefined}>
            <p id="pickup-stop-label" className="text-xs font-medium text-foreground">Pickup stop</p>
            {loadingOptions && options.length === 0 && (
              <>
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </>
            )}
            {!loadingOptions && options.length === 0 && <p className="text-sm text-muted-foreground">No bus stops found for this campus. Move the pin closer to a bus route or contact the transport office.</p>}
            {options.map((o) => {
              const usable = Boolean(o.routeId);
              const active = o.stopId === stopId;
              return (
                <button
                  key={o.stopId}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={!usable}
                  onClick={() => onStop(o.stopId)}
                  className={cn(
                    "w-full text-left min-h-[56px] p-3 rounded-xl border flex items-start gap-3 min-w-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle",
                    !usable && "opacity-60"
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("mt-0.5 w-5 h-5 rounded-full border-2 shrink-0 flex items-center justify-center", active ? "border-primary bg-primary text-primary-foreground" : "border-input")}
                  >
                    {active && <Check className="w-3 h-3" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-foreground truncate">{o.name}</span>
                    <span className="block text-xs text-muted-foreground truncate">
                      {o.distanceKm < 1 ? `${Math.round(o.distanceKm * 1000)} m` : `${o.distanceKm.toFixed(1)} km`} away · about {o.walkMins} min walk
                      {o.routeName ? ` · ${o.routeName}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    {!usable ? (
                      <Badge>No bus route</Badge>
                    ) : o.semesterFee != null ? (
                      <span className="block text-sm font-bold tabular-nums text-foreground">₹{o.semesterFee.toLocaleString("en-IN")}</span>
                    ) : (
                      <Badge tone="amber">Fee not set</Badge>
                    )}
                    {o.zoneName && <span className="block text-xs text-muted-foreground max-w-[7rem] truncate">{o.zoneName}</span>}
                  </span>
                </button>
              );
            })}
            {showErrors && !stopId && <p className="text-xs font-medium text-danger" role="alert">Choose a pickup stop</p>}
          </div>
        )}
      </div>
    </Card>
  );
}
