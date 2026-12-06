"use client";
import React from "react";
import { AlertTriangle, Camera, CheckCircle2, Link2, Radio, RefreshCw, ShieldAlert, Video } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { Alert, Badge, Button, Card, CardHeader, Field, Select, Textarea, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario, PracticeStep } from "./types";

/** Practice scenarios for the transport-manager portal (docs/GUIDE_BRIEF.md "Practice mode"). Mock screens only. */

const CHANNELS = DEMO.recorder.channels;
type Health = "Signal" | "No signal";
const HEALTH: Record<string, Health> = { CH1: "Signal", CH2: "Signal", CH3: "No signal" };

/** Mock "Live camera" / snapshot viewer. Never a real camera or image. */
function MockViewer({ label, off }: { label: string; off?: boolean }) {
  return (
    <div className="rounded-2xl border border-border bg-black aspect-video w-full flex flex-col items-center justify-center gap-2 p-4 text-center text-white/80">
      {off ? <AlertTriangle aria-hidden className="w-6 h-6" /> : <Video aria-hidden className="w-6 h-6" />}
      <p className="text-sm font-semibold text-white">{label}</p>
      <p className="text-xs">Practice picture. No real camera.</p>
    </div>
  );
}

function finishStep<S>(coach: string, title: string, body: React.ReactNode, why?: string): PracticeStep<S> {
  return {
    coach,
    why,
    screen: ({ next }) => (
      <PracticeScreen title={title}>
        {body}
        <PracticeTarget>
          <Button block size="lg" onClick={next}>
            Finish
          </Button>
        </PracticeTarget>
      </PracticeScreen>
    ),
  };
}

/* ---------------------------------------------------------------- link a recorder */
type LinkState = { busPicked: string };
const linkRecorder: PracticeScenario<LinkState> = {
  id: "transport-manager-link-recorder",
  title: "Link a Lagaam recorder to a bus",
  realHref: "/transport-manager/buses",
  initial: { busPicked: "" },
  done: "The recorder is linked. On the real page the bus's GPS, alarms and cameras now update every minute.",
  steps: () => [
    {
      coach: "Tap “Show” on the Lagaam recorders card.",
      why: "The list comes from your Lagaam account. You link each recorder once.",
      screen: ({ next }) => (
        <PracticeScreen title="Bus monitor">
          <Card>
            <CardHeader
              icon={<Video className="w-5 h-5" />}
              title="Lagaam recorders"
              subtitle="Link each bus recorder once. GPS and alarms then update every minute."
              action={
                <PracticeTarget>
                  <Button variant="secondary" onClick={next}>
                    Show
                  </Button>
                </PracticeTarget>
              }
            />
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: `Choose “${DEMO.bus.label}” for this recorder.`,
      why: "“(suggested)” marks the bus whose plate matches the recorder name.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Bus monitor">
          <Card className="space-y-2">
            <p className="text-sm font-semibold text-foreground">Lagaam recorders</p>
            <div className="rounded-xl border border-border p-3 space-y-2 min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">{DEMO.recorder.plate}</p>
              <p className="text-xs font-mono text-muted-foreground truncate">
                {DEMO.recorder.deviceId} · {CHANNELS.length} cameras
              </p>
              <PracticeTarget>
                <Field label="Bus for this recorder">
                  <Select
                    value=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      set({ busPicked: e.target.value });
                      next();
                    }}
                  >
                    <option value="">Choose bus</option>
                    <option value={DEMO.bus.label}>{DEMO.bus.label} (suggested)</option>
                    <option value={DEMO.bus2.label}>{DEMO.bus2.label}</option>
                  </Select>
                </Field>
              </PracticeTarget>
              <Button disabled>
                <Link2 aria-hidden className="w-4 h-4" /> Link
              </Button>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Link”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Bus monitor">
          <Card className="space-y-2">
            <p className="text-sm font-semibold text-foreground">Lagaam recorders</p>
            <div className="rounded-xl border border-border p-3 space-y-2 min-w-0">
              <p className="text-sm font-semibold text-foreground truncate">{DEMO.recorder.plate}</p>
              <p className="text-xs font-mono text-muted-foreground truncate">
                {DEMO.recorder.deviceId} · {CHANNELS.length} cameras
              </p>
              <p className="text-sm text-foreground">Bus: {state.busPicked}</p>
              <PracticeTarget className="inline-block">
                <Button onClick={next}>
                  <Link2 aria-hidden className="w-4 h-4" /> Link
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "The recorder is linked. Tap “Finish”.",
      why: "To change it later, open the bus and tap “Settings” on the Overview tab.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Bus monitor">
          <Card className="space-y-2">
            <div className="rounded-xl border border-border p-3 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground truncate">{DEMO.recorder.plate}</p>
                <p className="text-xs font-mono text-muted-foreground truncate">{DEMO.recorder.deviceId}</p>
              </div>
              <Badge tone="green" dot>
                Linked to {state.busPicked}
              </Badge>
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

/* ---------------------------------------------------------------- camera health */
type HealthState = { wrongPick: boolean; refreshed: boolean };
function CameraList({ onPick, refreshed }: { onPick?: (id: string) => void; refreshed?: boolean }) {
  return (
    <ul className="space-y-2">
      {CHANNELS.map((ch) => {
        const h = HEALTH[ch.id];
        const row = (
          <>
            <span className="text-sm text-foreground min-w-0 truncate">
              {ch.id} · {ch.name}
            </span>
            <span className="flex items-center gap-1 shrink-0">
              <Badge tone={h === "Signal" ? "green" : "red"}>{h}</Badge>
              {ch.id === "CH2" && <Badge tone="amber">Not recording</Badge>}
            </span>
          </>
        );
        return (
          <li key={ch.id}>
            {onPick ? (
              <button
                type="button"
                onClick={() => onPick(ch.id)}
                className="w-full min-h-11 flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {row}
              </button>
            ) : (
              <div className="min-h-11 flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">{row}</div>
            )}
          </li>
        );
      })}
      <li className="text-xs text-muted-foreground">{refreshed ? "Checked just now" : "Checked 4 min ago"}</li>
    </ul>
  );
}

const cameraHealth: PracticeScenario<HealthState> = {
  id: "transport-manager-camera-health",
  title: "Check a bus's cameras",
  realHref: "/transport-manager/buses",
  initial: { wrongPick: false, refreshed: false },
  done: "You can now read camera health. On a real bus, report “No signal” cameras to the workshop.",
  steps: () => [
    {
      coach: `Tap “${DEMO.bus.label}” in the list.`,
      screen: ({ next }) => (
        <PracticeScreen title="Bus monitor">
          <PracticeTarget>
            <button
              type="button"
              onClick={next}
              className="w-full text-left rounded-2xl border border-border bg-card p-4 space-y-2 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p className="text-base font-semibold text-foreground">{DEMO.bus.label}</p>
              <p className="text-xs text-muted-foreground">Route: {DEMO.route.name}</p>
              <span className="flex flex-wrap gap-1">
                <Badge tone="green">Recorder {DEMO.recorder.deviceId}</Badge>
                <Badge>No GPS</Badge>
              </span>
            </button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Find the camera that says “No signal” and tap it.",
      why: "“Signal” means the camera sends a picture. “Not recording” means it is not saving video.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <p className="text-xs font-medium text-muted-foreground">Overview · Live camera · Alerts · Recordings · Roster</p>
          <Card className="space-y-2">
            <p className="text-sm font-semibold text-foreground">Cameras (from the recorder)</p>
            <PracticeTarget>
              <CameraList
                onPick={(id) => {
                  if (HEALTH[id] === "No signal") {
                    set({ wrongPick: false });
                    next();
                  } else set({ wrongPick: true });
                }}
              />
            </PracticeTarget>
            {state.wrongPick && (
              <Alert tone="warning" title="That camera has a signal">
                Look for the red “No signal” label.
              </Alert>
            )}
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Refresh” to ask the recorder again.",
      why: "Health is checked every few minutes. Refresh checks now.",
      screen: ({ next, set }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <Alert tone="danger" title="CH3 reports no camera signal">
            Pick another camera, or connect a camera to CH3 on the recorder.
          </Alert>
          <PracticeTarget>
            <Button
              variant="secondary"
              block
              onClick={() => {
                set({ refreshed: true });
                next();
              }}
            >
              <RefreshCw aria-hidden className="w-4 h-4" /> Refresh
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    finishStep<HealthState>(
      "Still no signal on CH3. Tap “Finish”.",
      DEMO.bus.label,
      <Card className="space-y-2">
        <p className="text-sm font-semibold text-foreground">Cameras (from the recorder)</p>
        <CameraList refreshed />
      </Card>,
      "A camera that stays on “No signal” usually has a loose cable."
    ),
  ],
};

/* ---------------------------------------------------------------- snapshot and live view */
type LiveState = { ch: string; snap: boolean; live: boolean };
function ChannelPicker({ active, onPick }: { active: string; onPick?: (id: string) => void }) {
  return (
    <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Cameras">
      {CHANNELS.map((ch) => (
        <button
          key={ch.id}
          type="button"
          aria-pressed={active === ch.id}
          onClick={() => onPick?.(ch.id)}
          className={cn(
            "shrink-0 min-h-11 px-3 py-2 rounded-xl border text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            active === ch.id ? "bg-primary text-primary-foreground border-primary" : "bg-card border-border text-foreground"
          )}
        >
          <span className="block font-semibold">{ch.id}</span>
          <span className="block text-xs">{HEALTH[ch.id]}</span>
        </button>
      ))}
    </div>
  );
}

const liveView: PracticeScenario<LiveState> = {
  id: "transport-manager-live-view",
  title: "Take a snapshot and start live view",
  realHref: "/transport-manager/buses",
  initial: { ch: "CH1", snap: false, live: false },
  done: "That is how you look inside a bus. Real live video works only while the bus is switched on.",
  steps: () => [
    {
      coach: "Tap the “Live camera” tab.",
      screen: ({ next }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" disabled>
              Overview
            </Button>
            <PracticeTarget className="inline-block">
              <Button variant="secondary" size="sm" onClick={next}>
                Live camera
              </Button>
            </PracticeTarget>
            <Button variant="secondary" size="sm" disabled>
              Recordings
            </Button>
          </div>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Take snapshot”.",
      why: "A snapshot is one picture. It uses little data and is not stored.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <ChannelPicker active={state.ch} />
          <MockViewer label={`Live view of ${state.ch} is off`} />
          <Card>
            <CardHeader
              icon={<Camera className="w-5 h-5" />}
              title={`Snapshot · ${state.ch}`}
              subtitle="One 1024×768 picture from the recorder. Not stored."
              action={
                <PracticeTarget>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      set({ snap: true });
                      next();
                    }}
                  >
                    <Camera aria-hidden className="w-4 h-4" /> Take snapshot
                  </Button>
                </PracticeTarget>
              }
            />
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Now tap “Start live view”.",
      why: "Live video uses the bus's 4G data, so it starts only when you press Start.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <ChannelPicker active={state.ch} />
          <MockViewer label={`Snapshot · ${state.ch}`} />
          <PracticeTarget>
            <Button
              block
              onClick={() => {
                set({ live: true });
                next();
              }}
            >
              <Radio aria-hidden className="w-4 h-4" /> Start live view
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Live view is on. Now tap CH3 to see a broken camera.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={DEMO.bus.label}>
          <PracticeTarget>
            <ChannelPicker
              active={state.ch}
              onPick={(id) => {
                set({ ch: id });
                if (id === "CH3") next();
              }}
            />
          </PracticeTarget>
          <MockViewer label={`Live · ${state.ch}`} />
        </PracticeScreen>
      ),
    },
    finishStep<LiveState>(
      "CH3 has no picture, so there is nothing to start. Tap “Finish”.",
      DEMO.bus.label,
      <>
        <ChannelPicker active="CH3" />
        <MockViewer off label="CH3 reports no camera signal" />
      </>,
      "Pick another camera, or ask the workshop to connect the camera on CH3."
    ),
  ],
};

/* ---------------------------------------------------------------- security incident */
type IncState = { status: "Open" | "Acknowledged" | "Resolved"; notes: string; falseAlert: boolean };
function IncidentCard({ state, actions }: { state: IncState; actions?: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap gap-1">
        <Badge tone="red">Critical</Badge>
        <Badge>{DEMO.incident.type}</Badge>
        <Badge tone={state.status === "Open" ? "red" : state.status === "Acknowledged" ? "amber" : "green"}>{state.status}</Badge>
      </div>
      <p className="text-sm font-semibold text-foreground">
        {DEMO.bus.label} · {DEMO.stops[0].name}
      </p>
      <p className="text-xs text-muted-foreground">Same person seen 2 times · last at {DEMO.stops[0].time}</p>
      {state.status === "Resolved" && <p className="text-xs text-muted-foreground">Resolution notes: {state.notes || "Resolved by Transport Manager"}</p>}
      {actions}
    </Card>
  );
}

const securityIncident: PracticeScenario<IncState> = {
  id: "transport-manager-security-incident",
  title: "Handle a security alert",
  realHref: "/transport-manager/security",
  initial: { status: "Open", notes: "", falseAlert: false },
  done: "The alert is closed with a note. Real alerts come from the door cameras and update live.",
  steps: () => [
    {
      coach: "An alert banner appears on every page. Tap “Open security”.",
      screen: ({ next }) => (
        <PracticeScreen title="Transport manager">
          <div className="rounded-xl border border-danger/40 bg-danger-soft p-3 space-y-2">
            <p className="text-sm font-semibold text-danger flex items-center gap-2">
              <ShieldAlert aria-hidden className="w-4 h-4" /> Critical alert
            </p>
            <p className="text-sm text-foreground">
              {DEMO.incident.type} · {DEMO.bus.label}
            </p>
            <p className="text-xs text-muted-foreground">Seen at {DEMO.stops[0].name}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" disabled>
                Acknowledge
              </Button>
              <PracticeTarget className="inline-block">
                <Button size="sm" onClick={next}>
                  Open security
                </Button>
              </PracticeTarget>
            </div>
          </div>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Acknowledge” so others know you are on it.",
      why: "The banner stops for others once the alert is acknowledged.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Security">
          <IncidentCard
            state={state}
            actions={
              <div className="flex flex-wrap gap-2">
                <PracticeTarget className="inline-block">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      set({ status: "Acknowledged" });
                      next();
                    }}
                  >
                    Acknowledge
                  </Button>
                </PracticeTarget>
                <Button variant="secondary" disabled>
                  Resolve
                </Button>
              </div>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "You checked with the crew. Tap “Resolve”.",
      why: "Call the driver or conductor first. They can check the person's ID card.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Security">
          <IncidentCard
            state={state}
            actions={
              <PracticeTarget className="inline-block">
                <Button variant="secondary" onClick={next}>
                  Resolve
                </Button>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Write what happened, then tap “Resolve and close”.",
      why: "Tick “False alert” only if it was an enrolled rider the camera did not recognise.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Resolve incident">
          <p className="text-sm text-muted-foreground">
            {DEMO.bus.label} at {DEMO.stops[0].name}.
          </p>
          <Field label="What happened" hint="For example: driver checked the student's ID card; guest faculty; person asked to leave.">
            <Textarea rows={3} value={state.notes} onChange={(e) => set({ notes: e.target.value })} />
          </Field>
          <label className="flex items-start gap-3 p-3 min-h-11 rounded-xl border border-border text-sm text-foreground cursor-pointer">
            <input type="checkbox" checked={state.falseAlert} onChange={(e) => set({ falseAlert: e.target.checked })} className="mt-0.5 w-5 h-5 shrink-0 accent-primary" />
            <span className="font-semibold">False alert</span>
          </label>
          <PracticeTarget>
            <Button
              variant="success"
              block
              onClick={() => {
                set({ status: "Resolved" });
                next();
              }}
            >
              Resolve and close
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The alert is resolved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Security">
          <IncidentCard state={state} />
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

/* ---------------------------------------------------------------- assign crew */
type CrewState = { driver: string; conductor: string; sameError: boolean; applyToday: boolean };
const assignCrew: PracticeScenario<CrewState> = {
  id: "transport-manager-assign-crew",
  title: "Assign a driver and conductor",
  realHref: "/transport-manager/crew",
  initial: { driver: "", conductor: "", sameError: false, applyToday: false },
  done: "The bus has its crew. Every run of this bus now uses them.",
  steps: () => [
    {
      coach: `Tap “${DEMO.bus.label}”. It has no crew yet.`,
      screen: ({ next }) => (
        <PracticeScreen title="Bus crew">
          <p className="text-xs font-medium text-muted-foreground">All · Missing crew · Fully crewed</p>
          <PracticeTarget>
            <button
              type="button"
              onClick={next}
              className="w-full text-left rounded-2xl border border-border bg-card p-4 space-y-1 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-base font-semibold text-foreground">{DEMO.bus.label}</span>
                <Badge tone="red">No crew</Badge>
              </span>
              <span className="block text-sm text-muted-foreground">Driver: Not assigned</span>
              <span className="block text-sm text-muted-foreground">Conductor: Not assigned</span>
            </button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: `Choose “${DEMO.driver.name}” as the driver.`,
      screen: ({ next, set }) => (
        <PracticeScreen title={`${DEMO.bus.label}: crew`}>
          <PracticeTarget>
            <Field label="Driver">
              <Select
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  set({ driver: e.target.value });
                  next();
                }}
              >
                <option value="">Not assigned</option>
                <option value={DEMO.driver.name}>{DEMO.driver.name}</option>
                <option value={DEMO.driver2.name}>{DEMO.driver2.name}</option>
              </Select>
            </Field>
          </PracticeTarget>
          <Field label="Conductor">
            <Select value="" disabled onChange={() => {}}>
              <option value="">Not assigned</option>
            </Select>
          </Field>
        </PracticeScreen>
      ),
    },
    {
      coach: `Choose “${DEMO.conductor.name}” as the conductor.`,
      why: "One person cannot be both driver and conductor. Try it: the app stops you.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={`${DEMO.bus.label}: crew`}>
          <p className="text-sm text-foreground">Driver: {state.driver}</p>
          <PracticeTarget>
            <Field label="Conductor" error={state.sameError ? "Choose a different person" : null}>
              <Select
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) return;
                  if (v === state.driver) return set({ sameError: true });
                  set({ conductor: v, sameError: false });
                  next();
                }}
              >
                <option value="">Not assigned</option>
                <option value={DEMO.driver.name}>{DEMO.driver.name}</option>
                <option value={DEMO.conductor.name}>{DEMO.conductor.name}</option>
              </Select>
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tick “Also change today's runs”.",
      why: "Without it, the change starts from tomorrow. Runs already under way keep their crew.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={`${DEMO.bus.label}: crew`}>
          <p className="text-sm text-foreground">
            Driver: {state.driver} · Conductor: {state.conductor}
          </p>
          <PracticeTarget>
            <label className="flex items-start gap-3 p-3 min-h-11 rounded-xl border border-border cursor-pointer">
              <input
                type="checkbox"
                checked={state.applyToday}
                onChange={() => {
                  set({ applyToday: true });
                  next();
                }}
                className="mt-0.5 w-5 h-5 accent-primary shrink-0"
              />
              <span className="text-sm">
                <span className="font-semibold text-foreground">Also change today&apos;s runs</span>
                <span className="block text-xs text-muted-foreground">Runs already under way are not changed.</span>
              </span>
            </label>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Read “What else changes”, then tap “Save crew”.",
      why: "Moving someone leaves a gap on their old bus. Fill it next.",
      screen: ({ next, state }) => (
        <PracticeScreen title={`${DEMO.bus.label}: crew`}>
          <Alert tone="warning" title="What else changes">
            {state.conductor} moves from {DEMO.bus2.label} to {DEMO.bus.label}. {DEMO.bus2.label} will need a new conductor.
          </Alert>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled>
              Cancel
            </Button>
            <PracticeTarget>
              <Button block onClick={next}>
                Save crew
              </Button>
            </PracticeTarget>
          </div>
        </PracticeScreen>
      ),
    },
    {
      coach: "Saved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Bus crew">
          <Alert tone="success" title={`Saved ${DEMO.bus.label}.`} />
          <Card className="space-y-1">
            <span className="flex items-center justify-between gap-2">
              <span className="text-base font-semibold text-foreground">{DEMO.bus.label}</span>
              <Badge tone="green">
                <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> Crewed
              </Badge>
            </span>
            <p className="text-sm text-muted-foreground">Driver: {state.driver}</p>
            <p className="text-sm text-muted-foreground">Conductor: {state.conductor}</p>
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

export const transportManagerPractice: PracticeScenario<any>[] = [linkRecorder, cameraHealth, liveView, securityIncident, assignCrew];
