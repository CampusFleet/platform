"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { ShieldAlert, Volume2, VolumeX, X, CheckCircle, Eye, MapPin } from "lucide-react";
import { Badge, Button, IconButton } from "@/components/ui";
import type { BusSecurityIncident } from "@/lib/types";

export function SecurityThreatAlertBanner() {
  const [activeIncidents, setActiveIncidents] = useState<BusSecurityIncident[]>([]);
  // Mute is remembered on this device.
  const [isMuted, setIsMuted] = useState(() => typeof window !== "undefined" && localStorage.getItem("campusfleet_alarm_muted") === "1");
  const [isDismissed, setIsDismissed] = useState(false);
  // Critical incidents already sounded (the siren plays once per new incident, not on a loop).
  const soundedRef = useRef<Set<string>>(new Set());

  // Web Audio emergency pulse
  const playAlarmSiren = useCallback(() => {
    if (isMuted) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();

      // High-low emergency two-tone alert
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(440, ctx.currentTime + 0.15);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.3);

      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.45);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.45);
    } catch (e) {
      // Audio context restricted until user interacts
    }
  }, [isMuted]);

  // Fetch active incidents
  const fetchActiveIncidents = useCallback(async () => {
    try {
      const res = await fetch("/api/transport-manager/incidents?status=ACTIVE&limit=5");
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && Array.isArray(data.incidents)) {
        setActiveIncidents(data.incidents);
      }
    } catch (e) {
      // Polling error non-fatal
    }
  }, []);

  useEffect(() => {
    fetchActiveIncidents();

    // 1. Cross-tab BroadcastChannel listener
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        channel = new BroadcastChannel("campusfleet_security_incidents");
        channel.onmessage = (event) => {
          if (event?.data?.type === "NEW_INCIDENT") {
            fetchActiveIncidents();
            setIsDismissed(false);
            playAlarmSiren();
          }
        };
      }
    } catch (e) {
      // fallback to polling
    }

    // 2. Poll active threats every 6 seconds
    const interval = setInterval(fetchActiveIncidents, 6000);

    return () => {
      clearInterval(interval);
      if (channel) channel.close();
    };
  }, [fetchActiveIncidents, playAlarmSiren]);

  // Sound once for each critical incident that was not sounded before.
  useEffect(() => {
    const fresh = activeIncidents.filter((i) => i.severity === "CRITICAL" && !soundedRef.current.has(String(i.id)));
    if (fresh.length === 0) return;
    fresh.forEach((i) => soundedRef.current.add(String(i.id)));
    if (!isDismissed && !isMuted) playAlarmSiren();
  }, [activeIncidents, isDismissed, isMuted, playAlarmSiren]);

  if (activeIncidents.length === 0 || isDismissed) {
    return null;
  }

  const latestIncident = activeIncidents[0];

  const handleAcknowledgeQuick = async (id: string) => {
    try {
      await fetch(`/api/transport-manager/incidents/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "ACKNOWLEDGED",
          resolutionNotes: "Quick acknowledged from global threat alert banner",
        }),
      });
      fetchActiveIncidents();
    } catch (e) {
      console.warn("Failed to acknowledge quick incident:", e);
    }
  };

  const typeLabel = (() => {
    const t = latestIncident.incidentType.replace(/_/g, " ").toLowerCase();
    return t.charAt(0).toUpperCase() + t.slice(1);
  })();
  const severityLabel = latestIncident.severity.charAt(0) + latestIncident.severity.slice(1).toLowerCase();

  return (
    <aside
      aria-label="Security alert"
      role="alert"
      className="sticky top-0 z-50 bg-danger-soft text-foreground px-4 py-2.5 shadow-sm border-b border-danger/40"
    >
      <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative shrink-0" aria-hidden>
            <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-danger animate-pulse" />
            <div className="w-10 h-10 rounded-xl bg-card border border-danger/30 text-danger flex items-center justify-center">
              <ShieldAlert className="w-5 h-5" />
            </div>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge tone="red">{severityLabel} alert</Badge>
              <span className="text-sm font-semibold text-foreground">{typeLabel}</span>
              <span className="text-sm text-muted-foreground">· Bus {latestIncident.busNumber || latestIncident.busId}</span>
            </div>
            <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5 mt-0.5">
              <MapPin aria-hidden className="w-3.5 h-3.5 text-danger shrink-0" />
              <span className="min-w-0">
                Seen at <strong className="font-semibold text-foreground">{latestIncident.stopName || "a stop not on record"}</strong> (
                {latestIncident.latitude.toFixed(4)}, {latestIncident.longitude.toFixed(4)})
              </span>
              {activeIncidents.length > 1 && (
                <span className="font-semibold text-foreground">+{activeIncidents.length - 1} more open</span>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full md:w-auto justify-end">
          <IconButton
            variant="secondary"
            onClick={() => {
              const next = !isMuted;
              setIsMuted(next);
              try {
                localStorage.setItem("campusfleet_alarm_muted", next ? "1" : "0");
              } catch {}
            }}
            aria-pressed={isMuted}
            label={isMuted ? "Unmute alarm sound" : "Mute alarm sound"}
            icon={isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          />
          <Button variant="secondary" onClick={() => handleAcknowledgeQuick(latestIncident.id)}>
            <CheckCircle aria-hidden className="w-4 h-4 text-success" /> Acknowledge
          </Button>
          <Link
            href="/transport-manager/security"
            className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-danger text-white dark:text-black hover:bg-danger/90 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Eye aria-hidden className="w-4 h-4" /> Open security
          </Link>
          <IconButton onClick={() => setIsDismissed(true)} label="Hide alert banner" icon={<X className="w-4 h-4" />} />
        </div>
      </div>
    </aside>
  );
}
