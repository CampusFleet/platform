"use client";

import React from "react";
import {
  ArrowRight,
  BusFront,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Crosshair,
  Footprints,
  Hand,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  QrCode,
  Send,
  Volume2,
  VolumeX,
} from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { boardingWays, joinWays } from "@/lib/attendance";
import { formatCurrency } from "@/lib/utils";
import { Alert, Badge, Button, Card, CardHeader, Field, IconButton, Input, Textarea, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario } from "./types";

/** Practice scenarios for the student portal (docs/GUIDE_BRIEF.md "Practice mode"). */

type BoardState = { passOpen: boolean; boarded: boolean };

/** Reference scenario: the pattern other scenarios follow (mock screen + PracticeTarget + coach line, no fetch). */
const boardTheBus: PracticeScenario<BoardState> = {
  id: "student-board",
  title: "Board your bus",
  realHref: "/portal",
  initial: { passOpen: false, boarded: false },
  done: "That is how boarding works. On a real day your bus, stop and time come from your booking.",
  steps: (ctx) => [
    {
      coach: "This is your home screen. Find your bus and departure time.",
      why: "The big number is your bus. The time is when it leaves your stop.",
      screen: ({ next }) => (
        <PracticeScreen title="My commute">
          <Card className="space-y-2">
            <Badge tone="green" dot>
              Pass active
            </Badge>
            <p className="text-4xl font-black text-foreground">{DEMO.bus.label}</p>
            <p className="text-sm text-muted-foreground">
              {DEMO.route.name} · {DEMO.shift.name}
            </p>
            <div className="flex items-end justify-between gap-2 pt-1">
              <span className="text-sm text-foreground inline-flex items-center gap-1.5">
                <MapPin aria-hidden className="w-4 h-4 text-muted-foreground" /> {DEMO.stops[0].name}
              </span>
              <span className="text-2xl font-bold tabular-nums text-foreground">{DEMO.stops[0].time}</span>
            </div>
          </Card>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Got it
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    ...(ctx.locks.dynamicQr
      ? [
          {
            coach: "Tap “Show my QR pass”.",
            why: "The code changes every few seconds, so a screenshot will not work.",
            screen: ({ next, set }: any) => (
              <PracticeScreen title="My commute">
                <Card className="space-y-1">
                  <p className="text-2xl font-black text-foreground">{DEMO.bus.label}</p>
                  <p className="text-sm text-muted-foreground">Leaves {DEMO.stops[0].name} at {DEMO.stops[0].time}</p>
                </Card>
                <PracticeTarget>
                  <Button
                    block
                    size="lg"
                    onClick={() => {
                      set({ passOpen: true });
                      next();
                    }}
                  >
                    <QrCode aria-hidden className="w-5 h-5" /> Show my QR pass
                  </Button>
                </PracticeTarget>
              </PracticeScreen>
            ),
          },
          {
            coach: "Show this to the conductor at the door. Tap “Conductor scanned me” to continue.",
            screen: ({ next, set }: any) => (
              <PracticeScreen title="QR pass">
                <div className="mx-auto w-48 h-48 rounded-2xl border-2 border-dashed border-border bg-card flex flex-col items-center justify-center gap-2 text-muted-foreground">
                  <QrCode aria-hidden className="w-16 h-16" />
                  <span className="text-xs font-medium">Practice code</span>
                </div>
                <p className="text-center text-sm text-foreground font-semibold">{DEMO.student.name}</p>
                <PracticeTarget>
                  <Button
                    block
                    size="lg"
                    variant="success"
                    onClick={() => {
                      set({ boarded: true });
                      next();
                    }}
                  >
                    Conductor scanned me
                  </Button>
                </PracticeTarget>
              </PracticeScreen>
            ),
          },
        ]
      : [
          {
            coach: `At the bus, ${joinWays(boardingWays(ctx.locks)) || "follow the conductor's instructions"}. Tap “I'm on board” to continue.`,
            screen: ({ next, set }: any) => (
              <PracticeScreen title="Boarding">
                <Card className="flex items-center gap-3">
                  <BusFront aria-hidden className="w-6 h-6 text-primary" />
                  <p className="text-sm text-foreground">You are at {DEMO.stops[0].name}.</p>
                </Card>
                <PracticeTarget>
                  <Button
                    block
                    size="lg"
                    variant="success"
                    onClick={() => {
                      set({ boarded: true });
                      next();
                    }}
                  >
                    I&apos;m on board
                  </Button>
                </PracticeTarget>
              </PracticeScreen>
            ),
          },
        ]),
    {
      coach: "You are marked on board. Tap “Finish”.",
      why: "The conductor's list updates at the same moment.",
      screen: ({ next }) => (
        <PracticeScreen title="My commute">
          <Card className="flex items-center gap-3">
            <CheckCircle2 aria-hidden className="w-6 h-6 text-success" />
            <div>
              <p className="text-sm font-semibold text-foreground">On board</p>
              <p className="text-xs text-muted-foreground">
                {DEMO.bus.label} · {DEMO.stops[0].time}
              </p>
            </div>
          </Card>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

/* ── Shared mock pieces (look like CommuteHome / LeaveEarlyForm; no links, no fetch) ── */

function RowMock({ icon, title, sub }: { icon: React.ReactNode; title: string; sub?: string }) {
  return (
    <span className="flex items-center justify-between gap-3 min-w-0 w-full">
      <span className="flex items-center gap-3 min-w-0">
        <span aria-hidden className="shrink-0">
          {icon}
        </span>
        <span className="min-w-0 text-left">
          <span className="block text-sm font-semibold text-foreground truncate">{title}</span>
          {sub && <span className="block text-xs text-muted-foreground truncate">{sub}</span>}
        </span>
      </span>
      <ArrowRight aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
    </span>
  );
}

const rowClass =
  "w-full flex items-center min-h-[56px] px-4 py-3 rounded-2xl bg-card border border-border shadow-sm hover:bg-subtle min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function CommuteCardMock() {
  return (
    <Card className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground truncate">{DEMO.shift.name}</p>
      <p className="text-3xl font-black text-foreground truncate">{DEMO.bus.label}</p>
      <p className="text-sm font-semibold text-foreground truncate">{DEMO.route.name}</p>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <div className="rounded-xl bg-subtle p-3 min-w-0">
          <p className="text-xs font-medium text-muted-foreground">Departs</p>
          <p className="text-xl font-bold tabular-nums text-foreground">{DEMO.shift.start}</p>
        </div>
        <div className="rounded-xl bg-subtle p-3 min-w-0">
          <p className="text-xs font-medium text-muted-foreground">At your stop</p>
          <p className="text-xl font-bold tabular-nums text-foreground">{DEMO.stops[1].time}</p>
        </div>
      </div>
    </Card>
  );
}

function RadioRow({ on, title, sub, right, onClick }: { on: boolean; title: string; sub?: string; right?: React.ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={cn(
        "w-full text-left min-h-[56px] p-3 rounded-xl border flex items-center justify-between gap-3 min-w-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        on ? "border-primary bg-brand-50 dark:bg-brand-950/40" : "border-border bg-card hover:bg-subtle"
      )}
    >
      <span className="flex items-center gap-3 min-w-0">
        <span aria-hidden className={cn("w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
          {on && <Check className="w-3 h-3" />}
        </span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-foreground truncate">{title}</span>
          {sub && <span className="block text-xs text-muted-foreground truncate">{sub}</span>}
        </span>
      </span>
      {right && <span className="shrink-0 text-right">{right}</span>}
    </button>
  );
}

/* ── Pay the fee (PortalPaymentsView) ── */

const fee = formatCurrency(DEMO.fee.amount);

function FeesCardMock({ paid }: { paid: boolean }) {
  return (
    <Card>
      <CardHeader icon={<CreditCard className="w-5 h-5" />} title="Fees" />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm items-baseline">
        <dt className="text-muted-foreground">Semester fee</dt>
        <dd className="font-semibold text-foreground text-right tabular-nums">{fee}</dd>
        <dt className="text-muted-foreground">Paid</dt>
        <dd className="font-semibold text-foreground text-right tabular-nums">{paid ? fee : formatCurrency(0)}</dd>
        <dt className="text-muted-foreground">Due</dt>
        <dd className="text-2xl font-bold text-foreground text-right tabular-nums">{paid ? formatCurrency(0) : fee}</dd>
      </dl>
    </Card>
  );
}

const payTheFee: PracticeScenario<{ paid: boolean }> = {
  id: "student-pay",
  title: "Pay your fee",
  realHref: "/portal/payments",
  initial: { paid: false },
  done: "That is how paying works. On a real day the amount comes from your pickup stop's zone.",
  steps: () => [
    {
      coach: `This is Pass & Fees. Check “Due”, then tap “Pay ${fee}”.`,
      why: "The Pay button only shows when something is due.",
      screen: ({ next }) => (
        <PracticeScreen title="Pass and payments">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground truncate">{DEMO.fee.label}</p>
            <Badge tone="red" dot>
              Not active
            </Badge>
          </div>
          <FeesCardMock paid={false} />
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Pay {fee}
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The payment page opens. Tap “Pay (practice)”.",
      why: "On a real day this is the secure payment page. In practice no money moves.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Payment page">
          <Card className="space-y-1 text-center">
            <p className="text-sm text-muted-foreground">CampusFleet transport fee</p>
            <p className="text-3xl font-bold tabular-nums text-foreground">{fee}</p>
            <p className="text-xs text-muted-foreground">{DEMO.student.name}</p>
          </Card>
          <PracticeTarget>
            <Button
              block
              size="lg"
              variant="success"
              onClick={() => {
                set({ paid: true });
                next();
              }}
            >
              Pay (practice)
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "You are back in the app while it confirms. Keep the page open, then tap “Continue”.",
      why: "Closing the page here is fine too: the payment shows within a few minutes. Check before paying twice.",
      screen: ({ next }) => (
        <PracticeScreen title="Pass and payments">
          <Alert tone="info" title="Confirming your payment…">
            Keep this page open. It takes a few seconds.
          </Alert>
          <FeesCardMock paid={false} />
          <PracticeTarget>
            <Button block size="lg" variant="secondary" onClick={next}>
              Continue
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Paid. Your receipt is under “Payment history”. Tap “Finish”.",
      screen: ({ next }) => (
        <PracticeScreen title="Pass and payments">
          <Alert tone="success">Payment received. Your pass is active.</Alert>
          <div className="flex justify-end">
            <Badge tone="green" dot>
              Active
            </Badge>
          </div>
          <FeesCardMock paid />
          <Card>
            <CardHeader title="Payment history" />
            <div className="flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground tabular-nums">{fee}</p>
                <p className="text-xs text-muted-foreground truncate">Practice receipt</p>
              </div>
              <Badge tone="green">Paid</Badge>
            </div>
          </Card>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

/* ── Track the bus (FullScreenLiveRadarView) ── */

type TrackState = { halt: "none" | "pending" | "approved" };

function RadarMock({ state, children }: { state: TrackState; children?: React.ReactNode }) {
  return (
    <PracticeScreen title={DEMO.bus.label}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-foreground truncate">{DEMO.bus.label}</span>
        <Badge tone="green" dot>
          Live
        </Badge>
      </div>
      <div aria-hidden className="relative h-36 rounded-2xl border border-border bg-subtle overflow-hidden">
        <div className="absolute left-6 right-6 top-1/2 h-1 rounded-full bg-primary/40" />
        <BusFront className="absolute left-[30%] top-[calc(50%-14px)] w-7 h-7 text-primary" />
        <MapPin className="absolute left-[62%] top-[calc(50%-24px)] w-6 h-6 text-primary" />
        <span className="absolute bottom-2 left-3 text-xs font-medium text-muted-foreground">Practice map</span>
      </div>
      <Card className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground truncate">
              {DEMO.shift.name} · {DEMO.shift.start}
            </p>
            <p className="text-xs text-muted-foreground truncate">{DEMO.route.name}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-2xl font-bold tabular-nums text-foreground leading-none">~6 min</p>
            <p className="text-xs text-muted-foreground">to your stop</p>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          Your stop: <strong className="font-semibold text-foreground">{DEMO.stops[1].name}</strong> · planned {DEMO.stops[1].time}
        </p>
        {state.halt === "pending" && <Alert tone="info">Waiting for the crew to reply…</Alert>}
        {state.halt === "approved" && <Alert tone="success">The crew will wait for you. Please hurry.</Alert>}
        {children}
      </Card>
    </PracticeScreen>
  );
}

const trackTheBus: PracticeScenario<TrackState> = {
  id: "student-track",
  title: "Track your bus",
  realHref: "/portal/radar",
  initial: { halt: "none" },
  done: "That is the live map. If it says “Bus GPS offline”, the stop list still shows planned times.",
  steps: () => [
    {
      coach: "On My Commute, tap “Live bus map”.",
      why: "On a phone you can also tap Radar in the bottom bar.",
      screen: ({ next }) => (
        <PracticeScreen title="My Commute">
          <CommuteCardMock />
          <PracticeTarget>
            <button type="button" className={rowClass} onClick={next}>
              <RowMock icon={<Navigation className="w-5 h-5 text-primary" />} title="Live bus map" />
            </button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "“Live” means the bus is sending its location. Tap “Show my stop”.",
      why: "The minutes are an estimate from distance and the bus's speed.",
      screen: (api) => (
        <RadarMock state={api.state}>
          <div className="flex gap-2">
            <IconButton label="Show bus" icon={<BusFront className="w-5 h-5" />} variant="secondary" className="rounded-full" />
            <PracticeTarget className="rounded-full">
              <IconButton label="Show my stop" icon={<MapPin className="w-5 h-5" />} variant="secondary" className="rounded-full" onClick={api.next} />
            </PracticeTarget>
          </div>
        </RadarMock>
      ),
    },
    {
      coach: "Running late? Tap “Ask bus to wait”.",
      why: "On a real day the app asks for your location so the crew can see where you are. Practice does not.",
      screen: (api) => (
        <RadarMock state={api.state}>
          <div className="flex flex-wrap gap-2">
            <PracticeTarget>
              <Button
                variant="secondary"
                onClick={() => {
                  api.set({ halt: "pending" });
                  api.next();
                }}
              >
                <Hand aria-hidden className="w-4 h-4" /> Ask bus to wait
              </Button>
            </PracticeTarget>
            <Button variant="secondary">
              <Phone aria-hidden className="w-4 h-4 text-success" /> Call conductor
            </Button>
          </div>
        </RadarMock>
      ),
    },
    {
      coach: "The crew gets your request. Tap “See the reply”.",
      why: "The crew may say no if they cannot wait. Then call the conductor.",
      screen: (api) => (
        <RadarMock state={api.state}>
          <PracticeTarget>
            <Button
              block
              variant="secondary"
              onClick={() => {
                api.set({ halt: "approved" });
                api.next();
              }}
            >
              See the reply
            </Button>
          </PracticeTarget>
        </RadarMock>
      ),
    },
    {
      coach: "The crew will wait. Tap “Finish”.",
      screen: (api) => (
        <RadarMock state={api.state}>
          <PracticeTarget>
            <Button block onClick={api.next}>
              Finish
            </Button>
          </PracticeTarget>
        </RadarMock>
      ),
    },
  ],
};

/* ── Departure alarm (BusDepartureAlertModal) ── */

type AlarmState = { muted: boolean };

function AlarmHeader({ muted, onSilence }: { muted: boolean; onSilence?: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <Badge tone="amber" dot>
        Departure alert
      </Badge>
      <PracticeTarget active={Boolean(onSilence)}>
        <Button variant="secondary" onClick={onSilence} aria-pressed={muted}>
          {muted ? <VolumeX aria-hidden className="w-4 h-4" /> : <Volume2 aria-hidden className="w-4 h-4 text-success" />}
          <span>{muted ? "Sound off" : "Silence alarm"}</span>
        </Button>
      </PracticeTarget>
    </div>
  );
}

function AlarmBody({ onComing, comingTarget }: { onComing?: () => void; comingTarget?: boolean }) {
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 p-3 rounded-xl bg-subtle min-w-0">
        <div aria-hidden className="w-11 h-11 shrink-0 rounded-xl bg-primary text-primary-foreground flex items-center justify-center">
          <BusFront className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="text-base font-semibold text-foreground truncate">{DEMO.bus.label}</div>
          <div className="text-xs text-muted-foreground truncate">{DEMO.bus.registration}</div>
        </div>
      </div>
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-foreground">Your bus is about to leave</h2>
        <p className="text-sm text-muted-foreground">The conductor is doing the final check. Are you on the bus?</p>
      </div>
      <div className="space-y-2">
        <Button block size="lg" variant="success">
          <CheckCircle2 aria-hidden className="w-5 h-5" /> Yes, I&apos;m on the bus
        </Button>
        <PracticeTarget active={Boolean(comingTarget)}>
          <Button block size="lg" variant="secondary" onClick={onComing}>
            <Footprints aria-hidden className="w-5 h-5 text-warning" /> I&apos;m coming, wait 2 minutes
          </Button>
        </PracticeTarget>
      </div>
    </div>
  );
}

const departureAlarm: PracticeScenario<AlarmState> = {
  id: "student-departure-alert",
  title: "Answer the departure alarm",
  initial: { muted: false },
  done: "That is the departure alarm. If you are already on the bus, tap “Yes, I'm on the bus” straight away.",
  steps: () => [
    {
      coach: "Your bus is about to leave and you are not checked in. Tap “Silence alarm”.",
      why: "The real app plays an alarm. Practice plays no sound.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Departure alert">
          <AlarmHeader
            muted={state.muted}
            onSilence={() => {
              set({ muted: true });
              next();
            }}
          />
          <AlarmBody />
        </PracticeScreen>
      ),
    },
    {
      coach: "You are still on your way. Tap “I'm coming, wait 2 minutes”.",
      why: "The crew sees that you are coming.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Departure alert">
          <AlarmHeader muted={state.muted} />
          <AlarmBody comingTarget onComing={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: "The bus waits 2 minutes. Once you are on, tap “I'm on the bus now”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Departure alert">
          <AlarmHeader muted={state.muted} />
          <div className="text-center space-y-4">
            <div aria-hidden className="w-12 h-12 rounded-full bg-warning-soft text-warning mx-auto flex items-center justify-center">
              <Footprints className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-foreground">The bus is waiting 2 minutes</h2>
              <p className="text-sm text-muted-foreground mt-1">The crew knows you are on your way.</p>
            </div>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-warning-soft text-warning text-2xl font-bold tabular-nums">
              <Clock aria-hidden className="w-5 h-5" /> 2:00
            </div>
            <PracticeTarget>
              <Button block size="lg" variant="success" onClick={next}>
                <CheckCircle2 aria-hidden className="w-5 h-5" /> I&apos;m on the bus now
              </Button>
            </PracticeTarget>
          </div>
        </PracticeScreen>
      ),
    },
    {
      coach: "You are marked on board. Tap “Finish”.",
      why: "The conductor's list now shows you as seated.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Departure alert">
          <AlarmHeader muted={state.muted} />
          <div className="text-center py-2 space-y-2">
            <div aria-hidden className="w-12 h-12 rounded-full bg-success-soft text-success mx-auto flex items-center justify-center">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="text-base font-semibold text-foreground">You&apos;re marked on board</h2>
            <p className="text-sm text-muted-foreground">The conductor&apos;s list now shows you as seated.</p>
          </div>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

/* ── Leave early (LeaveEarlyForm) ── */

type LeaveState = { picked: boolean; reason: string };

function LeaveHeader() {
  return (
    <div className="space-y-1">
      <h2 className="text-xl font-bold text-foreground">Leave early</h2>
      <p className="text-sm text-muted-foreground flex items-center gap-1.5 min-w-0">
        <Clock aria-hidden className="w-4 h-4 shrink-0" />
        <span className="truncate">
          Your usual bus home: {DEMO.homeShift.name}, {DEMO.homeShift.departs}
        </span>
      </p>
    </div>
  );
}

function LeaveOption({ on, onClick }: { on: boolean; onClick?: () => void }) {
  return (
    <fieldset className="space-y-2 min-w-0">
      <legend className="text-xs font-medium text-foreground mb-1.5">Which bus?</legend>
      <div role="radiogroup" aria-label="Earlier bus">
        <RadioRow
          on={on}
          onClick={onClick}
          title={DEMO.earlyShift.name}
          sub={DEMO.bus.label}
          right={<span className="text-sm font-semibold tabular-nums text-foreground">{DEMO.earlyShift.departs}</span>}
        />
      </div>
    </fieldset>
  );
}

function LeaveRequestCard({ approved }: { approved: boolean }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-start justify-between gap-3 min-w-0">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">
            {DEMO.earlyShift.name}, {DEMO.earlyShift.departs}
          </p>
          {approved && (
            <p className="text-xs font-medium text-success mt-0.5 flex items-center gap-1">
              <BusFront aria-hidden className="w-4 h-4 shrink-0" /> You&apos;re booked on {DEMO.bus.label}.
            </p>
          )}
        </div>
        <Badge tone={approved ? "green" : "amber"} className="shrink-0">
          {approved ? "Approved" : "Waiting for teacher"}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground break-words">{DEMO.reason}</p>
      {!approved && (
        <Button variant="ghost" className="text-danger -ml-2">
          Withdraw request
        </Button>
      )}
    </Card>
  );
}

const leaveEarly: PracticeScenario<LeaveState> = {
  id: "student-leave-early",
  title: "Leave early",
  realHref: "/portal/leave-early",
  initial: { picked: false, reason: "" },
  done: "That is how leaving early works. Only buses on your route that leave earlier than yours are offered.",
  steps: () => [
    {
      coach: "On My Commute, tap “Need to leave early?”.",
      screen: ({ next }) => (
        <PracticeScreen title="My Commute">
          <CommuteCardMock />
          <PracticeTarget>
            <button type="button" className={rowClass} onClick={next}>
              <RowMock icon={<LogOut className="w-5 h-5 text-warning" />} title="Need to leave early?" sub="Ask your teacher for an earlier bus home" />
            </button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Pick the earlier bus under “Which bus?”.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Leave early">
          <LeaveHeader />
          <Card>
            <PracticeTarget>
              <LeaveOption
                on={state.picked}
                onClick={() => {
                  set({ picked: true });
                  next();
                }}
              />
            </PracticeTarget>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Type a reason (at least 5 characters), then tap “Send to my teacher”.",
      why: "The button stays off until the reason is long enough.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Leave early">
          <LeaveHeader />
          <Card className="space-y-4">
            <LeaveOption on={state.picked} />
            <Field label="Reason" hint="At least 5 characters.">
              <Textarea
                autoFocus
                value={state.reason}
                onChange={(e) => set({ reason: e.target.value })}
                maxLength={300}
                rows={3}
                autoComplete="off"
                placeholder={DEMO.reason}
              />
            </Field>
            <PracticeTarget>
              <Button block size="lg" disabled={state.reason.trim().length < 5} onClick={next}>
                <Send aria-hidden className="w-4 h-4" /> Send to my teacher
              </Button>
            </PracticeTarget>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Your teacher has the request. Tap “Next” to see it approved.",
      why: "Changed your mind? Tap “Withdraw request” while it is still waiting.",
      screen: ({ next }) => (
        <PracticeScreen title="Leave early">
          <h2 className="text-base font-semibold text-foreground">Today</h2>
          <LeaveRequestCard approved={false} />
          <PracticeTarget>
            <Button block size="lg" variant="secondary" onClick={next}>
              Next
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Approved. You are booked on the earlier bus. Tap “Finish”.",
      why: "Your usual bus home is released for someone else.",
      screen: ({ next }) => (
        <PracticeScreen title="Leave early">
          <h2 className="text-base font-semibold text-foreground">Today</h2>
          <LeaveRequestCard approved />
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

/* ── Home and pickup stop (Settings → HomeStopSettings / HomePickupSection) ── */

type StopState = { located: boolean; stop: string | null; saved: boolean };

const STOP_OPTIONS = [
  { id: DEMO.stops[0].id, name: DEMO.stops[0].name, away: "350 m away · about 5 min walk", zone: DEMO.zones.mine },
  { id: DEMO.stops[1].id, name: DEMO.stops[1].name, away: "600 m away · about 8 min walk", zone: DEMO.zones.other },
  { id: DEMO.stops[2].id, name: DEMO.stops[2].name, away: "800 m away · about 11 min walk", zone: DEMO.zones.mine },
];

function StopPicker({ state, target, onPick }: { state: StopState; target?: string; onPick?: (id: string) => void }) {
  const selected = STOP_OPTIONS.find((o) => o.id === (state.stop ?? DEMO.stops[0].id));
  const otherZone = selected?.zone !== DEMO.zones.mine;
  return (
    <>
      <p className="text-xs text-muted-foreground flex items-start gap-1.5">
        <Lock aria-hidden className="w-4 h-4 shrink-0" />
        Your pass is paid, so you can only pick stops in your current zone.
      </p>
      <div className="space-y-2" role="radiogroup" aria-label="Pickup stop">
        <p className="text-xs font-medium text-foreground">Pickup stop</p>
        {STOP_OPTIONS.map((o) => (
          <PracticeTarget key={o.id} active={target === o.id}>
            <RadioRow
              on={selected?.id === o.id}
              title={o.name}
              sub={o.away}
              right={<span className="block text-xs text-muted-foreground max-w-[7rem] truncate">{o.zone}</span>}
              onClick={target === o.id ? () => onPick?.(o.id) : undefined}
            />
          </PracticeTarget>
        ))}
      </div>
      {otherZone && <Alert tone="warning">This stop is in a different zone from your paid pass. Pick a stop in your zone.</Alert>}
    </>
  );
}

const setHomeStop: PracticeScenario<StopState> = {
  id: "student-home-stop",
  title: "Change your pickup stop",
  realHref: "/portal/settings",
  initial: { located: false, stop: null, saved: false },
  done: "That is how you change your stop. Your new stop is used from the next boarding chart.",
  steps: () => [
    {
      coach: "In Settings, under “Home and pickup stop”, tap “Use my location”.",
      why: "You can also type your address. Practice does not read your location.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Settings">
          <Card className="space-y-3">
            <CardHeader icon={<MapPin className="w-5 h-5" />} title="Home and pickup stop" subtitle="We suggest the nearest stop on a bus route" />
            <Field label="Home address">
              <Input type="text" readOnly value="" placeholder="House, street, area, city" />
            </Field>
            <PracticeTarget>
              <Button
                variant="secondary"
                onClick={() => {
                  set({ located: true });
                  next();
                }}
              >
                <Crosshair aria-hidden className="w-4 h-4" /> Use my location
              </Button>
            </PracticeTarget>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: `Try “${DEMO.stops[1].name}”, a stop in another zone.`,
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <Card className="space-y-3">
            <CardHeader icon={<MapPin className="w-5 h-5" />} title="Home and pickup stop" />
            <StopPicker
              state={state}
              target={DEMO.stops[1].id}
              onPick={(id) => {
                set({ stop: id });
                next();
              }}
            />
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: `That stop is in another zone, so you cannot save it. Pick “${DEMO.stops[2].name}”.`,
      why: "For a stop in another zone, contact the transport office.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <Card className="space-y-3">
            <CardHeader icon={<MapPin className="w-5 h-5" />} title="Home and pickup stop" />
            <StopPicker
              state={state}
              target={DEMO.stops[2].id}
              onPick={(id) => {
                set({ stop: id });
                next();
              }}
            />
            <Button block disabled>
              Save home and stop
            </Button>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Save home and stop”.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <Card className="space-y-3">
            <CardHeader icon={<MapPin className="w-5 h-5" />} title="Home and pickup stop" />
            <StopPicker state={state} />
            {state.saved && <Alert tone="success">Saved.</Alert>}
            <PracticeTarget>
              <Button
                block
                onClick={() => {
                  set({ saved: true });
                  next();
                }}
              >
                Save home and stop
              </Button>
            </PracticeTarget>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Saved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Settings">
          <Card className="space-y-3">
            <CardHeader icon={<MapPin className="w-5 h-5" />} title="Home and pickup stop" />
            <StopPicker state={state} />
            <Alert tone="success">Saved.</Alert>
          </Card>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

export const studentPractice: PracticeScenario<any>[] = [boardTheBus, payTheFee, trackTheBus, departureAlarm, leaveEarly, setHomeStop];
