"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { BellRing, BusFront, CheckCircle2, Footprints, MapPinOff, Volume2, VolumeX, XCircle } from "lucide-react";
import { Alert, Badge, Button, Sheet, cn, useConfirm, useToast } from "@/components/ui";
import { playBoardingConfirmedChime, playBusFullAlarm, primeAudioContext, stopAlarm } from "@/lib/transit-sound";
import { useAutoTour } from "@/components/tour/TourProvider";
import { STUDENT_ROLL_CALL_TOUR_ID, studentRollCallTourSteps } from "@/lib/tours/student";

/**
 * Pre-departure roll call for students (mounted once in ClientPortalLayout).
 * Push-first + adaptive jittered polling of GET /api/students/roll-call/active:
 *   - wakes immediately on Service Worker `cf-ring` (`rollcall-*`) push messages (without doubling RingingScreen's audio);
 *   - polls 15–18 s while a roll call is open, 60–75 s when idle with Web Push subscribed, 30–36 s without push;
 *   - pauses when the tab is hidden or offline, and deduplicates visibilitychange/focus resumes with a 5 s cooldown.
 * Opens by itself for a new roll call or a reminder (alarm via `playBusFullAlarm`, "Silence"), and when the URL has
 * ?rollcall=<id> (notification tap) or ?pushAction=in_bus|coming|not_coming (notification button: submitted at once,
 * "not coming" after a confirm). The answer can be changed until the roll call closes.
 * Shows bus number, shift, route and departure time only (never trip ids).
 */

type Answer = "IN_BUS" | "COMING" | "NOT_COMING" | "NO_REPLY";
type StudentAnswer = Exclude<Answer, "NO_REPLY">;
export interface ActiveRollCall {
  rollCall: {
    id: string;
    busNumber: number | string | null;
    shiftName: string | null;
    routeName: string | null;
    departureTime: string | null;
    round: number;
    closesAt: string | null;
  };
  myAnswer: { answer: Answer; answeredAt: string | null; etaAt: string | null; locationOk: boolean | null };
}

const ACTIVE_POLL_MS = 15_000;
const ACTIVE_JITTER_MS = 3_000;
const IDLE_PUSH_POLL_MS = 60_000;
const IDLE_PUSH_JITTER_MS = 15_000;
const IDLE_NO_PUSH_POLL_MS = 30_000;
const IDLE_NO_PUSH_JITTER_MS = 6_000;
const RESUME_COOLDOWN_MS = 5_000;

async function isPushSubscribed(): Promise<boolean> {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return false;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager?.getSubscription();
    return Boolean(sub);
  } catch {
    return false;
  }
}
const PUSH_ACTIONS: Record<string, StudentAnswer> = { in_bus: "IN_BUS", coming: "COMING", not_coming: "NOT_COMING" };

function getPosition(): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30_000 }
    );
  });
}

/** Reads and removes ?rollcall= / ?pushAction= so a reload does not answer again. */
function takeQuery(): { rollCallId: string | null; pushAction: StudentAnswer | null } {
  if (typeof window === "undefined") return { rollCallId: null, pushAction: null };
  const url = new URL(window.location.href);
  const rollCallId = url.searchParams.get("rollcall");
  const action = url.searchParams.get("pushAction");
  if (!rollCallId && !action) return { rollCallId: null, pushAction: null };
  url.searchParams.delete("rollcall");
  url.searchParams.delete("pushAction");
  window.history.replaceState(window.history.state, "", url.pathname + (url.search ? url.search : "") + url.hash);
  return { rollCallId: rollCallId && /^[A-Za-z0-9_-]{1,128}$/.test(rollCallId) ? rollCallId : null, pushAction: action ? PUSH_ACTIONS[action] ?? null : null };
}

function useSecondsLeft(iso: string | null) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!iso) return setLeft(null);
    const tick = () => setLeft(Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [iso]);
  return left;
}

export default function RollCallSheet({ enabled, onActiveChange }: { enabled: boolean; onActiveChange?: (active: boolean) => void }) {
  const pathname = usePathname();
  const toast = useToast();
  const confirm = useConfirm();
  const [active, setActive] = useState<ActiveRollCall | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<StudentAnswer | null>(null);
  const [ringing, setRinging] = useState(false);
  const seen = useRef<{ id: string; round: number } | null>(null);
  const pending = useRef<{ rollCallId: string | null; pushAction: StudentAnswer | null }>({ rollCallId: null, pushAction: null });
  const busy = useRef(false);
  const lastFetchRef = useRef(0);
  const pushReadyRef = useRef(false);
  const hasActiveRef = useRef(false);

  const ring = useCallback((on: boolean) => {
    if (on) playBusFullAlarm();
    else stopAlarm();
    setRinging(on);
  }, []);

  const load = useCallback(async (opts: { fromPush?: boolean } = {}): Promise<ActiveRollCall | null> => {
    lastFetchRef.current = Date.now();
    try {
      const r = await fetch("/api/students/roll-call/active", { cache: "no-store" });
      if (!r.ok) return null;
      const d = await r.json();
      const next: ActiveRollCall | null = d?.active ?? null;
      hasActiveRef.current = Boolean(next);
      setActive(next);
      if (!next) {
        seen.current = null;
        setOpen(false);
        ring(false);
        return null;
      }
      const prev = seen.current;
      const a = next.myAnswer.answer;
      const isNew = !prev || prev.id !== next.rollCall.id;
      const reminded = !!prev && prev.id === next.rollCall.id && next.rollCall.round > prev.round;
      seen.current = { id: next.rollCall.id, round: next.rollCall.round };
      if ((isNew && a === "NO_REPLY") || (reminded && (a === "NO_REPLY" || a === "COMING"))) {
        setOpen(true);
        // When woken by a Service Worker `cf-ring` push, RingingScreen already handles the sound/vibration.
        if (!opts.fromPush) ring(true);
      }
      return next;
    } catch {
      return null; // keep the last value on a bad connection
    }
  }, [ring]);

  const submit = useCallback(
    async (rollCallId: string, answer: StudentAnswer, opts: { skipConfirm?: boolean } = {}) => {
      if (busy.current) return;
      if (answer === "NOT_COMING" && !opts.skipConfirm) {
        const ok = await confirm({
          title: "Not coming today?",
          message: "You will be marked absent for this bus only and your seat is given to someone else. You can change this until the roll call closes.",
          confirmLabel: "Yes, not coming",
          destructive: true,
        });
        if (!ok) return;
      }
      busy.current = true;
      setSaving(answer);
      ring(false);
      try {
        const pos = answer === "IN_BUS" ? await getPosition() : null;
        const r = await fetch("/api/students/roll-call/answer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            rollCallId,
            answer,
            ...(pos ? { latitude: pos.latitude, longitude: pos.longitude } : {}),
            ...(answer === "NOT_COMING" ? { confirmNotComing: true } : {}),
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.success) {
          toast(d.error || "Your answer was not saved. Try again or call the conductor.", { tone: "error" });
          return;
        }
        if (answer === "IN_BUS") playBoardingConfirmedChime();
        setActive((cur) =>
          cur && cur.rollCall.id === rollCallId
            ? { ...cur, myAnswer: { answer, answeredAt: new Date().toISOString(), etaAt: d.etaAt ?? null, locationOk: d.locationOk ?? null } }
            : cur
        );
        toast(
          answer === "IN_BUS" ? "Thanks. You are marked in the bus." : answer === "COMING" ? "The conductor knows you are coming." : "You are marked not coming today.",
          { tone: "success" }
        );
      } catch {
        toast("No connection. Your answer was not saved. Call the conductor.", { tone: "error" });
      } finally {
        busy.current = false;
        setSaving(null);
      }
    },
    [confirm, ring, toast]
  );

  // Notification tap / button: read the query on every navigation inside the portal.
  useEffect(() => {
    if (!enabled) return;
    const q = takeQuery();
    if (!q.rollCallId && !q.pushAction) return;
    pending.current = q;
    void (async () => {
      const now = await load();
      const p = pending.current;
      pending.current = { rollCallId: null, pushAction: null };
      if (!now) {
        if (p.rollCallId) toast("This roll call has ended.", { tone: "info" });
        return;
      }
      if (p.rollCallId && p.rollCallId !== now.rollCall.id) return;
      setOpen(true);
      if (p.pushAction) await submit(now.rollCall.id, p.pushAction);
    })();
  }, [enabled, pathname, load, submit, toast]);

  // Push-first + adaptive jittered poll while the portal is open, visible and online.
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const refreshPushState = () => {
      void isPushSubscribed().then((ok) => {
        if (alive) pushReadyRef.current = ok;
      });
    };
    const nextDelay = () => {
      if (hasActiveRef.current) return ACTIVE_POLL_MS + Math.floor(Math.random() * ACTIVE_JITTER_MS);
      if (pushReadyRef.current) return IDLE_PUSH_POLL_MS + Math.floor(Math.random() * IDLE_PUSH_JITTER_MS);
      return IDLE_NO_PUSH_POLL_MS + Math.floor(Math.random() * IDLE_NO_PUSH_JITTER_MS);
    };
    const schedule = () => {
      if (!alive) return;
      if (timer) clearTimeout(timer);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible" && (typeof navigator === "undefined" || navigator.onLine !== false)) {
          await load();
        }
        schedule();
      }, nextDelay());
    };
    const onResume = () => {
      if (document.visibilityState !== "visible") return;
      refreshPushState();
      if (Date.now() - lastFetchRef.current >= RESUME_COOLDOWN_MS) {
        if (timer) clearTimeout(timer);
        void load().finally(schedule);
      }
    };
    const onOnline = () => {
      refreshPushState();
      void load().finally(schedule);
    };
    const onOffline = () => {
      if (timer) clearTimeout(timer);
    };
    // Service worker posts `cf-ring` on push arrival; wake immediately without trusting the payload.
    const onSwMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; tag?: string } | null;
      if (d?.type !== "cf-ring" || !String(d.tag || "").startsWith("rollcall-")) return;
      if (timer) clearTimeout(timer);
      void load({ fromPush: true }).finally(schedule);
    };

    refreshPushState();
    void load().finally(schedule);
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    navigator.serviceWorker?.addEventListener("message", onSwMessage);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [enabled, load]);

  useEffect(() => () => stopAlarm(), []);
  const hasActive = !!active;
  useEffect(() => onActiveChange?.(hasActive), [hasActive, onActiveChange]);

  useAutoTour(STUDENT_ROLL_CALL_TOUR_ID, studentRollCallTourSteps, open && !!active && !saving);

  const etaLeft = useSecondsLeft(active?.myAnswer.answer === "COMING" ? active.myAnswer.etaAt : null);

  if (!enabled || !active) return null;
  const { rollCall, myAnswer } = active;
  const bus = rollCall.busNumber != null ? `Bus ${rollCall.busNumber}` : "Your bus";
  const sub = [rollCall.shiftName, rollCall.departureTime && `Leaves ${rollCall.departureTime}`].filter(Boolean).join(" · ");
  const answered = myAnswer.answer !== "NO_REPLY";
  const close = () => {
    ring(false);
    setOpen(false);
  };

  const pill = answered
    ? myAnswer.answer === "IN_BUS"
      ? "Roll call: in the bus"
      : myAnswer.answer === "COMING"
        ? "Roll call: coming"
        : "Roll call: not coming"
    : "Roll call: answer now";

  return (
    <>
      {!open && (
        <div className="fixed inset-x-0 z-40 flex justify-center px-4 bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-[calc(env(safe-area-inset-bottom)+1.5rem)] pointer-events-none">
          <Button
            variant={answered ? "secondary" : "danger"}
            className="pointer-events-auto shadow-lg max-w-[calc(100vw-2rem)]"
            onClick={() => {
              primeAudioContext();
              setOpen(true);
            }}
          >
            <BellRing aria-hidden className="w-4 h-4 shrink-0" />
            <span className="truncate">{pill}</span>
          </Button>
        </div>
      )}
      <Sheet open={open} onClose={close} role="alertdialog" title="Roll call: are you in the bus?"
        footer={
          <div className="flex gap-2">
            {ringing && (
              <Button variant="secondary" block onClick={() => ring(false)}>
                <VolumeX aria-hidden className="w-4 h-4" /> Silence
              </Button>
            )}
            <Button variant="secondary" block onClick={close}>
              {answered ? "Done" : "Later"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3 p-3 rounded-xl bg-subtle min-w-0" data-tour="student-rollcall-bus">
            <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
              <BusFront className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-base font-semibold text-foreground truncate">{bus}</p>
              {sub && <p className="text-xs text-muted-foreground truncate">{sub}</p>}
              {rollCall.routeName && <p className="text-xs text-muted-foreground truncate">{rollCall.routeName}</p>}
            </div>
            {rollCall.round > 1 && <Badge tone="amber">Reminder</Badge>}
          </div>

          {!answered ? (
            <p className="text-sm text-muted-foreground">The conductor is checking who is in the bus before it leaves. Please answer.</p>
          ) : myAnswer.answer === "IN_BUS" ? (
            <Alert tone={myAnswer.locationOk === false ? "warning" : "success"} title="You said you are in the bus">
              {myAnswer.locationOk === false ? (
                <span className="inline-flex items-start gap-1.5">
                  <MapPinOff aria-hidden className="w-4 h-4 shrink-0 mt-0.5" />
                  Your phone looks far from the bus. If you are on board, show yourself to the conductor.
                </span>
              ) : (
                "Thanks. You can change your answer until the bus leaves."
              )}
            </Alert>
          ) : myAnswer.answer === "COMING" ? (
            <Alert tone="warning" title="The bus knows you are coming">
              {etaLeft != null && etaLeft > 0 ? (
                <span className="tabular-nums">
                  Please be there in {Math.floor(etaLeft / 60)}:{String(etaLeft % 60).padStart(2, "0")}. Tap &ldquo;I&apos;m in the bus&rdquo; once you are seated.
                </span>
              ) : (
                "Tap “I'm in the bus” once you are seated."
              )}
            </Alert>
          ) : (
            <Alert tone="info" title="You are not coming today">
              You are marked absent for this bus only. Changed your mind? Tap another answer.
            </Alert>
          )}

          <div className="space-y-2" role="group" aria-label="Your answer">
            <AnswerButton tour="student-rollcall-in-bus" value="IN_BUS" current={myAnswer.answer} saving={saving} variant="success" onPick={(v) => submit(rollCall.id, v)}>
              <CheckCircle2 aria-hidden className="w-5 h-5" /> I&apos;m in the bus
            </AnswerButton>
            <AnswerButton tour="student-rollcall-coming" value="COMING" current={myAnswer.answer} saving={saving} variant="secondary" onPick={(v) => submit(rollCall.id, v)}>
              <Footprints aria-hidden className="w-5 h-5" /> Coming, 2 min
            </AnswerButton>
            <AnswerButton tour="student-rollcall-not-coming" value="NOT_COMING" current={myAnswer.answer} saving={saving} variant="secondary" onPick={(v) => submit(rollCall.id, v)}>
              <XCircle aria-hidden className="w-5 h-5" /> Not coming today
            </AnswerButton>
          </div>
          {ringing && (
            <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
              <Volume2 aria-hidden className="w-4 h-4" /> The alarm stops when you answer.
            </p>
          )}
        </div>
      </Sheet>
    </>
  );
}

function AnswerButton({
  tour,
  value,
  current,
  saving,
  variant,
  onPick,
  children,
}: {
  /** data-tour anchor (coach-mark tour). */
  tour: string;
  value: StudentAnswer;
  current: Answer;
  saving: StudentAnswer | null;
  variant: "success" | "secondary";
  onPick: (v: StudentAnswer) => void;
  children: React.ReactNode;
}) {
  const selected = current === value;
  return (
    <Button
      data-tour={tour}
      block
      size="lg"
      variant={selected ? "primary" : variant}
      aria-pressed={selected}
      loading={saving === value}
      disabled={!!saving}
      className={cn(value === "NOT_COMING" && !selected && "text-danger")}
      onClick={() => onPick(value)}
    >
      {children}
      {selected && <span className="sr-only"> (your answer)</span>}
    </Button>
  );
}
