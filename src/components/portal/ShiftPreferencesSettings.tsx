"use client";

import React, { useEffect, useState } from "react";
import { Clock, ArrowDown, ArrowUp, Info } from "lucide-react";
import { Button, Card, CardHeader, Select } from "@/components/ui";

/**
 * Settings → Shift Preferences. Below Seat Preferences.
 *
 * Students can pick an earlier incoming shift (arrive to campus sooner) or a later
 * outgoing shift (leave campus later) than the teacher-assigned default.
 * The boarding chart creates a reservation on the preferred shift if a trip exists for it.
 */

interface ShiftOption {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
}

function formatTime(t: string | null | undefined): string {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  if (!Number.isFinite(h)) return t;
  const suffix = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function ShiftPreferencesSettings() {
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [preferredIn, setPreferredIn] = useState<string>("");
  const [preferredOut, setPreferredOut] = useState<string>("");

  const [teacherIn, setTeacherIn] = useState<{ name: string; startTime: string } | null>(null);
  const [teacherOut, setTeacherOut] = useState<{ name: string; startTime: string } | null>(null);

  const [eligibleIn, setEligibleIn] = useState<ShiftOption[]>([]);
  const [eligibleOut, setEligibleOut] = useState<ShiftOption[]>([]);
  const [isTodayOff, setIsTodayOff] = useState(false);

  useEffect(() => {
    fetch("/api/students/shift-preferences", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!d.success) return;
        setPreferredIn(d.preferences.preferredIncomingShiftId || "");
        setPreferredOut(d.preferences.preferredOutgoingShiftId || "");
        if (d.teacherDefaults.incomingShiftId) {
          setTeacherIn({ name: d.teacherDefaults.incomingShiftName, startTime: d.teacherDefaults.incomingStartTime });
        }
        if (d.teacherDefaults.outgoingShiftId) {
          setTeacherOut({ name: d.teacherDefaults.outgoingShiftName, startTime: d.teacherDefaults.outgoingStartTime });
        }
        setEligibleIn(d.eligibleIncoming || []);
        setEligibleOut(d.eligibleOutgoing || []);
        setIsTodayOff(d.isTodayOff);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/students/shift-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferredIncomingShiftId: preferredIn || null,
          preferredOutgoingShiftId: preferredOut || null,
        }),
      });
      const d = await r.json().catch(() => ({}));
      setMsg({ ok: Boolean(d.success), text: d.message || (d.success ? "Saved." : "Could not save.") });
    } finally {
      setSaving(false);
    }
  };

  const hasPrefs = preferredIn || preferredOut;
  const clear = () => {
    setPreferredIn("");
    setPreferredOut("");
  };

  return (
    <Card>
      <CardHeader
        icon={<Clock className="w-5 h-5" />}
        title="Shift preferences"
        subtitle="Pick a different bus shift than your class default. The boarding chart uses these when a trip exists."
      />
      {!loaded ? (
        <div className="h-24 rounded-xl bg-gray-100 dark:bg-zinc-900 animate-pulse" />
      ) : isTodayOff ? (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
          <p className="text-sm text-amber-800 dark:text-amber-300">Your class is off today. Shift preferences apply on working days.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Teacher default info */}
          {(teacherIn || teacherOut) && (
            <div className="p-3 rounded-xl bg-brand-50 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-800 space-y-1">
              <p className="text-xs font-bold text-brand-800 dark:text-brand-300 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" /> Your class&apos;s default shifts (today)
              </p>
              {teacherIn && (
                <p className="text-xs text-brand-700 dark:text-brand-400">
                  Pick-up: <strong>{teacherIn.name}</strong> at {formatTime(teacherIn.startTime)}
                </p>
              )}
              {teacherOut && (
                <p className="text-xs text-brand-700 dark:text-brand-400">
                  Drop-off: <strong>{teacherOut.name}</strong> at {formatTime(teacherOut.startTime)}
                </p>
              )}
            </div>
          )}

          {/* Incoming (earlier) preference */}
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
              <ArrowDown className="w-3.5 h-3.5 text-green-600" /> Preferred pick-up (earlier)
            </p>
            {eligibleIn.length === 0 ? (
              <p className="text-xs text-gray-500">No earlier incoming shift is available.</p>
            ) : (
              <Select value={preferredIn} onChange={(e) => setPreferredIn(e.target.value)}>
                <option value="">Use class default</option>
                {eligibleIn.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {formatTime(s.startTime)}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {/* Outgoing (later) preference */}
          <div className="space-y-1.5">
            <p className="text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center gap-1.5">
              <ArrowUp className="w-3.5 h-3.5 text-orange-600" /> Preferred drop-off (later)
            </p>
            {eligibleOut.length === 0 ? (
              <p className="text-xs text-gray-500">No later outgoing shift is available.</p>
            ) : (
              <Select value={preferredOut} onChange={(e) => setPreferredOut(e.target.value)}>
                <option value="">Use class default</option>
                {eligibleOut.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {formatTime(s.startTime)}
                  </option>
                ))}
              </Select>
            )}
          </div>

          {msg && (
            <p className={`text-xs font-semibold ${msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-rose-600"}`}>
              {msg.text}
            </p>
          )}

          <div className="flex items-center gap-2">
            <Button size="sm" onClick={save} loading={saving}>
              Save preferences
            </Button>
            {hasPrefs && (
              <Button size="sm" variant="ghost" onClick={clear}>
                Reset to default
              </Button>
            )}
          </div>

          <p className="text-xs text-gray-500">
            Your preference only works if a trip runs on your route for that shift. Otherwise you ride your class&apos;s default.
            Incoming preference must be earlier than your class shift; outgoing must be later.
          </p>
        </div>
      )}
    </Card>
  );
}
