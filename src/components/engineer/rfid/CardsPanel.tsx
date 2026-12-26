"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CreditCard, Search, Trash2, Usb, UserRound, X } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Field, IconButton, Input, Sheet, Skeleton, cn, useConfirm, useToast } from "@/components/ui";
import { SERIAL_HELP } from "@/lib/device-setup/web-serial";
import { CARD_UID_RE, normalizeCardUid } from "@/lib/rfid-reader/shared/protocol";
import type { UnknownCard } from "@/lib/rfid-reader/shared/api-types";
import { dismissCard, mapCard, searchStudents, studentsWithCards, type CardStudent } from "./api";
import { useReaderPort } from "@/components/devices/useReaderPort";

const timeOf = (iso: string) => new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Cards tab: give a student a card (tap it on a reader connected by USB, pick a card a bus reader did not know, or
 * type the number), see who holds which card, take a card back. A reader on USB only reports to this screen, so
 * testing cards here never marks anyone on board.
 */
export function CardsPanel({ unknownCards, onChanged }: { unknownCards: UnknownCard[]; onChanged: () => void }) {
  const port = useReaderPort();
  const toast = useToast();
  const confirm = useConfirm();
  const [holders, setHolders] = useState<CardStudent[] | null>(null);
  const [filter, setFilter] = useState("");
  const [assignUid, setAssignUid] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [connectError, setConnectError] = useState<string | null>(null);

  const loadHolders = useCallback(async () => {
    try {
      setHolders((await studentsWithCards()).students);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setHolders([]);
    }
  }, [toast]);

  useEffect(() => {
    void loadHolders();
  }, [loadHolders]);

  const holderOf = useMemo(() => new Map((holders || []).map((s) => [s.rfidCardId?.toUpperCase(), s])), [holders]);

  useEffect(() => {
    if (port.lastCard) setAssignUid(port.lastCard.uid);
  }, [port.lastCard]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = holders || [];
    if (!q) return list;
    return list.filter((s) => [s.fullName, s.studentIdCode, s.rfidCardId, s.className, s.email].some((v) => (v || "").toLowerCase().includes(q)));
  }, [holders, filter]);

  const connect = async () => {
    setConnectError(null);
    try {
      const r = await port.connect();
      if (r && !r.info) setConnectError("This board does not run the reader firmware yet. Ask the developer to set it up.");
    } catch (e) {
      setConnectError((e as Error).message || "Could not open the USB port.");
    }
  };

  const takeBack = async (s: CardStudent) => {
    const ok = await confirm({ title: `Take back card ${s.rfidCardId}?`, message: `${s.fullName} can no longer board with this card.`, confirmLabel: "Take back card", destructive: true });
    if (!ok) return;
    try {
      const r = await mapCard({ studentId: s.id, rfidCardId: null });
      if (r.success) toast(r.message, { tone: "success" });
      await loadHolders();
      onChanged();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  const typedUid = normalizeCardUid(typed);
  const typedOk = CARD_UID_RE.test(typedUid);

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <CardHeader icon={<CreditCard className="w-5 h-5" />} title="Give a card" subtitle="Tap the card on a reader connected to this device, or type its number." />
        {port.support && port.support !== "ok" ? (
          <Alert tone="info">{SERIAL_HELP[port.support]}</Alert>
        ) : port.link ? (
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-primary/40 bg-brand-50/60 dark:bg-brand-950/30 p-3">
            <span className="relative flex h-3 w-3 shrink-0" aria-hidden>
              <span className="absolute inline-flex h-full w-full rounded-full bg-primary opacity-60 animate-ping motion-reduce:animate-none" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-primary" />
            </span>
            <p className="text-sm text-foreground flex-1 min-w-0">
              <span className="font-semibold">Reader connected.</span> Tap a card on it. Taps here only reach this screen.
            </p>
            <Button variant="secondary" size="sm" onClick={() => void port.disconnect()}>
              Disconnect
            </Button>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row gap-2">
            <Button onClick={connect} loading={port.connecting}>
              {!port.connecting && <Usb aria-hidden className="w-4 h-4" />}
              Connect a reader by USB
            </Button>
          </div>
        )}
        {connectError && <Alert tone="warning">{connectError}</Alert>}
        <form
          className="flex flex-col sm:flex-row gap-2 sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (typedOk) setAssignUid(typedUid);
          }}
        >
          <Field label="Or type the card number" hint="8, 14 or 20 hex characters, for example 2184F51D." error={typed && !typedOk ? "That is not a card number." : null} className="flex-1">
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono" placeholder="2184F51D" />
          </Field>
          <Button type="submit" variant="secondary" disabled={!typedOk}>
            Find the student
          </Button>
        </form>
      </Card>

      <Card className="space-y-3">
        <CardHeader title="Cards a bus reader did not know" subtitle="Tapped on your buses in the last 7 days. Give each to its student." />
        {unknownCards.length === 0 ? (
          <p className="text-sm text-muted-foreground">No unknown cards. When a student taps a card nobody holds, it shows here.</p>
        ) : (
          <ul className="divide-y divide-border">
            {unknownCards.map((c) => (
              <li key={c.rfidCardId} className="flex items-center gap-3 py-2 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-sm font-semibold text-foreground">{c.rfidCardId}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {c.busNumber ? `Bus ${c.busNumber}` : "A bus reader"} · {timeOf(c.scannedAt)}
                  </p>
                </div>
                <Button size="sm" onClick={() => setAssignUid(c.rfidCardId)}>
                  Give to a student
                </Button>
                <IconButton
                  label={`Remove card ${c.rfidCardId} from the list`}
                  icon={<X className="w-4 h-4" />}
                  size="sm"
                  onClick={async () => {
                    await dismissCard(c.rfidCardId).catch(() => {});
                    onChanged();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <CardHeader title="Students with a card" subtitle={holders ? `${holders.length} ${holders.length === 1 ? "student" : "students"}` : undefined} />
        <Field label="Search">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Name, student ID or card number" className="pl-9" autoComplete="off" />
          </div>
        </Field>
        {holders === null ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : shown.length === 0 ? (
          <EmptyState icon={<UserRound className="w-6 h-6" />} title={holders.length ? "No match" : "No cards given yet"}>
            {holders.length ? "Try another name or number." : "Give the first card above."}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {shown.slice(0, 200).map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2 min-w-0">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-foreground truncate">{s.fullName}</p>
                  <p className="text-xs text-muted-foreground truncate">{[s.studentIdCode || "Student ID not set", s.className].filter(Boolean).join(" · ")}</p>
                  {s.selfLinkedAt && (
                    <Badge tone="brand" className="mt-1">
                      Linked by student · {timeOf(s.selfLinkedAt)}
                    </Badge>
                  )}
                </div>
                <span className="font-mono text-xs text-foreground">{s.rfidCardId}</span>
                {s.transportAccessSuspended && <Badge tone="amber">Suspended</Badge>}
                <IconButton label={`Take back the card of ${s.fullName}`} icon={<Trash2 className="w-4 h-4" />} size="sm" className="text-danger hover:bg-danger-soft" onClick={() => void takeBack(s)} />
              </li>
            ))}
          </ul>
        )}
        {shown.length > 200 && <p className="text-xs text-muted-foreground">Showing the first 200. Search to find others.</p>}
      </Card>

      <AssignSheet
        uid={assignUid}
        currentHolder={assignUid ? holderOf.get(assignUid) ?? null : null}
        onClose={() => {
          setAssignUid(null);
          port.clearCard();
        }}
        onSaved={async () => {
          setAssignUid(null);
          setTyped("");
          port.clearCard();
          await loadHolders();
          onChanged();
        }}
      />
    </div>
  );
}

function AssignSheet({ uid, currentHolder, onClose, onSaved }: { uid: string | null; currentHolder: CardStudent | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CardStudent[]>([]);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<CardStudent | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setQ("");
    setResults([]);
    setPicked(null);
  }, [uid]);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await searchStudents(text);
        if (alive) setResults(r.students);
      } catch {
        if (alive) setResults([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);

  const save = async () => {
    if (!uid || !picked) return;
    setSaving(true);
    try {
      let r = await mapCard({ studentId: picked.id, rfidCardId: uid });
      if (!r.success && r.conflict) {
        if (!r.existingHolder) {
          toast(r.message, { tone: "error" });
          return;
        }
        const ok = await confirm({ title: "Move this card?", message: r.message, confirmLabel: "Move card" });
        if (!ok) return;
        r = await mapCard({ studentId: picked.id, rfidCardId: uid, forceReassign: true });
      }
      if (r.success) {
        toast(r.message, { tone: "success" });
        onSaved();
      } else {
        toast(r.message, { tone: "error" });
      }
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={Boolean(uid)}
      onClose={onClose}
      title={uid ? `Give card ${uid}` : "Give card"}
      footer={
        <div className="flex gap-2 justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} loading={saving} disabled={!picked}>
            {picked ? `Give to ${picked.fullName.split(" ")[0]}` : "Pick a student"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {currentHolder && (
          <Alert tone="warning" title="This card already has a holder">
            {currentHolder.fullName}
            {currentHolder.studentIdCode ? ` (${currentHolder.studentIdCode})` : ""} holds it now. Giving it to someone else takes it from them.
          </Alert>
        )}
        <Field label="Find the student" hint="Name, student ID or college email. Students of your campus only.">
          <Input value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off" placeholder="Type at least 2 letters" />
        </Field>
        {searching && <Skeleton className="h-16 rounded-xl" />}
        {!searching && q.trim().length >= 2 && results.length === 0 && <p className="text-sm text-muted-foreground">No student found.</p>}
        <ul className="space-y-2" role="listbox" aria-label="Students">
          {results.map((s) => {
            const on = picked?.id === s.id;
            return (
              <li key={s.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => setPicked(s)}
                  className={cn(
                    "w-full text-left rounded-xl border p-3 min-h-11 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary bg-brand-50/60 dark:bg-brand-950/30" : "border-border bg-card hover:bg-subtle"
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-foreground truncate">{s.fullName}</span>
                      <span className="block text-xs text-muted-foreground truncate">{[s.studentIdCode || "Student ID not set", s.className || s.department].filter(Boolean).join(" · ")}</span>
                    </span>
                    {s.rfidCardId ? <Badge tone="neutral">Has card {s.rfidCardId}</Badge> : <Badge tone="green">No card</Badge>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
