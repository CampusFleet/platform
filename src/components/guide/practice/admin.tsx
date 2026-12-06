"use client";
import React from "react";
import { Check, CheckCircle2, Plus } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { Alert, Badge, Button, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario } from "./types";

/** Practice scenarios for the admin portal (docs/GUIDE_BRIEF.md "Practice mode"). Mock screens only. */

const ROLE_OPTIONS = ["Student", "Teacher", "Transport admin", "Transport manager", "Conductor", "Driver", "Administrator"];

function FinishButton({ next }: { next: () => void }) {
  return (
    <PracticeTarget>
      <Button block size="lg" onClick={next}>
        Finish
      </Button>
    </PracticeTarget>
  );
}

/* ---------------------------------------------------------------- change a role */
type RoleState = { picked: string };
function UserRow({ role, picker }: { role: string; picker?: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{DEMO.user.name}</p>
          <p className="text-xs font-mono text-muted-foreground truncate">{DEMO.user.email}</p>
        </div>
        <Badge tone="blue">{role}</Badge>
      </div>
      {picker}
    </Card>
  );
}

const changeRole: PracticeScenario<RoleState> = {
  id: "admin-change-role",
  title: "Change a user's role",
  realHref: "/admin/users",
  initial: { picked: "" },
  done: "The role is changed. A real change applies the next time that person's page loads.",
  steps: () => [
    {
      coach: "Type part of the name in the search box.",
      why: "Search matches name, email or phone. You can also filter by role.",
      screen: ({ next }) => (
        <PracticeScreen title="Accounts and roles">
          <PracticeTarget>
            <Field label="Search users">
              <Input
                type="search"
                placeholder="Search name, email or phone"
                autoComplete="off"
                onChange={(e) => {
                  if (e.target.value.trim()) next();
                }}
              />
            </Field>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "This user should be a conductor. Choose “Conductor” in “Change role”.",
      why: "There is no separate Save button. Picking a role opens a confirm.",
      screen: ({ next, set }) => (
        <PracticeScreen title="Accounts and roles">
          <UserRow
            role="Driver"
            picker={
              <PracticeTarget>
                <Field label="Change role">
                  <Select
                    value="Driver"
                    onChange={(e) => {
                      set({ picked: e.target.value });
                      if (e.target.value === "Conductor") next();
                    }}
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </Select>
                </Field>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Read the message, then tap “Change role”.",
      why: "Giving someone Administrator lets them change everyone's roles. Only do it when you are sure.",
      screen: ({ next }) => (
        <PracticeScreen title="Accounts and roles">
          <Card className="space-y-3">
            <p className="text-base font-semibold text-foreground">Change {DEMO.user.name}&apos;s role?</p>
            <p className="text-sm text-muted-foreground">{DEMO.user.name} will get Conductor access the next time the page loads.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled>
                Cancel
              </Button>
              <PracticeTarget>
                <Button block onClick={next}>
                  Change role
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "Done. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Accounts and roles">
          <Alert tone="success" title={`${DEMO.user.name} is now ${state.picked}.`} />
          <UserRow role={state.picked} />
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- log maintenance */
type EntryState = { tried: boolean; qty: number; rate: number };
const logMaintenance: PracticeScenario<EntryState> = {
  id: "admin-log-maintenance",
  title: "Log a repair",
  realHref: "/admin/maintenance",
  initial: { tried: false, qty: 1, rate: 0 },
  done: "The entry is in the register as “Open”. Next, approve it to send it to the workshop.",
  steps: () => [
    {
      coach: "Tap “New entry”.",
      screen: ({ next }) => (
        <PracticeScreen title="Maintenance register">
          <p className="text-sm text-muted-foreground">Repairs, spare parts, defect photos, approvals and bills.</p>
          <PracticeTarget>
            <Button block onClick={next}>
              <Plus aria-hidden className="w-4 h-4" /> New entry
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Try it: tap “Save entry” with the form empty.",
      why: "The vehicle and the item are required.",
      screen: ({ next, set }) => (
        <PracticeScreen title="New maintenance entry">
          <Field label="Vehicle number" required>
            <Input type="text" readOnly value="" />
          </Field>
          <Field label="Item, part or task" required>
            <Input type="text" readOnly value="" />
          </Field>
          <PracticeTarget>
            <Button
              block
              onClick={() => {
                set({ tried: true });
                next();
              }}
            >
              <Check aria-hidden className="w-4 h-4" /> Save entry
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "We filled in the bus and item. Set “Rate (₹)” to any amount, then tap “Save entry”.",
      why: "Amount is quantity × rate. It is worked out for you.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="New maintenance entry">
          {state.tried && <Alert tone="danger" title="Enter the vehicle number and the item." />}
          <Field label="Vehicle number" required>
            <Input type="text" readOnly value={DEMO.bus.label} />
          </Field>
          <Field label="Item, part or task" required>
            <Input type="text" readOnly value={DEMO.repair.item} />
          </Field>
          <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-subtle">
            <Field label="Quantity">
              <Input type="number" inputMode="numeric" min="1" value={state.qty} onChange={(e) => set({ qty: Math.max(1, parseInt(e.target.value) || 1) })} />
            </Field>
            <Field label="Rate (₹)">
              <Input type="number" inputMode="decimal" min="0" value={state.rate || ""} onChange={(e) => set({ rate: Math.max(0, parseFloat(e.target.value) || 0) })} />
            </Field>
            <p className="col-span-2 text-sm font-semibold text-foreground tabular-nums">Amount: ₹{(state.qty * state.rate).toLocaleString("en-IN")}</p>
          </div>
          <PracticeTarget>
            <Button block onClick={next}>
              <Check aria-hidden className="w-4 h-4" /> Save entry
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "Saved. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Maintenance register">
          <Alert tone="success" title="Entry added to the register." />
          <Card className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground truncate">{DEMO.repair.item}</p>
              <Badge tone="amber">Open</Badge>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {DEMO.bus.label} · ₹{(state.qty * state.rate).toLocaleString("en-IN")}
            </p>
          </Card>
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

/* ---------------------------------------------------------------- approve and complete */
type RepairState = { status: "Open" | "In workshop" | "Completed"; work: string; tried: boolean };
function RepairRow({ state, action }: { state: RepairState; action?: React.ReactNode }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground truncate">{DEMO.repair.item}</p>
        <Badge tone={state.status === "Completed" ? "green" : state.status === "In workshop" ? "blue" : "amber"}>{state.status}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">{DEMO.bus.label}</p>
      {action}
    </Card>
  );
}

const completeRepair: PracticeScenario<RepairState> = {
  id: "admin-complete-repair",
  title: "Approve and close a repair",
  realHref: "/admin/maintenance",
  initial: { status: "Open", work: "", tried: false },
  done: "The repair went from Open to In workshop to Completed, with a note of the work done.",
  steps: () => [
    {
      coach: "Tap “Approve” to send the repair to the workshop.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title="Maintenance register">
          <RepairRow
            state={state}
            action={
              <PracticeTarget className="inline-block">
                <Button
                  size="sm"
                  onClick={() => {
                    set({ status: "In workshop" });
                    next();
                  }}
                >
                  Approve
                </Button>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "The workshop finished the job. Tap “Complete”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Maintenance register">
          <Alert tone="success" title="Request marked in workshop." />
          <RepairRow
            state={state}
            action={
              <PracticeTarget className="inline-block">
                <Button size="sm" variant="success" onClick={next}>
                  Complete
                </Button>
              </PracticeTarget>
            }
          />
        </PracticeScreen>
      ),
    },
    {
      coach: "Write what was done, then tap “Mark completed”.",
      why: "On the real form you can also add work photos and “Upload bill”.",
      screen: ({ next, set, state }) => (
        <PracticeScreen title={`Complete · ${DEMO.bus.label}`}>
          <Field label="Work done" required error={state.tried && !state.work.trim() ? "Write what was done first." : null}>
            <Textarea rows={2} value={state.work} onChange={(e) => set({ work: e.target.value })} />
          </Field>
          <PracticeTarget>
            <Button
              block
              variant="success"
              onClick={() => {
                if (!state.work.trim()) return set({ tried: true });
                set({ status: "Completed" });
                next();
              }}
            >
              <CheckCircle2 aria-hidden className="w-4 h-4" /> Mark completed
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "The repair is closed. Tap “Finish”.",
      screen: ({ next, state }) => (
        <PracticeScreen title="Maintenance register">
          <Alert tone="success" title="Request marked completed." />
          <RepairRow state={state} action={<p className="text-xs text-muted-foreground">Closed</p>} />
          <FinishButton next={next} />
        </PracticeScreen>
      ),
    },
  ],
};

export const adminPractice: PracticeScenario<any>[] = [changeRole, logMaintenance, completeRepair];
