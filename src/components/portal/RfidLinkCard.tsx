"use client";
import React, { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { CreditCard } from "lucide-react";
import { Alert, Badge, Button, Card, CardHeader, useToast } from "@/components/ui";
import { busName } from "@/lib/boarding/check-in-copy";
import { cancelRfidLink, getRfidLinkStatus, startRfidLink, type RfidLinkStartError, type RfidLinkStatus } from "./rfid-link-api";

/**
 * Student "Link RFID card" (docs/DEVICE_SETUP_SPLIT.md, "Student self-link API"). Hidden unless
 * GET /api/students/rfid-link says the student is eligible (no card yet, RFID live on their bus). Renders
 * nothing while loading, on error and on 403. Shows only the bus number, never trip ids or codes.
 */

export const RFID_LINK_POLL_MS = 2000;
/** The claim lives 120 s; after this grace past expiresAt with no server answer, the card shows "expired". */
const LOCAL_EXPIRY_GRACE_MS = 15_000;

export type RfidLinkNotice = "expired" | "CARD_TAKEN" | "ALREADY_HAS_CARD" | "BUS_BUSY" | "RATE_LIMITED" | "ERROR";

export type RfidLinkState =
  | { kind: "hidden" }
  | { kind: "idle"; busNumber: string; notice: RfidLinkNotice | null }
  | { kind: "waiting"; busNumber: string; expiresAt: string }
  | { kind: "linked"; busNumber: string };

export type RfidLinkEvent =
  | { type: "status"; status: RfidLinkStatus }
  | { type: "started"; busNumber: string; expiresAt: string }
  | { type: "startFailed"; code: RfidLinkStartError }
  | { type: "cancelled" }
  | { type: "timedOut" };

export const RFID_LINK_INITIAL: RfidLinkState = { kind: "hidden" };

const busOf = (s: RfidLinkState): string | null => (s.kind === "hidden" ? null : s.busNumber);

/** Pure state machine for the card. Exported for tests. */
export function rfidLinkReducer(state: RfidLinkState, event: RfidLinkEvent): RfidLinkState {
  switch (event.type) {
    case "status": {
      const st = event.status;
      // A failed poll keeps what is on screen; a failed first load keeps the card hidden.
      if (!st.ok) return state;
      if (!st.eligible) {
        // Eligibility needs "no card yet": while waiting it turns false because the tap linked a card.
        // A linked card stays on screen until the next page load.
        if (state.kind === "waiting") return { kind: "linked", busNumber: state.busNumber };
        if (state.kind === "linked") return state;
        return { kind: "hidden" };
      }
      const { busNumber, claim } = st;
      if (state.kind === "linked") return state;
      if (!claim) {
        // Claim gone (cancelled elsewhere or TTL): show the button again; keep a notice already shown.
        return state.kind === "idle" ? { ...state, busNumber } : { kind: "idle", busNumber, notice: null };
      }
      switch (claim.state) {
        case "waiting":
          return { kind: "waiting", busNumber, expiresAt: claim.expiresAt };
        case "linked":
          return { kind: "linked", busNumber };
        case "expired":
          return { kind: "idle", busNumber, notice: "expired" };
        case "failed":
          return { kind: "idle", busNumber, notice: claim.reason ?? "ERROR" };
      }
      return state;
    }
    case "started":
      return { kind: "waiting", busNumber: event.busNumber, expiresAt: event.expiresAt };
    case "startFailed": {
      if (event.code === "NOT_ELIGIBLE") return { kind: "hidden" };
      const bus = busOf(state);
      return bus ? { kind: "idle", busNumber: bus, notice: event.code } : state;
    }
    case "cancelled":
      return state.kind === "waiting" ? { kind: "idle", busNumber: state.busNumber, notice: null } : state;
    case "timedOut":
      return state.kind === "waiting" ? { kind: "idle", busNumber: state.busNumber, notice: "expired" } : state;
  }
}

/** Seconds left in the claim, clamped to 0..120. */
export function secondsLeft(expiresAt: string, nowMs: number): number {
  const end = Date.parse(expiresAt);
  if (!Number.isFinite(end)) return 0;
  return Math.max(0, Math.min(120, Math.ceil((end - nowMs) / 1000)));
}

export function formatCountdown(sec: number): string {
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

export const RFID_LINK_NOTICE_TEXT: Record<RfidLinkNotice, string> = {
  expired: "No card was tapped. Try again.",
  CARD_TAKEN: "This card belongs to another student. Use a new card or ask your transport engineer.",
  ALREADY_HAS_CARD: "You already have an RFID card. Ask your transport engineer if you need to change it.",
  BUS_BUSY: "Another student is linking a card on this bus. Try again in 2 minutes.",
  RATE_LIMITED: "Too many tries. Try again in an hour.",
  ERROR: "Could not start linking. Check your connection and try again.",
};

const NOTICE_TONE: Record<RfidLinkNotice, "warning" | "danger"> = {
  expired: "warning",
  CARD_TAKEN: "danger",
  ALREADY_HAS_CARD: "warning",
  BUS_BUSY: "warning",
  RATE_LIMITED: "warning",
  ERROR: "danger",
};

export interface RfidLinkViewProps {
  state: RfidLinkState;
  nowMs: number;
  busy?: "start" | "cancel" | null;
  onStart?: () => void;
  onCancel?: () => void;
}

/** Presentational card for each state. Exported for render tests. */
export function RfidLinkView({ state, nowMs, busy = null, onStart, onCancel }: RfidLinkViewProps) {
  if (state.kind === "hidden") return null;
  const bus = busName(state.busNumber);
  const icon = <CreditCard className="w-5 h-5" />;

  if (state.kind === "linked") {
    return (
      <Card data-tour="student-rfid-link">
        <Alert tone="success" title="Card linked">
          Card linked. Tap it on the reader when you board.
        </Alert>
      </Card>
    );
  }

  if (state.kind === "waiting") {
    const sec = secondsLeft(state.expiresAt, nowMs);
    return (
      <Card data-tour="student-rfid-link" className="space-y-3">
        <CardHeader icon={icon} title="Link your RFID card" action={<Badge tone="info" dot>Waiting</Badge>} />
        <p role="status" aria-live="polite" className="text-base font-semibold text-foreground">
          Tap your new card on {bus}&apos;s reader now
        </p>
        <p className="text-sm text-muted-foreground">
          Time left:{" "}
          <span role="timer" aria-live="off" aria-atomic="true" className="text-2xl font-bold tabular-nums text-foreground">
            {formatCountdown(sec)}
          </span>
          {sec === 0 && <span className="block text-xs font-medium mt-1">Checking for your tap…</span>}
        </p>
        <Button variant="secondary" block className="sm:w-auto" loading={busy === "cancel"} onClick={onCancel}>
          Cancel
        </Button>
      </Card>
    );
  }

  const { notice } = state;
  const retry = notice != null;
  return (
    <Card data-tour="student-rfid-link" className="space-y-3">
      <CardHeader icon={icon} title="Link your RFID card" />
      <p className="text-sm text-muted-foreground">RFID is on for {bus}. Link a new card to yourself.</p>
      <div aria-live="polite">
        {notice && (
          <Alert tone={NOTICE_TONE[notice]} title={notice === "CARD_TAKEN" ? "Card not linked" : undefined}>
            {RFID_LINK_NOTICE_TEXT[notice]}
          </Alert>
        )}
      </div>
      <Button block className="sm:w-auto" loading={busy === "start"} disabled={notice === "RATE_LIMITED"} onClick={onStart}>
        <CreditCard aria-hidden className="w-4 h-4" /> {retry ? "Try again" : "Link RFID card"}
      </Button>
    </Card>
  );
}

export default function RfidLinkCard() {
  const toast = useToast();
  const [state, dispatch] = useReducer(rfidLinkReducer, RFID_LINK_INITIAL);
  const [busy, setBusy] = useState<"start" | "cancel" | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const alive = useRef(true);
  const inFlight = useRef(false);
  const prevKind = useRef(state.kind);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const status = await getRfidLinkStatus();
      if (alive.current) dispatch({ type: "status", status });
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const waiting = state.kind === "waiting";
  const expiresAt = waiting ? state.expiresAt : null;

  // Poll every 2 s and tick the countdown every second only while a claim is open; stops on unmount and when finished.
  useEffect(() => {
    if (!waiting) return;
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    const poll = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refresh();
    }, RFID_LINK_POLL_MS);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [waiting, refresh]);

  // If the server never answers past the window, end the wait on this screen.
  useEffect(() => {
    if (!expiresAt) return;
    const end = Date.parse(expiresAt);
    if (Number.isFinite(end) && nowMs > end + LOCAL_EXPIRY_GRACE_MS) dispatch({ type: "timedOut" });
  }, [expiresAt, nowMs]);

  useEffect(() => {
    if (prevKind.current === "waiting" && state.kind === "linked") toast("Card linked.", { tone: "success" });
    prevKind.current = state.kind;
  }, [state.kind, toast]);

  const onStart = useCallback(async () => {
    setBusy("start");
    const res = await startRfidLink();
    if (!alive.current) return;
    setBusy(null);
    if (res.ok) {
      setNowMs(Date.now());
      dispatch({ type: "started", busNumber: res.busNumber, expiresAt: res.expiresAt });
    } else {
      dispatch({ type: "startFailed", code: res.code });
    }
  }, []);

  const onCancel = useCallback(async () => {
    setBusy("cancel");
    const ok = await cancelRfidLink();
    if (!alive.current) return;
    setBusy(null);
    if (ok) {
      dispatch({ type: "cancelled" });
      toast("Card linking cancelled.", { tone: "info" });
    } else {
      toast("Could not cancel. Check your connection and try again.", { tone: "error" });
    }
  }, [toast]);

  return <RfidLinkView state={state} nowMs={nowMs} busy={busy} onStart={onStart} onCancel={onCancel} />;
}
