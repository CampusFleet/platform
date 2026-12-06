"use client";

import React from "react";
import { ArrowRight, BusFront, Check, CheckCircle2, Clock, MapPin, MinusCircle, ShieldCheck, X, XCircle } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { Alert, Badge, Button, Card, CardHeader, Field, Input, Select, Stat, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario } from "./types";

/** Practice scenarios for the teacher portal (docs/GUIDE_BRIEF.md "Practice mode"). Mock screens only: no fetch, store or router. */

/* ── Shared mock pieces (look like TeacherHubDashboard, Segmented and the day card) ── */

type HubModule = "attendance" | "timetable" | "gate";

const HUB: { key: HubModule; title: string; description: string; icon: typeof Clock; badge: string }[] = [
  { key: "attendance", title: "Attendance and arrivals", description: "See which students in your classes boarded a bus today.", icon: CheckCircle2, badge: "2 boarded today" },
  { key: "timetable", title: "Class timetable", description: "Set the weekly arrival and departure shift for each class.", icon: Clock, badge: "1 class" },
  { key: "gate", title: "Gate passes", description: "Approve or reject early-leave requests from your students.", icon: ShieldCheck, badge: "1 waiting" },
];

function HubMock({ target, onOpen }: { target: HubModule; onOpen: () => void }) {
  return (
    <PracticeScreen title="Teacher desk">
      <p className="text-sm text-muted-foreground">Attendance, timetable, gate passes and your own commute.</p>
      {HUB.map((m) => {
        const Icon = m.icon;
        const on = m.key === target;
        return (
          <PracticeTarget key={m.key} active={on}>
            <button
              type="button"
              onClick={on ? onOpen : undefined}
              className="w-full text-left flex flex-col gap-2 p-4 bg-card border border-border hover:bg-subtle transition-colors rounded-2xl shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex items-center justify-between">
                <span aria-hidden className="w-10 h-10 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </span>
                <ArrowRight aria-hidden className="w-4 h-4 text-muted-foreground" />
              </span>
              <span className="text-base font-semibold text-foreground">{m.title}</span>
              <span className="text-sm text-muted-foreground">{m.description}</span>
              <span>
                <Badge>{m.badge}</Badge>
              </span>
            </button>
          </PracticeTarget>
        );
      })}
    </PracticeScreen>
  );
}

/** Looks like the kit Segmented pills; only the targeted pill does anything. */
function Pills({ options, value, target, onPick }: { options: { value: string; label: string }[]; value: string; target?: string; onPick?: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist">
      {options.map((o) => {
        const selected = o.value === value;
        const pill = (
          <button
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={o.value === target ? () => onPick?.(o.value) : undefined}
            className={cn(
              "h-10 px-3.5 rounded-xl text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground"
            )}
          >
            {o.label}
          </button>
        );
        return o.value === target ? (
          <PracticeTarget key={o.value} className="rounded-xl">
            {pill}
          </PracticeTarget>
        ) : (
          <React.Fragment key={o.value}>{pill}</React.Fragment>
        );
      })}
    </div>
  );
}

/* ── See who boarded (TeacherAttendanceView) ── */

type AttState = { filter: "ALL" | "ABSENT"; refreshed: boolean };

function AttendanceMock({ state, children }: { state: AttState; children?: React.ReactNode }) {
  // Riders 1–2 boarded; after "Refresh" rider 3 has boarded too.
  const boardedIds = state.refreshed ? ["r1", "r2", "r3"] : ["r1", "r2"];
  const total = DEMO.riders.length;
  const present = boardedIds.length;
  const rows = DEMO.riders.filter((r) => state.filter === "ALL" || !boardedIds.includes(r.id));
  return (
    <PracticeScreen title="Attendance and arrivals">
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Students" value={total} />
        <Stat label="Boarded" value={present} />
        <Stat label="Not boarded" value={total - present} />
      </div>
      {children}
      <Card className="p-0 overflow-hidden">
        <ul className="divide-y divide-border">
          {rows.map((r) => {
            const boarded = boardedIds.includes(r.id);
            return (
              <li key={r.id} className="p-3 flex items-start justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-foreground truncate">{r.name}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {DEMO.class.name} · {r.stop}
                  </p>
                </div>
                {boarded ? (
                  <Badge tone="green">
                    <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> Boarded
                  </Badge>
                ) : (
                  <Badge>
                    <XCircle aria-hidden className="w-3.5 h-3.5" /> Not boarded
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
      </Card>
    </PracticeScreen>
  );
}

const pillsFor = (state: AttState) => {
  const present = state.refreshed ? 3 : 2;
  const total = DEMO.riders.length;
  return [
    { value: "ALL", label: `All (${total})` },
    { value: "PRESENT", label: `Boarded (${present})` },
    { value: "ABSENT", label: `Not boarded (${total - present})` },
  ];
};

const seeAttendance: PracticeScenario<AttState> = {
  id: "teacher-attendance",
  title: "See who boarded today",
  realHref: "/teacher/attendance",
  initial: { filter: "ALL", refreshed: false },
  done: "That is the arrivals list. On a real day it shows the students in your classes and today's buses.",
  steps: () => [
    {
      coach: "On Teacher desk, tap “Attendance and arrivals”.",
      screen: ({ next }) => <HubMock target="attendance" onOpen={next} />,
    },
    {
      coach: "Tap “Not boarded (2)” to see who has not checked in on a bus.",
      why: "Students show as boarded once the bus checks them in.",
      screen: ({ next, set, state }) => (
        <AttendanceMock state={state}>
          <Pills
            options={pillsFor(state)}
            value={state.filter}
            target="ABSENT"
            onPick={() => {
              set({ filter: "ABSENT" });
              next();
            }}
          />
        </AttendanceMock>
      ),
    },
    {
      coach: "Buses still arriving? Tap “Refresh”.",
      screen: ({ next, set, state }) => (
        <AttendanceMock state={state}>
          <div className="flex items-center justify-between gap-2">
            <Pills options={pillsFor(state)} value={state.filter} />
          </div>
          <PracticeTarget>
            <Button
              variant="secondary"
              block
              onClick={() => {
                set({ refreshed: true });
                next();
              }}
            >
              Refresh
            </Button>
          </PracticeTarget>
        </AttendanceMock>
      ),
    },
    {
      coach: `${DEMO.riders[2].name} has boarded now. One student is left. Tap “Finish”.`,
      why: "You can also search by student, bus or stop.",
      screen: ({ next, state }) => (
        <AttendanceMock state={state}>
          <Pills options={pillsFor(state)} value={state.filter} />
          <PracticeTarget>
            <Button block size="lg" onClick={next}>
              Finish
            </Button>
          </PracticeTarget>
        </AttendanceMock>
      ),
    },
  ],
};

/* ── Answer a gate pass (TeacherGatePassesView) ── */

type GateState = { note: string; approved: boolean; filter: "PENDING" | "APPROVED" };

const student = DEMO.riders[0];

function GateCard({ state, set, onApprove }: { state: GateState; set?: (p: Partial<GateState>) => void; onApprove?: () => void }) {
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{student.name}</p>
          <p className="text-xs text-muted-foreground truncate">{DEMO.class.name}</p>
        </div>
        <Badge tone={state.approved ? "green" : "amber"}>
          {state.approved ? <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> : <Clock aria-hidden className="w-3.5 h-3.5" />}
          {state.approved ? "Approved" : "Waiting"}
        </Badge>
      </div>
      <div className="flex items-center gap-2 text-sm text-foreground min-w-0">
        <BusFront aria-hidden className="w-4 h-4 shrink-0 text-primary" />
        <span className="truncate">
          Wants: {DEMO.earlyShift.name}, {DEMO.earlyShift.departs}
          {state.approved ? ` · booked on ${DEMO.bus.label}` : ""}
        </span>
      </div>
      <p className="p-3 rounded-xl bg-subtle text-sm break-words">{DEMO.reason}</p>
      {state.approved && state.note && <p className="text-xs text-muted-foreground break-words">Your note: {state.note}</p>}
      {!state.approved && (
        <div className="space-y-2">
          <Field label="Note for the student (optional)">
            <Input type="text" autoComplete="off" value={state.note} onChange={(e) => set?.({ note: e.target.value })} maxLength={300} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <PracticeTarget active={Boolean(onApprove)}>
              <Button variant="success" block onClick={onApprove}>
                <Check aria-hidden className="w-4 h-4" /> Approve
              </Button>
            </PracticeTarget>
            <Button variant="secondary">
              <X aria-hidden className="w-4 h-4" /> Don&apos;t approve
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

const gatePills = (state: GateState) => [
  { value: "PENDING", label: `Waiting (${state.approved ? 0 : 1})` },
  { value: "APPROVED", label: `Approved (${state.approved ? 1 : 0})` },
];

const answerGatePass: PracticeScenario<GateState> = {
  id: "teacher-gate-pass",
  title: "Answer a gate pass",
  realHref: "/teacher/gate-passes",
  initial: { note: "", approved: false, filter: "PENDING" },
  done: "That is how gate passes work. “Don't approve” keeps the student's usual bus home, and they are told.",
  steps: () => [
    {
      coach: "On Teacher desk, tap “Gate passes”.",
      screen: ({ next }) => <HubMock target="gate" onOpen={next} />,
    },
    {
      coach: "Read the bus they want and the reason. Add a note if you like, then tap “Approve”.",
      why: "Approving books them on the bus they picked and frees their usual seat.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Gate passes">
          <Pills options={gatePills(state)} value={state.filter} />
          <GateCard
            state={state}
            set={set}
            onApprove={() => {
              set({ approved: true });
              next();
            }}
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Done. Tap “Approved (1)” to see it.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Gate passes">
          <Alert tone="success">{student.name} is booked on the earlier bus and has been told.</Alert>
          <Pills
            options={gatePills(state)}
            value={state.filter}
            target="APPROVED"
            onPick={() => {
              set({ filter: "APPROVED" });
              next();
            }}
          />
          <Card>
            <p className="text-sm font-semibold text-foreground">Nothing waiting</p>
            <p className="text-sm text-muted-foreground">New leave-early requests from your classes show up here.</p>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Here is the approved request. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Gate passes">
          <Pills options={gatePills(state)} value={state.filter} />
          <GateCard state={state} />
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

/* ── Class timetable (TeacherScheduleShiftView + TeacherScheduleDayCard) ── */

type TimetableState = { classPicked: boolean; satOff: boolean; saved: boolean };

function ClassCard({ selected, onPick }: { selected: boolean; onPick?: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={cn(
        "w-full text-left p-4 rounded-2xl border bg-card transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-primary ring-1 ring-primary/30" : "border-border hover:bg-subtle"
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0">
          <Badge tone="blue">Section {DEMO.class.section}</Badge>
          <span className="block mt-1 text-sm font-semibold text-foreground truncate">{DEMO.class.name}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-base font-semibold tabular-nums text-foreground">{DEMO.riders.length}</span>
          <span className="block text-xs text-muted-foreground">students</span>
        </span>
      </span>
      <span className="mt-3 pt-3 border-t border-border flex items-center justify-end text-xs">
        {selected ? (
          <span className="text-primary font-semibold flex items-center gap-1">
            <Check aria-hidden className="w-4 h-4" /> Selected
          </span>
        ) : (
          <span className="text-muted-foreground">Edit</span>
        )}
      </span>
    </button>
  );
}

function SaturdayCard({ off, onToggle }: { off: boolean; onToggle?: () => void }) {
  return (
    <div className={cn("p-4 rounded-2xl border border-border bg-card space-y-3", off && "bg-subtle")}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-foreground">Saturday</h3>
          <p className={cn("flex items-center gap-1 text-xs font-medium", off ? "text-muted-foreground" : "text-success")}>
            {off ? <MinusCircle aria-hidden className="w-4 h-4" /> : <CheckCircle2 aria-hidden className="w-4 h-4" />}
            {off ? "Day off" : "Classes on"}
          </p>
        </div>
        <PracticeTarget active={Boolean(onToggle)}>
          <Button variant="secondary" aria-pressed={!off} onClick={onToggle}>
            {off ? "Turn on" : "Mark day off"}
          </Button>
        </PracticeTarget>
      </div>
      {off ? (
        <p className="p-3 rounded-xl bg-card border border-border text-sm text-muted-foreground">
          No bus needed on Saturday. Student passes for this class are off that day.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2 text-sm">
          <p className="min-w-0 truncate">
            <span className="text-xs font-medium text-muted-foreground">Bus to campus: </span>
            {DEMO.shift.name}
          </p>
          <p className="min-w-0 truncate">
            <span className="text-xs font-medium text-muted-foreground">Bus home: </span>
            {DEMO.homeShift.name}
          </p>
        </div>
      )}
    </div>
  );
}

const setTimetable: PracticeScenario<TimetableState> = {
  id: "teacher-timetable",
  title: "Set your class timetable",
  realHref: "/teacher/schedule",
  initial: { classPicked: false, satOff: false, saved: false },
  done: "That is how the timetable works. You can also set the bus to campus and bus home for each day.",
  steps: () => [
    {
      coach: "On Teacher desk, tap “Class timetable”.",
      screen: ({ next }) => <HubMock target="timetable" onOpen={next} />,
    },
    {
      coach: `Tap your class, “${DEMO.class.name}”.`,
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Class timetable">
          <h2 className="text-base font-semibold text-foreground">Your classes (1)</h2>
          <PracticeTarget>
            <ClassCard
              selected={state.classPicked}
              onPick={() => {
                set({ classPicked: true });
                next();
              }}
            />
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "No classes on Saturday? Tap “Mark day off”.",
      why: "Student passes for this class are off on a day off.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Class timetable">
          <h2 className="text-base font-semibold text-foreground">Week for {DEMO.class.name}</h2>
          <SaturdayCard
            off={state.satOff}
            onToggle={() => {
              set({ satOff: true });
              next();
            }}
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Save timetable”.",
      why: "Saving updates student passes and the crew's passenger lists.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Class timetable">
          <h2 className="text-base font-semibold text-foreground">Week for {DEMO.class.name}</h2>
          <SaturdayCard off={state.satOff} />
          <PracticeTarget>
            <Button
              block
              size="lg"
              onClick={() => {
                set({ saved: true });
                next();
              }}
            >
              <Check aria-hidden className="w-4 h-4" /> Save timetable
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Saved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Class timetable">
          <Alert tone="success">Timetable saved for 1 class.</Alert>
          <SaturdayCard off={state.satOff} />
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

/* ── Your own bus (Settings → TeacherBusSettings) ── */

type BusState = { route: string; stop: string; morning: string; saved: boolean };

function BusSettingsMock({ state, set, field, onDone }: { state: BusState; set?: (p: Partial<BusState>) => void; field?: "route" | "stop" | "morning"; onDone?: () => void }) {
  const pick = (k: "route" | "stop" | "morning") => (e: React.ChangeEvent<HTMLSelectElement>) => {
    set?.({ [k]: e.target.value } as Partial<BusState>);
    if (e.target.value && field === k) onDone?.();
  };
  const wrap = (k: "route" | "stop" | "morning", node: React.ReactNode) => <PracticeTarget active={field === k}>{node}</PracticeTarget>;
  return (
    <Card>
      <CardHeader icon={<BusFront className="w-5 h-5" />} title="My bus" subtitle="Teachers get the front seats on the bus." />
      <div className="space-y-3">
        {wrap(
          "route",
          <Field label="Route">
            <Select value={state.route} disabled={field !== "route"} onChange={pick("route")}>
              <option value="">Choose route</option>
              <option value="practice">{DEMO.route.name}</option>
            </Select>
          </Field>
        )}
        {wrap(
          "stop",
          <Field label="Pickup stop">
            <Select value={state.stop} disabled={field !== "stop"} onChange={pick("stop")}>
              <option value="">Choose stop</option>
              {DEMO.stops.slice(0, 3).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {wrap(
          "morning",
          <Field label="Morning bus (to campus)">
            <Select value={state.morning} disabled={field !== "morning"} onChange={pick("morning")}>
              <option value="">I don&apos;t take it</option>
              <option value="am">
                {DEMO.shift.start} · {DEMO.shift.name}
              </option>
            </Select>
          </Field>
        )}
        <div className="flex flex-wrap gap-2" aria-label="Days">
          {["MON", "TUE", "WED", "THU", "FRI"].map((d) => (
            <span key={d} className="h-11 min-w-11 px-3 rounded-xl text-sm font-semibold border bg-primary text-primary-foreground border-primary inline-flex items-center">
              {d}
            </span>
          ))}
        </div>
      </div>
    </Card>
  );
}

const setMyBus: PracticeScenario<BusState> = {
  id: "teacher-my-bus",
  title: "Set up your own bus",
  realHref: "/teacher/settings",
  initial: { route: "", stop: "", morning: "", saved: false },
  done: "That is how you set your bus. My commute shows it once the boarding chart adds you.",
  steps: () => [
    {
      coach: `In Settings, under “My bus”, choose “${DEMO.route.name}” as your route.`,
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <BusSettingsMock state={state} set={set} field="route" onDone={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: "Choose your pickup stop.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <BusSettingsMock state={state} set={set} field="stop" onDone={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: "Choose your morning bus to campus.",
      why: "Pick “I don't take it” for a bus you never ride. You need at least one bus.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <BusSettingsMock state={state} set={set} field="morning" onDone={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: "Days you ride are ticked. Tap “Save bus settings”.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Settings">
          <BusSettingsMock state={state} />
          <PracticeTarget>
            <Button
              block
              onClick={() => {
                set({ saved: true });
                next();
              }}
            >
              Save bus settings
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Saved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Settings">
          <BusSettingsMock state={state} />
          <Alert tone="success">Saved. You are added to the bus from the next boarding chart (within 5 minutes).</Alert>
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <MapPin aria-hidden className="w-4 h-4 shrink-0" /> {DEMO.stops.find((s) => s.id === state.stop)?.name ?? "Stop not set"}
          </p>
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

export const teacherPractice: PracticeScenario<any>[] = [seeAttendance, answerGatePass, setTimetable, setMyBus];
