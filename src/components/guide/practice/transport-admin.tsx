"use client";
import React from "react";
import { ArrowDown, ArrowUp, Check, MapPin, Plus, Save } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { boardingWays, joinWays } from "@/lib/attendance";
import type { ValidationLocksConfig } from "@/lib/types";
import { Alert, Badge, Button, Card, Field, Input, Select, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario } from "./types";

/** Practice scenarios for the transport-admin portal (docs/GUIDE_BRIEF.md "Practice mode"). Mock screens only. */

const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

function FinishButton({ next }: { next: () => void }) {
  return (
    <PracticeTarget>
      <Button block size="lg" onClick={next}>
        Finish
      </Button>
    </PracticeTarget>
  );
}

/** Read-only mock of a form field (practice values are fixed). */
function MockField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1.5 min-w-0">
      <p className="text-xs font-medium text-foreground">{label}</p>
      <p className="h-11 px-3.5 flex items-center rounded-xl border border-border bg-subtle text-sm text-foreground truncate">{value}</p>
    </div>
  );
}

/* ---------------------------------------------------------------- add a bus */
type BusState = { preset: string; bench: boolean };
const PRESETS = [
  { label: "2x2 standard", seats: 4 },
  { label: "3x2 high capacity", seats: 5 },
  { label: "1x2 shuttle", seats: 3 },
];
const ROWS = 8;
const totalSeats = (s: BusState) => ROWS * (PRESETS.find((p) => p.label === s.preset)?.seats ?? 4) + (s.bench ? 1 : 0);

function SeatLayout({ state, onPreset, onBench }: { state: BusState; onPreset?: (p: string) => void; onBench?: () => void }) {
  return (
    <div className="p-3 rounded-xl bg-subtle border border-border space-y-3">
      <p className="text-sm font-semibold text-foreground">Seat layout</p>
      <MockField label="Rows" value={String(ROWS)} />
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-foreground">Presets</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              aria-pressed={state.preset === p.label}
              onClick={() => onPreset?.(p.label)}
              className={cn(
                "h-11 px-3 rounded-xl text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                state.preset === p.label ? "bg-primary text-primary-foreground" : "bg-card border border-border text-foreground"
              )}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>
      <label className="flex items-start gap-3 min-h-11 py-2 text-sm text-foreground cursor-pointer">
        <input type="checkbox" checked={state.bench} onChange={() => onBench?.()} className="mt-0.5 w-5 h-5 rounded accent-primary" />
        <span>Continuous rear bench (adds 1 middle seat across the aisle in the back row)</span>
      </label>
      <MockField label="Total seats" value={String(totalSeats(state))} />
    </div>
  );
}

const addBus: PracticeScenario<BusState> = {
  id: "transport-admin-add-bus",
  title: "Add a bus and its seat layout",
  realHref: "/transport-admin/buses",
  initial: { preset: "", bench: false },
  done: "The bus is in the fleet. On the real page, put it on a route next with “Allocate”.",
  steps: () => [
    {
      coach: "Tap “Add bus”.",
      screen: ({ next }) => (
        <PracticeScreen title="Bus fleet">
          <p className="text-sm text-muted-foreground">Add buses, set seat layouts and allocate buses to routes.</p>
          <PracticeTarget>
            <Button block onClick={next}>
              <Plus aria-hidden className="w-4 h-4" /> Add bus
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The details are filled in for you. Tap the “2x2 standard” preset.",
      why: "2x2 means two seats left and two right of the aisle in each row.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Add a bus">
          <MockField label="Bus number *" value={DEMO.bus.label} />
          <MockField label="Registration number *" value={DEMO.bus.registration} />
          <MockField label="GPS device IMEI / ID *" value="DEMO-GPS-01" />
          <PracticeTarget>
            <SeatLayout
              state={state}
              onPreset={(p) => {
                set({ preset: p });
                if (p === "2x2 standard") next();
              }}
            />
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "This bus has a middle seat in the back row. Tick the rear bench box.",
      why: "“Total seats” updates by itself. You can still type a different number.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Add a bus">
          <PracticeTarget>
            <SeatLayout
              state={state}
              onBench={() => {
                set({ bench: true });
                next();
              }}
            />
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Add bus” to save.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Add a bus">
          <SeatLayout state={state} />
          <MockField label="Status" value="Active (operational)" />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled>
              Cancel
            </Button>
            <PracticeTarget>
              <Button block onClick={next}>
                Add bus
              </Button>
            </PracticeTarget>
          </div>
        </PracticeScreen>
      ),
    },
    {
      coach: "The bus is in the list. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Bus fleet">
          <Card className="space-y-1">
            <p className="text-base font-semibold text-foreground">{DEMO.bus.label}</p>
            <p className="text-xs font-mono text-muted-foreground">{DEMO.bus.registration}</p>
            <p className="text-sm text-muted-foreground">{totalSeats(state)} seats · 2x2</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" size="sm" disabled>
                QR
              </Button>
              <Button variant="secondary" size="sm" disabled>
                Allocate
              </Button>
            </div>
          </Card>
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- build a route */
type RouteState = { start: string; end: string; between: string[]; picker: boolean };
const START = DEMO.stops[0].name;
const END = DEMO.stops[3].name;

function StopList({ state }: { state: RouteState }) {
  const rows = [state.start || "Choose start stop", ...state.between, state.end || "Choose final stop"];
  return (
    <ol className="space-y-2" aria-label="Stops in order">
      {rows.map((name, i) => (
        <li key={name + i} className={cn("p-3 rounded-xl border text-sm flex items-center gap-2", i === 0 ? "bg-success-soft border-success/40" : i === rows.length - 1 ? "bg-brand-50 dark:bg-brand-950/40 border-primary/40" : "bg-card border-border")}>
          <MapPin aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate text-foreground">{name}</span>
          {i > 0 && i < rows.length - 1 && (
            <span className="ml-auto flex shrink-0 text-muted-foreground" aria-hidden>
              <ArrowUp className="w-4 h-4" />
              <ArrowDown className="w-4 h-4" />
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

const buildRoute: PracticeScenario<RouteState> = {
  id: "transport-admin-build-route",
  title: "Build a route with stops",
  realHref: "/transport-admin/routes/corridors/create",
  initial: { start: "", end: "", between: [], picker: false },
  done: "The route is built. On the real page the map preview shows the road path and the distance.",
  steps: () => [
    {
      coach: "Tap “Create route”.",
      screen: ({ next }) => (
        <PracticeScreen title="Routes and corridors">
          <p className="text-sm text-muted-foreground">Pick a campus, then draw and manage its corridors on the map.</p>
          <PracticeTarget>
            <Button block onClick={next}>
              <Plus aria-hidden className="w-4 h-4" /> Create route
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: `The name and code are filled in. Choose “${START}” as the start stop.`,
      screen: ({ next, set }) => (
        <PracticeScreen title="Create a corridor">
          <MockField label="Route name *" value={DEMO.route.name} />
          <MockField label="Code *" value="DEMO-RT" />
          <MockField label="Direction" value="Home → Campus (inbound)" />
          <PracticeTarget>
            <Field label="Start stop">
              <Select
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  set({ start: e.target.value });
                  next();
                }}
              >
                <option value="">Choose start stop</option>
                {DEMO.stops.slice(0, 3).map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: `Choose “${END}” as the final stop.`,
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Create a corridor">
          <StopList state={state} />
          <PracticeTarget>
            <Field label="Final stop">
              <Select
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  set({ end: e.target.value });
                  next();
                }}
              >
                <option value="">Choose final stop</option>
                {DEMO.stops.slice(1).map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Insert stop” to add a stop between them.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Create a corridor">
          <StopList state={state} />
          <PracticeTarget>
            <Button
              variant="secondary"
              block
              onClick={() => {
                set({ picker: true });
                next();
              }}
            >
              <Plus aria-hidden className="w-4 h-4" /> Insert stop
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: `Pick “${DEMO.stops[1].name}”.`,
      why: "On the real screen you can type in “Search stops” to find a stop by name.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Insert a stop after the start">
          <PracticeTarget>
            <ul className="space-y-2">
              {DEMO.stops
                .filter((s) => s.name !== state.start && s.name !== state.end)
                .map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        set({ between: [s.name], picker: false });
                        if (s.name === DEMO.stops[1].name) next();
                      }}
                      className="w-full min-h-11 text-left px-3 rounded-xl border border-border bg-card text-sm text-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {s.name}
                    </button>
                  </li>
                ))}
            </ul>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The stops are in order. Tap “Create corridor”.",
      why: "Use the arrows on a stop to move it up or down if the order is wrong.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Create a corridor">
          <StopList state={state} />
          <PracticeTarget>
            <Button block onClick={next}>
              <Check aria-hidden className="w-4 h-4" /> Create corridor
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- approve or reject a payment */
type FeeState = { approved: boolean; reason: string; rejected: boolean };
const SECOND = DEMO.riders[0].name;
const REASON = "Transaction reference / UTR not found on institution bank account";

function PaymentRow({ name, reference, status, actions }: { name: string; reference: string; status: string; actions?: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground truncate">{name}</p>
        <Badge tone={status === "Approved" ? "green" : status === "Rejected" ? "red" : "amber"}>{status}</Badge>
      </div>
      <p className="text-sm text-foreground tabular-nums">
        {rupees(DEMO.fee.amount)} · {DEMO.fee.label}
      </p>
      <p className="text-xs font-mono text-muted-foreground">Reference {reference}</p>
      {actions}
    </Card>
  );
}

const feeApproval: PracticeScenario<FeeState> = {
  id: "transport-admin-fee-approval",
  title: "Approve or reject a fee payment",
  realHref: "/transport-admin/billing/approvals",
  initial: { approved: false, reason: "", rejected: false },
  done: "One payment approved, one rejected with a reason. Real approvals issue the student's pass straight away.",
  steps: () => [
    {
      coach: `This payment matches your bank statement. Tap “Approve” on ${DEMO.student.name}.`,
      screen: ({ next }) => (
        <PracticeScreen title="Payment approvals">
          <p className="text-xs font-medium text-muted-foreground">To review (2)</p>
          <PaymentRow
            name={DEMO.student.name}
            reference="DEMO-REF-0000"
            status="To review"
            actions={
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" disabled>
                  Details
                </Button>
                <PracticeTarget className="inline-block">
                  <Button size="sm" variant="success" onClick={next}>
                    Approve
                  </Button>
                </PracticeTarget>
                <Button size="sm" variant="secondary" disabled>
                  Reject
                </Button>
              </div>
            }
          />
          <PaymentRow name={SECOND} reference={DEMO.payment.reference} status="To review" />
        </PracticeScreen>
      ),
    },
    {
      coach: "Check the amount and name, then tap “Approve payment”.",
      why: "Approving is a money action, so the app asks you to confirm.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Payment approvals">
          <Card className="space-y-3">
            <p className="text-base font-semibold text-foreground">
              Approve {rupees(DEMO.fee.amount)} from {DEMO.student.name}?
            </p>
            <p className="text-sm text-muted-foreground">Reference DEMO-REF-0000. Their transport pass is issued straight away.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled>
                Cancel
              </Button>
              <PracticeTarget>
                <Button
                  block
                  onClick={() => {
                    set({ approved: true });
                    next();
                  }}
                >
                  Approve payment
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: `${SECOND}'s reference is not on your bank statement. Tap “Reject”.`,
      screen: ({ next }) => (
        <PracticeScreen title="Payment approvals">
          <Alert tone="success" title={`Approved ${rupees(DEMO.fee.amount)} for ${DEMO.student.name}.`} />
          <PaymentRow
            name={SECOND}
            reference={DEMO.payment.reference}
            status="To review"
            actions={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="success" disabled>
                  Approve
                </Button>
                <PracticeTarget className="inline-block">
                  <Button size="sm" variant="secondary" onClick={next}>
                    Reject
                  </Button>
                </PracticeTarget>
              </div>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Choose the reason that the reference was not found on the bank account.",
      why: "The student sees this reason, so pick the one that matches.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Reject payment">
          <p className="text-sm text-muted-foreground">The student is asked to pay their term balance again.</p>
          <PracticeTarget>
            <Field label="Reason">
              <Select
                value=""
                onChange={(e) => {
                  if (!e.target.value) return;
                  set({ reason: e.target.value });
                  if (e.target.value === REASON) next();
                }}
              >
                <option value="">Choose a reason</option>
                <option value="Payment ID not found on Razorpay live gateway">Payment ID not found on Razorpay live gateway</option>
                <option value={REASON}>{REASON}</option>
                <option value="Partial amount submitted (CampusFleet requires full term fee)">Partial amount submitted (CampusFleet requires full term fee)</option>
              </Select>
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Reject payment”.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Reject payment">
          <MockField label="Reason" value={state.reason} />
          <Field label="Internal note (optional)">
            <Input type="text" autoComplete="off" placeholder="What you checked" />
          </Field>
          <PracticeTarget>
            <Button
              block
              variant="danger"
              onClick={() => {
                set({ rejected: true });
                next();
              }}
            >
              Reject payment
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Both payments are done. Tap “Finish”.",
      screen: ({ next }) => (
        <PracticeScreen title="Payment approvals">
          <Alert tone="success" title="Payment rejected. The reason is saved." />
          <PaymentRow name={DEMO.student.name} reference="DEMO-REF-0000" status="Approved" />
          <PaymentRow name={SECOND} reference={DEMO.payment.reference} status="Rejected" />
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- suspend and restore */
type AccessState = { suspended: boolean };
function StudentRow({ suspended, action }: { suspended: boolean; action: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{DEMO.student.name}</p>
          <p className="text-xs font-mono text-muted-foreground">{DEMO.student.idCode}</p>
        </div>
        {suspended ? <Badge tone="red">Suspended</Badge> : <Badge tone="green">Active</Badge>}
      </div>
      {action}
    </Card>
  );
}

const suspendStudent: PracticeScenario<AccessState> = {
  id: "transport-admin-suspend-student",
  title: "Suspend and restore a student",
  realHref: "/transport-admin/academics/students",
  initial: { suspended: false },
  done: "You suspended and restored access. Real changes are saved and logged.",
  steps: (ctx) => [
    {
      coach: "Tap “Suspend” on the student.",
      screen: ({ next }) => (
        <PracticeScreen title="Students">
          <StudentRow
            suspended={false}
            action={
              <PracticeTarget className="inline-block">
                <Button size="sm" variant="secondary" className="text-danger" onClick={next}>
                  Suspend
                </Button>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Read what happens, then tap “Suspend access”.",
      why: boardingWays(ctx.locks).length ? `While suspended the student cannot ${joinWays(boardingWays(ctx.locks))}.` : undefined,
      screen: ({ next, set }) => (
        <PracticeScreen title="Students">
          <Card className="space-y-3">
            <p className="text-base font-semibold text-foreground">Suspend {DEMO.student.name}&apos;s transport access?</p>
            <p className="text-sm text-muted-foreground">Their pass, QR and RFID card stop working at the bus door until you restore access.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled>
                Cancel
              </Button>
              <PracticeTarget>
                <Button
                  block
                  variant="danger"
                  onClick={() => {
                    set({ suspended: true });
                    next();
                  }}
                >
                  Suspend access
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Suspended. Now undo it: tap “Restore”.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Students">
          <Alert tone="success" title={`Transport access for ${DEMO.student.name} suspended.`} />
          <StudentRow
            suspended
            action={
              <PracticeTarget className="inline-block">
                <Button
                  size="sm"
                  variant="secondary"
                  className="text-success"
                  onClick={() => {
                    set({ suspended: false });
                    next();
                  }}
                >
                  Restore
                </Button>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Access is back. Tap “Finish”.",
      screen: ({ next }) => (
        <PracticeScreen title="Students">
          <Alert tone="success" title={`Transport access for ${DEMO.student.name} restored.`} />
          <StudentRow suspended={false} action={null} />
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- invite a user */
type InviteState = { tried: boolean; role: string };
const ROLES = ["Student", "Teacher", "Transport admin", "Transport manager", "Conductor", "Driver"];

const inviteUser: PracticeScenario<InviteState> = {
  id: "transport-admin-invite-user",
  title: "Invite a user",
  realHref: "/transport-admin/system/users",
  initial: { tried: false, role: "Student" },
  done: "The account is created. On the real page the new user appears at the top of the list.",
  steps: () => [
    {
      coach: "Tap “Add user”.",
      screen: ({ next }) => (
        <PracticeScreen title="Users and roles">
          <p className="text-sm text-muted-foreground">Everyone who can sign in, and what they can access.</p>
          <PracticeTarget>
            <Button block onClick={next}>
              <Plus aria-hidden className="w-4 h-4" /> Add user
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Try it: tap “Add user” with the form empty.",
      why: "The app checks the form before it creates anything.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Add user">
          <MockField label="Full name *" value="" />
          <MockField label="Institution email *" value="" />
          <PracticeTarget>
            <Button
              block
              onClick={() => {
                set({ tried: true });
                next();
              }}
            >
              Add user
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "We filled in practice details. Choose “Driver” as the role.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Add user">
          {state.tried && <Alert tone="danger" title="Enter a full name and email." />}
          <MockField label="Full name *" value={DEMO.user.name} />
          <MockField label="Institution email *" value={DEMO.user.email} />
          <PracticeTarget>
            <Field label="Role">
              <Select
                value={state.role}
                onChange={(e) => {
                  set({ role: e.target.value });
                  if (e.target.value === "Driver") next();
                }}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Tap “Add user”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Add user">
          <MockField label="Full name *" value={DEMO.user.name} />
          <MockField label="Role" value={state.role} />
          <PracticeTarget>
            <Button block onClick={next}>
              Add user
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The user is invited. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Users and roles">
          <Alert tone="success" title={`Invited ${DEMO.user.name} (${state.role}).`} />
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- boarding methods */
type LocksState = { locks: ValidationLocksConfig | null; saved: boolean; lastError: boolean };
const LOCKS: { key: keyof ValidationLocksConfig; title: string }[] = [
  { key: "faceId", title: "Face ID" },
  { key: "dynamicQr", title: "Rotating QR pass" },
  { key: "rfid", title: "RFID smart card" },
  { key: "staticQr", title: "Bus door QR (self-scan)" },
];

function LockList({ locks, onToggle }: { locks: ValidationLocksConfig; onToggle?: (k: keyof ValidationLocksConfig) => void }) {
  return (
    <ul className="space-y-2">
      {LOCKS.map((l) => {
        const on = Boolean(locks[l.key]);
        return (
          <li key={l.key}>
            <label className={cn("flex items-center justify-between gap-3 p-3 min-h-11 rounded-xl border cursor-pointer", on ? "border-primary/40 bg-brand-50/60 dark:bg-brand-950/30" : "border-border bg-card")}>
              <span className="text-sm font-semibold text-foreground">{l.title}</span>
              <span className="flex items-center gap-2">
                <span className={cn("text-xs font-medium", on ? "text-primary" : "text-muted-foreground")}>{on ? "On" : "Off"}</span>
                <input type="checkbox" role="switch" checked={on} onChange={() => onToggle?.(l.key)} aria-label={l.title} className="w-5 h-5 accent-primary" />
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

const boardingMethods: PracticeScenario<LocksState> = {
  id: "transport-admin-boarding-methods",
  title: "Change how students board",
  realHref: "/transport-admin/transit",
  initial: { locks: null, saved: false, lastError: false },
  done: "The practice settings are saved. Real changes apply to every bus and student app when you tap “Save settings”.",
  steps: (ctx) => {
    // Practice starts from the live settings and asks to switch one check: turn on the first one that is off,
    // or (if all are on) turn off "Bus door QR".
    const target = LOCKS.find((l) => !ctx.locks[l.key]) ?? LOCKS[3];
    const turnOn = !ctx.locks[target.key];
    const current = (s: LocksState) => s.locks ?? { ...ctx.locks };
    return [
      {
        coach: "Tap “Smart Transit & Attendance”.",
        screen: ({ next }) => (
          <PracticeScreen title="Transport Admin Desk">
            <PracticeTarget>
              <button
                type="button"
                onClick={next}
                className="w-full text-left rounded-2xl border border-border bg-card p-4 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-base font-semibold text-foreground">Smart Transit &amp; Attendance</span>
                <span className="block text-sm text-muted-foreground">Configure fleet attendance verification policy (Face ID, Dynamic QR, RFID, Door QR), walk distance limits…</span>
              </button>
            </PracticeTarget>
            <Card>
              <p className="text-base font-semibold text-foreground">Bus Fleet</p>
            </Card>
          </PracticeScreen>
        ),
      },
      {
        coach: `Switch “${target.title}” ${turnOn ? "on" : "off"}.`,
        why: "These are your real current settings. Nothing changes until you save, and this practice never saves.",
        screen: ({ next, set, state }) => (
          <PracticeScreen title="Transit settings">
            <p className="text-sm font-semibold text-foreground">Boarding checks</p>
            <PracticeTarget>
              <LockList
                locks={current(state)}
                onToggle={(k) => {
                  const locks = current(state);
                  const on = Object.values(locks).filter(Boolean).length;
                  if (locks[k] && on <= 1) return set({ lastError: true });
                  set({ locks: { ...locks, [k]: !locks[k] }, lastError: false });
                  if (k === target.key) next();
                }}
              />
            </PracticeTarget>
            {state.lastError && <Alert tone="danger" title="At least one gate validation lock must remain active to allow commuter boarding." />}
          </PracticeScreen>
        ),
      },
      {
        coach: "Tap “Save settings”.",
        why: "Every active check works at the same time. A student is only counted once.",
        screen: ({ next, set, state }) => (
          <PracticeScreen title="Transit settings">
            <Alert tone="info" title="Unsaved changes">
              Save to apply these settings to all buses.
            </Alert>
            <LockList locks={current(state)} />
            <PracticeTarget>
              <Button
                block
                onClick={() => {
                  set({ saved: true });
                  next();
                }}
              >
                <Save aria-hidden className="w-4 h-4" /> Save settings
              </Button>
            </PracticeTarget>
          </PracticeScreen>
        ),
      },
      {
        coach: "Saved (in practice only). Tap “Finish”.",
        screen: ({ next, state }) => {
          const ways = boardingWays(current(state));
          return (
            <PracticeScreen title="Transit settings">
              <Alert tone="success" title="Transport settings saved successfully!" />
              {ways.length > 0 && <p className="text-sm text-foreground">Students would now {joinWays(ways)}.</p>}
              <FinishButton next={next} />
            </PracticeScreen>
          );
        },
      },
    ];
  },
};

export const transportAdminPractice: PracticeScenario<any>[] = [feeApproval, addBus, buildRoute, suspendStudent, inviteUser, boardingMethods];
