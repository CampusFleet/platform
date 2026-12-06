"use client";
import React from "react";
import { AlertTriangle, BusFront, CheckCircle2, Clock, MapPin, Navigation, Play, ShieldAlert, Square, Wrench } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { Alert, Badge, Button, Card, Stat, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario, PracticeStep } from "./types";

/**
 * Practice scenarios for the driver portal (docs/GUIDE_BRIEF.md "Practice mode").
 * Mock screens copy src/components/driver/DriverConsole.tsx (same words, same order, Button size="lg").
 * Nothing here touches GPS, the network or the trip: every value comes from DEMO.
 */

type Status = "idle" | "running" | "done";
type DriveState = { status: Status; stopIdx: number; gps: boolean; sos: string | null };

const STOPS = DEMO.stops;
const LAST = STOPS.length - 1;
const pickupsAt = (stopName: string) => DEMO.riders.filter((r) => r.stop === stopName).length;

const SOS_TYPES = [
  { type: "BREAKDOWN", label: "Bus breakdown", icon: Wrench },
  { type: "TRAFFIC", label: "Traffic jam or road blocked", icon: Clock },
  { type: "MEDICAL", label: "Medical emergency or accident", icon: ShieldAlert },
] as const;

function StatusBadge({ status }: { status: Status }) {
  if (status === "running")
    return (
      <Badge tone="green" dot>
        On route
      </Badge>
    );
  if (status === "done") return <Badge tone="neutral">Done</Badge>;
  return <Badge tone="amber">Not started</Badge>;
}

/** The top of the trip card: bus tile, route, shift, status and the three tiles. */
function TripHeader({ state }: { state: DriveState }) {
  return (
    <>
      <div className="flex items-start gap-3 min-w-0">
        <div aria-hidden className="w-14 h-14 shrink-0 rounded-2xl bg-primary text-primary-foreground flex items-center justify-center">
          <BusFront className="w-7 h-7" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-bold text-foreground truncate">{DEMO.route.name}</p>
          <p className="text-sm text-muted-foreground truncate">
            {DEMO.bus.label} · {DEMO.shift.name}
          </p>
        </div>
        <div className="shrink-0">
          <StatusBadge status={state.status} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Speed" value={<>0<span className="text-sm font-medium"> km/h</span></>} />
        <Stat label="On board" value={<>0<span className="text-sm font-medium text-muted-foreground">/{DEMO.bus.capacity}</span></>} />
        <Stat label="GPS" value={<span className={cn("text-base", state.gps ? "text-success" : "text-warning")}>{state.gps ? "Found" : "No fix"}</span>} />
      </div>
    </>
  );
}

/** Stop list as on the console: passed stops ticked, the next one marked "Next". */
function StopList({ state }: { state: DriveState }) {
  const running = state.status === "running";
  return (
    <Card>
      <h2 className="text-base font-semibold mb-2 flex items-center gap-1.5">
        <MapPin aria-hidden className="w-4 h-4 text-primary" /> Stops
      </h2>
      <ol className="space-y-1">
        {STOPS.map((s, i) => {
          const done = running && i < state.stopIdx;
          const current = running && i === state.stopIdx;
          const pickups = pickupsAt(s.name);
          return (
            <li key={s.id} aria-current={current ? "step" : undefined} className={cn("flex items-center gap-3 min-h-11 px-2 rounded-xl", current && "bg-brand-50 dark:bg-brand-950")}>
              <span
                aria-hidden
                className={cn(
                  "w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold",
                  done ? "bg-success text-white dark:text-black" : current ? "bg-primary text-primary-foreground" : "bg-subtle text-muted-foreground"
                )}
              >
                {done ? <CheckCircle2 className="w-4 h-4" /> : i + 1}
              </span>
              <span className={cn("flex-1 min-w-0 text-sm truncate", done ? "text-muted-foreground line-through" : "font-medium")}>
                {s.name}
                {done && <span className="sr-only"> (passed)</span>}
              </span>
              {current && <Badge tone="blue">Next</Badge>}
              {pickups > 0 && !done && (
                <Badge className="shrink-0">
                  {pickups} <span className="sr-only">to pick up</span>
                </Badge>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Running trip controls: "Arrived at …", then Navigate + End trip. Pass which control is the target. */
function RunningControls({ state, target, onPress }: { state: DriveState; target: "arrive" | "navigate" | "end" | null; onPress: () => void }) {
  const next = STOPS[state.stopIdx];
  const canArrive = state.stopIdx < LAST;
  const arrive = (
    <Button size="lg" block onClick={target === "arrive" ? onPress : undefined}>
      <MapPin aria-hidden className="w-5 h-5 shrink-0" />
      <span className="truncate">Arrived at {next.name}</span>
    </Button>
  );
  const navigate = (
    <Button variant="secondary" size="lg" block onClick={target === "navigate" ? onPress : undefined}>
      <Navigation aria-hidden className="w-5 h-5" /> Navigate
    </Button>
  );
  const end = (
    <Button variant="secondary" size="lg" block onClick={target === "end" ? onPress : undefined}>
      <Square aria-hidden className="w-5 h-5" /> End trip
    </Button>
  );
  return (
    <div className="space-y-2">
      {canArrive && (target === "arrive" ? <PracticeTarget>{arrive}</PracticeTarget> : arrive)}
      <div className="grid grid-cols-2 gap-2">
        {target === "navigate" ? <PracticeTarget>{navigate}</PracticeTarget> : navigate}
        {target === "end" ? <PracticeTarget>{end}</PracticeTarget> : end}
      </div>
    </div>
  );
}

function SharingPill() {
  return (
    <div role="status" className="inline-flex items-center gap-2 h-9 px-3 rounded-full bg-success text-white dark:text-black text-xs font-semibold">
      <span aria-hidden className="w-2 h-2 rounded-full bg-current" />
      Sharing location
    </div>
  );
}

function SosButton({ onPress, active }: { onPress?: () => void; active: boolean }) {
  const btn = (
    <Button variant="danger" size="lg" block onClick={onPress}>
      <AlertTriangle aria-hidden className="w-5 h-5" /> SOS · Report a problem
    </Button>
  );
  return active ? <PracticeTarget>{btn}</PracticeTarget> : btn;
}

/** Mock of the SOS sheet (same title, text and three buttons). */
function SosSheet({ onPick }: { onPick: (label: string) => void }) {
  return (
    <Card className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">SOS: report to the transport office</h2>
      <p className="text-sm text-muted-foreground">Your bus and current location are sent with the report.</p>
      <PracticeTarget className="space-y-3 p-1">
        {SOS_TYPES.map(({ type, label, icon: Icon }) => (
          <Button key={type} variant="danger" size="lg" block className="justify-start" onClick={() => onPick(label)}>
            <Icon aria-hidden className="w-5 h-5 shrink-0" /> {label}
          </Button>
        ))}
      </PracticeTarget>
    </Card>
  );
}

// ── 1. Start a trip ──────────────────────────────────────────────────────────
const startTrip: PracticeScenario<DriveState> = {
  id: "driver-start",
  title: "Start a trip",
  realHref: "/driver",
  initial: { status: "idle", stopIdx: 0, gps: false, sos: null },
  done: "That is how a trip starts. On a real day your bus, route and stops come from the transport manager.",
  steps: () => [
    {
      coach: "This is Drive. Your bus, route and shift are on the trip card.",
      why: "The transport manager assigns the trip. You do not pick a bus.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
          </Card>
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Got it
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The GPS tile says “No fix”: the phone is still looking. Tap “GPS found” to go on.",
      why: "Allow location when the phone asks. Open sky helps. You can start the trip before GPS is found.",
      screen: ({ state, next, set }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <Alert tone="warning">Searching for GPS…</Alert>
          </Card>
          <PracticeTarget>
            <Button
              block
              size="lg"
              variant="secondary"
              onClick={() => {
                set({ gps: true });
                next();
              }}
            >
              GPS found
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Start trip”.",
      why: "Students and the office see the bus on the map while the trip runs.",
      screen: ({ state, next, set }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <PracticeTarget>
              <Button
                variant="success"
                size="lg"
                block
                onClick={() => {
                  set({ status: "running" });
                  next();
                }}
              >
                <Play aria-hidden className="w-5 h-5" /> Start trip
              </Button>
            </PracticeTarget>
          </Card>
          <SosButton active={false} />
        </PracticeScreen>
      ),
    },
    {
      coach: "The trip is on route and “Sharing location” shows. Tap “Finish”.",
      why: "Keep the Drive screen open. Location is shared only while it is open.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <RunningControls state={state} target={null} onPress={next} />
          </Card>
          <SharingPill />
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

// ── 2. Arrive at the next stop ───────────────────────────────────────────────
const arriveAtStop: PracticeScenario<DriveState> = {
  id: "driver-arrive",
  title: "Arrive at the next stop",
  realHref: "/driver",
  initial: { status: "running", stopIdx: 0, gps: true, sos: null },
  done: "That is how stops work. On the road the app also moves on by itself within 150 m of the next stop.",
  steps: () => [
    {
      coach: `The next stop has a “Next” badge. The number is how many riders wait there. Tap “Got it”.`,
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <StopList state={state} />
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Got it
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: `You stopped at ${STOPS[0].name}. Tap “Arrived at ${STOPS[0].name}”.`,
      why: "Within 150 m of the stop the app does this by itself.",
      screen: ({ state, next, set }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <RunningControls
              state={state}
              target="arrive"
              onPress={() => {
                set({ stopIdx: 1 });
                next();
              }}
            />
          </Card>
          <StopList state={state} />
        </PracticeScreen>
      ),
    },
    {
      coach: "Need directions? Tap “Navigate”.",
      why: "In the real app this opens Google Maps with directions to the next stop. Practice stays here.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <RunningControls state={state} target="navigate" onPress={next} />
          </Card>
          <StopList state={state} />
        </PracticeScreen>
      ),
    },
    {
      coach: `Now at ${STOPS[1].name}. Tap “Arrived at ${STOPS[1].name}”.`,
      screen: ({ state, next, set }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <RunningControls
              state={state}
              target="arrive"
              onPress={() => {
                set({ stopIdx: 2 });
                next();
              }}
            />
          </Card>
          <StopList state={state} />
        </PracticeScreen>
      ),
    },
    {
      coach: "Passed stops are ticked. Tap “Finish”.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <StopList state={state} />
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

// ── 3. SOS ───────────────────────────────────────────────────────────────────
const sos: PracticeScenario<DriveState> = {
  id: "driver-sos",
  title: "Report a problem (SOS)",
  realHref: "/driver",
  initial: { status: "running", stopIdx: 1, gps: true, sos: null },
  done: "That is how SOS works. A real report goes to the transport office right away.",
  steps: () => {
    const pickScreen: PracticeStep<DriveState>["screen"] = ({ next, set }) => (
      <PracticeScreen title="Driver">
        <SosSheet
          onPick={(label) => {
            set({ sos: label });
            next();
          }}
        />
      </PracticeScreen>
    );
    return [
      {
        coach: "Something is wrong on the road. Tap “SOS · Report a problem”.",
        why: "The red button is always under the trip card while you have a trip.",
        screen: ({ state, next }) => (
          <PracticeScreen title="Driver">
            <Card className="space-y-4">
              <TripHeader state={state} />
            </Card>
            <SosButton active onPress={next} />
          </PracticeScreen>
        ),
      },
      {
        coach: "Pick what happened, for example “Bus breakdown”.",
        screen: pickScreen,
      },
      {
        coach: "What if it fails? The report was not sent. Tap “SOS · Report a problem” again.",
        why: "This happens with no network. If it keeps failing, call the transport office.",
        screen: ({ state, next }) => (
          <PracticeScreen title="Driver">
            <Alert tone="danger">Network error. The report was not sent.</Alert>
            <Card className="space-y-4">
              <TripHeader state={state} />
            </Card>
            <SosButton active onPress={next} />
          </PracticeScreen>
        ),
      },
      {
        coach: "Pick what happened again.",
        screen: pickScreen,
      },
      {
        coach: "Sent. This is what the transport office gets. Tap “Finish”.",
        why: "Location is sent only when the GPS has a fix.",
        screen: ({ state, next }) => (
          <PracticeScreen title="Driver">
            <Alert tone="success">Reported to the transport office.</Alert>
            <Card className="space-y-2">
              <h2 className="text-base font-semibold text-foreground">What the report contains</h2>
              <dl className="text-sm space-y-1.5">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Problem</dt>
                  <dd className="font-medium text-foreground text-right">{state.sos || "Not set"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Bus</dt>
                  <dd className="font-medium text-foreground text-right">{DEMO.bus.label}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Location</dt>
                  <dd className="font-medium text-foreground text-right">Your GPS position</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Reported by</dt>
                  <dd className="font-medium text-foreground text-right">{DEMO.driver.name}</dd>
                </div>
              </dl>
            </Card>
            <PracticeTarget>
              <Button block size="lg" onClick={next}>
                Finish
              </Button>
            </PracticeTarget>
          </PracticeScreen>
        ),
      },
    ];
  },
};

// ── 4. End the trip ──────────────────────────────────────────────────────────
const endTrip: PracticeScenario<DriveState> = {
  id: "driver-end",
  title: "End the trip",
  realHref: "/driver",
  initial: { status: "running", stopIdx: LAST, gps: true, sos: null },
  done: "That is how a trip ends. If you have another run today, it becomes your current trip.",
  steps: () => [
    {
      coach: `You reached ${STOPS[LAST].name}, the last stop. Tap “Got it”.`,
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <StopList state={state} />
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Got it
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “End trip”.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <RunningControls state={state} target="end" onPress={next} />
          </Card>
          <SharingPill />
        </PracticeScreen>
      ),
    },
    {
      coach: "Check the question, then tap “End trip” to confirm.",
      why: "Ending stops location sharing. Tap Cancel if you pressed it by mistake.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Driver">
          <Card role="dialog" aria-label="End this trip?" className="space-y-3">
            <h2 className="text-base font-semibold text-foreground">End this trip?</h2>
            <p className="text-sm text-muted-foreground">Bus location sharing stops and the trip is marked completed.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="lg">
                Cancel
              </Button>
              <PracticeTarget>
                <Button
                  variant="danger"
                  size="lg"
                  block
                  onClick={() => {
                    set({ status: "done" });
                    next();
                  }}
                >
                  End trip
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "The trip is completed and location sharing has stopped. Tap “Finish”.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Driver">
          <Card className="space-y-4">
            <TripHeader state={state} />
            <Alert tone="success" title="Trip completed" />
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

export const driverPractice: PracticeScenario<any>[] = [startTrip, arriveAtStop, sos, endTrip];
