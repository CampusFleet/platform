"use client";

import React, { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Select, Skeleton } from "@/components/ui";
import { guideHref } from "@/lib/guides/guide-href";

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
  if (!t) return "Not set";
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
      setMsg({ ok: r.ok && Boolean(d.success), text: d.message || d.error || (r.ok && d.success ? "Saved." : "Could not save.") });
    } catch {
      setMsg({ ok: false, text: "No connection. Nothing was saved; try again." });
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
    <Card data-tour="student-settings-shift">
      <CardHeader
        icon={<Clock className="w-5 h-5" />}
        title="Shift preferences"
        info={{
          text: "Choose an earlier or later bus than your class's usual one. We use your choice when we plan the buses for the day.",
          href: guideHref("student"),
        }}
      />
      {!loaded ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-16" />
          <Skeleton className="h-11" />
          <Skeleton className="h-11" />
        </div>
      ) : isTodayOff ? (
        <Alert tone="warning">Your class is off today. Shift preferences apply on working days.</Alert>
      ) : (
        <div className="space-y-4">
          {(teacherIn || teacherOut) && (
            <Alert tone="info" title="Your class's default shifts (today)">
              {teacherIn && (
                <p>
                  Pick-up: <strong className="font-semibold text-foreground">{teacherIn.name}</strong> at {formatTime(teacherIn.startTime)}
                </p>
              )}
              {teacherOut && (
                <p>
                  Drop-off: <strong className="font-semibold text-foreground">{teacherOut.name}</strong> at {formatTime(teacherOut.startTime)}
                </p>
              )}
            </Alert>
          )}

          {eligibleIn.length === 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">Preferred pick-up (earlier)</p>
              <p className="text-sm text-muted-foreground">No earlier incoming shift is available.</p>
            </div>
          ) : (
            <Field label="Preferred pick-up (earlier)">
              <Select value={preferredIn} onChange={(e) => setPreferredIn(e.target.value)}>
                <option value="">Use class default</option>
                {eligibleIn.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatTime(s.startTime)}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {eligibleOut.length === 0 ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-foreground">Preferred drop-off (later)</p>
              <p className="text-sm text-muted-foreground">No later outgoing shift is available.</p>
            </div>
          ) : (
            <Field label="Preferred drop-off (later)">
              <Select value={preferredOut} onChange={(e) => setPreferredOut(e.target.value)}>
                <option value="">Use class default</option>
                {eligibleOut.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatTime(s.startTime)}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} loading={saving}>
              Save preferences
            </Button>
            {hasPrefs && (
              <Button variant="ghost" onClick={clear}>
                Reset to default
              </Button>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            Your preference only works if a bus runs on your route for that shift. Otherwise you ride your class&apos;s default. Pick-up must be earlier than your
            class shift; drop-off must be later.
          </p>
        </div>
      )}
    </Card>
  );
}
