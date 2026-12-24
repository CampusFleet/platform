"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Armchair, Users } from "lucide-react";
import { Alert, Button, Card, CardHeader, Field, Segmented, Select, Skeleton } from "@/components/ui";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * Settings → seat preferences. The boarding chart assigns every seat; these preferences (row,
 * window/aisle, seat partner) are what it uses. A seat partner is chosen from students on the same
 * bus route (server-checked) and needs both students to agree: one invites, the other accepts here.
 */

type Row = "FRONT" | "MIDDLE" | "BACK" | "NO_PREFERENCE";
type Pos = "WINDOW" | "AISLE" | "NO_PREFERENCE";
interface PartnerReq {
  id: string;
  sender_id: string;
  sender_name: string | null;
  receiver_id: string;
  receiver_name: string | null;
}

export function SeatPreferencesSettings() {
  const [row, setRow] = useState<Row>("NO_PREFERENCE");
  const [pos, setPos] = useState<Pos>("NO_PREFERENCE");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [active, setActive] = useState<PartnerReq | null>(null);
  const [incoming, setIncoming] = useState<PartnerReq[]>([]);
  const [outgoing, setOutgoing] = useState<PartnerReq[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [partnerId, setPartnerId] = useState("");
  const [classmates, setClassmates] = useState<{ id: string; name: string; className: string | null }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [partnerMsg, setPartnerMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadPartners = useCallback(async () => {
    const r = await fetch("/api/students/seat-partner-requests", { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!d.success) return;
    setActive(d.activePartnership || null);
    setIncoming(d.incomingRequests || []);
    setOutgoing(d.outgoingRequests || []);
    setClassmates(d.classmates || []);
  }, []);

  useEffect(() => {
    Promise.all([
      fetch("/api/students/seat-preferences", { cache: "no-store" }).then((r) => r.json()),
      fetch("/api/students/me", { cache: "no-store" }).then((r) => r.json()),
    ])
      .then(([p, m]) => {
        if (p.success) {
          setRow(p.preferences.rowPreference || "NO_PREFERENCE");
          setPos(p.preferences.positionPreference || "NO_PREFERENCE");
        }
        setMe(m.student?.id ?? null);
      })
      .finally(() => setLoaded(true));
    loadPartners();
  }, [loadPartners]);

  const save = async () => {
    setSaving(true);
    setMsg(null);
    try {
      const r = await fetch("/api/students/seat-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowPreference: row, positionPreference: pos }),
      });
      const d = await r.json().catch(() => ({}));
      setMsg({ ok: r.ok && Boolean(d.success), text: d.message || d.error || (r.ok && d.success ? "Saved." : "Could not save.") });
    } catch {
      setMsg({ ok: false, text: "No connection. Nothing was saved; try again." });
    } finally {
      setSaving(false);
    }
  };

  const partnerAction = async (action: string, extra: Record<string, unknown>) => {
    setBusy(action);
    setPartnerMsg(null);
    try {
      const r = await fetch("/api/students/seat-partner-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const d = await r.json().catch(() => ({}));
      setPartnerMsg({ ok: Boolean(d.success), text: d.message || (d.success ? "Done." : "Something went wrong.") });
      if (d.success) {
        setPartnerId("");
        await loadPartners();
      }
    } catch {
      setPartnerMsg({ ok: false, text: "No connection. Try again." });
    } finally {
      setBusy(null);
    }
  };

  const otherName = (r: PartnerReq) => (r.sender_id === me ? r.receiver_name : r.sender_name) || "your partner";

  return (
    <Card data-tour="student-settings-seat">
      <CardHeader
        icon={<Armchair className="w-5 h-5" />}
        title="Seat preferences"
        info={{ text: "Your seat is given to you when the bus is planned. We follow these choices when we can.", href: guideHref("student") }}
      />
      {!loaded ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-11 w-40" />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">Row</p>
            <Segmented
              label="Row"
              value={row}
              onChange={(v) => setRow(v as Row)}
              options={[
                { value: "NO_PREFERENCE", label: "Any" },
                { value: "FRONT", label: "Front" },
                { value: "MIDDLE", label: "Middle" },
                { value: "BACK", label: "Back" },
              ]}
            />
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">Seat</p>
            <Segmented
              label="Seat"
              value={pos}
              onChange={(v) => setPos(v as Pos)}
              options={[
                { value: "NO_PREFERENCE", label: "Any" },
                { value: "WINDOW", label: "Window" },
                { value: "AISLE", label: "Aisle" },
              ]}
            />
          </div>
          {msg && <Alert tone={msg.ok ? "success" : "danger"}>{msg.text}</Alert>}
          <Button onClick={save} loading={saving}>
            Save preferences
          </Button>

          <section className="pt-4 border-t border-border space-y-3" aria-labelledby="seat-partner">
            <h3 id="seat-partner" className="text-base font-semibold text-foreground flex items-center gap-2">
              <Users aria-hidden className="w-4 h-4" /> Seat partner
            </h3>
            {active ? (
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <p className="text-sm text-foreground min-w-0 truncate">
                  You sit with <strong className="font-semibold">{otherName(active)}</strong>.
                </p>
                <Button variant="secondary" loading={busy === "UNLINK_PARTNER"} onClick={() => partnerAction("UNLINK_PARTNER", { requestId: active.id })}>
                  Remove
                </Button>
              </div>
            ) : (
              <>
                {incoming.map((r) => (
                  <div key={r.id} className="space-y-2 p-3 rounded-xl bg-brand-50 dark:bg-brand-950/40 border border-border min-w-0">
                    <p className="text-sm text-foreground min-w-0">
                      <strong className="font-semibold">{r.sender_name || "A classmate"}</strong> wants to sit with you.
                    </p>
                    <div className="flex gap-2">
                      <Button loading={busy === "ACCEPT_REQUEST"} onClick={() => partnerAction("ACCEPT_REQUEST", { requestId: r.id })}>
                        Accept
                      </Button>
                      <Button variant="ghost" loading={busy === "DECLINE_REQUEST"} onClick={() => partnerAction("DECLINE_REQUEST", { requestId: r.id })}>
                        Decline
                      </Button>
                    </div>
                  </div>
                ))}
                {outgoing.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <p className="text-sm text-foreground min-w-0 truncate">
                      Waiting for <strong className="font-semibold">{r.receiver_name || "your classmate"}</strong> to accept.
                    </p>
                    <Button variant="ghost" loading={busy === "CANCEL_REQUEST"} onClick={() => partnerAction("CANCEL_REQUEST", { requestId: r.id })}>
                      Cancel
                    </Button>
                  </div>
                ))}
                {outgoing.length === 0 &&
                  (classmates.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No other students ride your bus yet.</p>
                  ) : (
                    <div className="flex items-end gap-2 min-w-0">
                      <Field label="Choose someone on your bus" className="flex-1 min-w-0">
                        <Select value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                          <option value="">Select a classmate</option>
                          {classmates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.className ? `${c.name} · ${c.className}` : c.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Button disabled={!partnerId} loading={busy === "SEND_REQUEST"} onClick={() => partnerAction("SEND_REQUEST", { receiverId: partnerId })}>
                        Invite
                      </Button>
                    </div>
                  ))}
              </>
            )}
            {partnerMsg && <Alert tone={partnerMsg.ok ? "success" : "danger"}>{partnerMsg.text}</Alert>}
            <p className="text-xs text-muted-foreground">
              Only students on your bus are listed. You are seated together from the next boarding chart, if two seats side by side are free.
            </p>
          </section>
        </div>
      )}
    </Card>
  );
}
