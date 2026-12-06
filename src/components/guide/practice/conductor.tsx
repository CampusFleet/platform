"use client";
import React from "react";
import { BellRing, Camera, CheckCircle2, CircleUser, DoorOpen, Footprints, GraduationCap, QrCode, RotateCcw, User, UserCheck, UserX, Users, VolumeX, XCircle } from "lucide-react";
import { DEMO } from "@/lib/guides/demo-data";
import { scanButtonLabel, selfBoardingWays } from "@/lib/guides/conductor";
import { Alert, Badge, Button, Card, Field, IconButton, Input, Segmented, Stat, Textarea, cn } from "@/components/ui";
import { PracticeScreen, PracticeTarget } from "./PracticeTarget";
import type { PracticeScenario, PracticeStep } from "./types";

/**
 * Practice scenarios for the conductor portal (docs/GUIDE_BRIEF.md "Practice mode").
 * Mock screens copy the hub, src/components/scanner/QR*.tsx, ManifestTab, SeatMapTab and SeatInspectorModal
 * (same words, same order). No camera, audio, network or store: every value comes from DEMO.
 */

const RIDERS = DEMO.riders;
/** Demo seat number → seat code on a 2+2 bus (3 → 1C), like the real seat map. */
const seatCode = (n: number) => `${Math.ceil(n / 4)}${"ABCD"[(n - 1) % 4]}`;
const ROWS = Math.ceil(DEMO.riders[DEMO.riders.length - 1].seat / 4);
const TEACHER_SEATS = new Set(["1A", "1B"]);

// ── Scan a pass ──────────────────────────────────────────────────────────────
type ScanState = { result: "none" | "rejected" | "boarded" };

function HubScreen({ label, onScan }: { label: string; onScan: () => void }) {
  return (
    <PracticeScreen title="Conductor Hub">
      <div className="flex items-center justify-between gap-2 min-w-0">
        <p className="text-lg font-bold text-foreground truncate">{DEMO.bus.label}</p>
        <Badge tone="amber">Not started</Badge>
      </div>
      <p className="text-sm text-muted-foreground truncate">
        {DEMO.shift.name} · {DEMO.route.name}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="On chart" value={RIDERS.length} />
        <Stat label="Boarded" value={0} />
        <Stat label="Not boarded" value={RIDERS.length} />
        <Stat label="No seat yet" value={0} />
      </div>
      <PracticeTarget>
        <Button size="lg" block onClick={onScan}>
          <QrCode aria-hidden className="w-5 h-5" /> {label}
        </Button>
      </PracticeTarget>
    </PracticeScreen>
  );
}

/** Scan result banner, same icon + word + colour as QRScanResult. */
function ScanResult({ kind }: { kind: "rejected" | "boarded" }) {
  const r = RIDERS[0];
  return kind === "rejected" ? (
    <div role="alert" className="p-3 rounded-2xl border bg-danger-soft border-danger/30 flex items-start gap-3">
      <XCircle aria-hidden className="w-6 h-6 shrink-0 text-danger" />
      <div className="min-w-0">
        <p className="text-sm font-semibold text-danger">Not allowed</p>
        <p className="text-sm text-muted-foreground">This pass could not be verified. Do not let the student board on it.</p>
      </div>
    </div>
  ) : (
    <div role="status" className="p-3 rounded-2xl border bg-success-soft border-success/30 flex items-start gap-3">
      <CheckCircle2 aria-hidden className="w-6 h-6 shrink-0 text-success" />
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-semibold text-success">Boarded</span>
          <span className="text-sm font-semibold truncate">{r.name}</span>
          <Badge>Seat {seatCode(r.seat)}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">Boarded. Seat {seatCode(r.seat)}.</p>
      </div>
    </div>
  );
}

/** Scanner header + "How to check the pass" tabs. */
function ScannerTop({ tab, onTab, tabTarget }: { tab: "CAMERA" | "MANUAL"; onTab?: (v: "CAMERA" | "MANUAL") => void; tabTarget?: boolean }) {
  const tabs = (
    <Segmented<"CAMERA" | "MANUAL">
      label="How to check the pass"
      value={tab}
      onChange={(v) => onTab?.(v)}
      options={[
        { value: "CAMERA", label: <span className="inline-flex items-center gap-1.5"><Camera aria-hidden className="w-4 h-4" /> Camera</span> },
        { value: "MANUAL", label: <span className="inline-flex items-center gap-1.5"><UserCheck aria-hidden className="w-4 h-4" /> Type code</span> },
      ]}
    />
  );
  return (
    <>
      <div className="min-w-0">
        <p className="text-base font-semibold text-foreground truncate">
          {DEMO.bus.label} • {DEMO.shift.name}
        </p>
        <p className="text-xs text-muted-foreground">Departs {DEMO.shift.start}</p>
      </div>
      {tabTarget ? <PracticeTarget>{tabs}</PracticeTarget> : tabs}
    </>
  );
}

/** Mock of the student's phone showing a pass; pressing it stands in for the camera reading it. */
function PassToScan({ onScan, label }: { onScan: () => void; label: string }) {
  return (
    <div className="rounded-2xl bg-black p-4 flex flex-col items-center gap-3">
      <span className="text-xs font-medium text-white bg-black/70 px-3 py-1 rounded-full border border-white/40">Point at the student&apos;s pass</span>
      <PracticeTarget>
        <button
          type="button"
          onClick={onScan}
          className="w-40 h-40 rounded-2xl border-2 border-white/80 bg-card text-foreground flex flex-col items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <QrCode aria-hidden className="w-14 h-14" />
          <span className="text-xs font-medium">{label}</span>
        </button>
      </PracticeTarget>
    </div>
  );
}

/** Step 2 of 2, same layout and buttons as QRIdentityCheck. */
function IdentityCheck({ onBoard }: { onBoard: () => void }) {
  const r = RIDERS[0];
  return (
    <Card className="space-y-4" role="dialog" aria-labelledby="practice-identity-title">
      <div>
        <p className="text-xs font-medium text-muted-foreground">Step 2 of 2</p>
        <h2 id="practice-identity-title" className="text-base font-semibold">
          Check the face against the photo
        </h2>
      </div>
      <div className="flex items-start gap-4 min-w-0">
        <div className="w-24 h-32 rounded-xl border border-dashed border-border bg-subtle text-muted-foreground flex flex-col items-center justify-center shrink-0">
          <User aria-hidden className="w-8 h-8" />
          <span className="text-xs font-medium mt-1">Practice photo</span>
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-base font-semibold break-words">{r.name}</p>
          <dl className="grid grid-cols-1 gap-2 text-sm">
            <div className="p-2 rounded-xl bg-subtle min-w-0">
              <dt className="text-xs text-muted-foreground">Seat</dt>
              <dd className="font-semibold tabular-nums truncate">{seatCode(r.seat)}</dd>
            </div>
            <div className="p-2 rounded-xl bg-subtle min-w-0">
              <dt className="text-xs text-muted-foreground">Department</dt>
              <dd className="font-medium truncate">Not set</dd>
            </div>
          </dl>
        </div>
      </div>
      <Alert tone="info">Board only if the person in front of you matches this photo.</Alert>
      <div className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" size="lg">
            <Footprints aria-hidden className="w-5 h-5" /> Hold seat
          </Button>
          <Button variant="secondary" size="lg" className="text-danger">
            <UserX aria-hidden className="w-5 h-5" /> Not a match
          </Button>
        </div>
        <PracticeTarget>
          <Button variant="success" size="lg" block onClick={onBoard}>
            <CheckCircle2 aria-hidden className="w-5 h-5" /> Matches, board
          </Button>
        </PracticeTarget>
      </div>
    </Card>
  );
}

const identityStep: PracticeStep<ScanState> = {
  coach: "The pass is valid. Compare the face with the photo, then tap “Matches, board”.",
  why: "“Not a match” stops someone using another student's pass. “Hold seat” is for a student who wants to walk around campus.",
  screen: ({ next, set }) => (
    <PracticeScreen title="Pass Scanner">
      <IdentityCheck
        onBoard={() => {
          set({ result: "boarded" });
          next();
        }}
      />
    </PracticeScreen>
  ),
};

const doneStep: PracticeStep<ScanState> = {
  coach: "Boarded. The manifest and seat map update at once. Tap “Finish”.",
  screen: ({ next }) => (
    <PracticeScreen title="Pass Scanner">
      <ScanResult kind="boarded" />
      <PracticeTarget>
        <Button block size="lg" onClick={next}>
          Finish
        </Button>
      </PracticeTarget>
    </PracticeScreen>
  ),
};

const scanPass: PracticeScenario<ScanState> = {
  id: "conductor-scan",
  title: "Scan a pass",
  realHref: "/conductor/scanner",
  initial: { result: "none" },
  done: "That is how you check a pass. A rejected pass never boards; a valid one still needs the face check.",
  steps: (ctx) => {
    const label = scanButtonLabel(ctx.locks);
    if (ctx.locks.dynamicQr) {
      return [
        {
          coach: `A student is at the door. Tap “${label}”.`,
          screen: ({ next }) => <HubScreen label={label} onScan={next} />,
        },
        {
          coach: "Tap “Start camera”.",
          why: "Practice does not turn on your camera.",
          screen: ({ next }) => (
            <PracticeScreen title="Pass Scanner">
              <ScannerTop tab="CAMERA" />
              <div className="rounded-2xl bg-subtle border border-border p-6 flex flex-col items-center text-center gap-3">
                <QrCode aria-hidden className="w-8 h-8 text-primary" />
                <h2 className="text-base font-semibold">Scan a pass</h2>
                <p className="text-sm text-muted-foreground">Start the camera and point it at the student&apos;s QR pass.</p>
                <PracticeTarget className="w-full">
                  <Button size="lg" block onClick={next}>
                    <Camera aria-hidden className="w-5 h-5" /> Start camera
                  </Button>
                </PracticeTarget>
              </div>
            </PracticeScreen>
          ),
        },
        {
          coach: "Point the camera at the pass. Tap the pass to scan it.",
          screen: ({ next, set }) => (
            <PracticeScreen title="Pass Scanner">
              <ScannerTop tab="CAMERA" />
              <PassToScan
                label="Old screenshot (practice)"
                onScan={() => {
                  set({ result: "rejected" });
                  next();
                }}
              />
            </PracticeScreen>
          ),
        },
        {
          coach: "Pass rejected: “Not allowed”. Ask the student to open their pass again, then tap the new pass.",
          why: "The code on a real pass changes every few seconds, so a screenshot or old code fails. Never board on it.",
          screen: ({ next, set }) => (
            <PracticeScreen title="Pass Scanner">
              <ScanResult kind="rejected" />
              <PassToScan
                label="Live pass (practice)"
                onScan={() => {
                  set({ result: "none" });
                  next();
                }}
              />
            </PracticeScreen>
          ),
        },
        identityStep,
        doneStep,
      ];
    }
    const self = selfBoardingWays(ctx.locks);
    return [
      {
        coach: `${self ? `Students board by themselves with ${self}. ` : ""}If one can't, tap “${label}”.`,
        screen: ({ next }) => <HubScreen label={label} onScan={next} />,
      },
      {
        coach: "Tap “Type code”.",
        screen: ({ next }) => (
          <PracticeScreen title="Backup Scanner">
            <ScannerTop tab="CAMERA" tabTarget onTab={(v) => v === "MANUAL" && next()} />
          </PracticeScreen>
        ),
      },
      {
        coach: "The student gave a code. Tap “Check pass”.",
        screen: ({ next, set }) => (
          <PracticeScreen title="Backup Scanner">
            <ScannerTop tab="MANUAL" />
            <Field label="Pass code, student ID or name">
              <Input type="text" readOnly value="PRACTICE-WRONG" />
            </Field>
            <PracticeTarget>
              <Button
                size="lg"
                block
                onClick={() => {
                  set({ result: "rejected" });
                  next();
                }}
              >
                <UserCheck aria-hidden className="w-5 h-5" /> Check pass
              </Button>
            </PracticeTarget>
          </PracticeScreen>
        ),
      },
      {
        coach: "Pass rejected: “Not allowed”. Now the field has the student's name. Tap “Check pass” again.",
        why: "Never board a student on a rejected pass.",
        screen: ({ next, set }) => (
          <PracticeScreen title="Backup Scanner">
            <ScanResult kind="rejected" />
            <Field label="Pass code, student ID or name">
              <Input type="text" readOnly value={RIDERS[0].name} />
            </Field>
            <PracticeTarget>
              <Button
                size="lg"
                block
                onClick={() => {
                  set({ result: "none" });
                  next();
                }}
              >
                <UserCheck aria-hidden className="w-5 h-5" /> Check pass
              </Button>
            </PracticeTarget>
          </PracticeScreen>
        ),
      },
      identityStep,
      doneStep,
    ];
  },
};

// ── Manifest: board a rider, mark a missing rider, undo ──────────────────────
type RiderStatus = "CONFIRMED" | "BOARDED" | "ABSENT";
type ManifestState = { status: Record<string, RiderStatus>; filter: "ALL" | "AWAITING" | "BOARDED" };
const INITIAL_STATUS: Record<string, RiderStatus> = Object.fromEntries(RIDERS.map((r, i) => [r.id, i === 0 ? "BOARDED" : "CONFIRMED"]));

type Act = { riderId: string; action: "board" | "absent" | "undo" } | null;

function ManifestScreen({ state, act, onAct, filterTarget, onFilter }: { state: ManifestState; act: Act; onAct: () => void; filterTarget?: boolean; onFilter?: (v: ManifestState["filter"]) => void }) {
  const count = (s: RiderStatus) => RIDERS.filter((r) => state.status[r.id] === s).length;
  const list = RIDERS.filter((r) => state.filter === "ALL" || (state.filter === "AWAITING" ? state.status[r.id] === "CONFIRMED" : state.status[r.id] === "BOARDED"));
  const filters = (
    <Segmented<ManifestState["filter"]>
      label="Filter by status"
      value={state.filter}
      onChange={(v) => onFilter?.(v)}
      options={[
        { value: "ALL", label: `All (${RIDERS.length})` },
        { value: "AWAITING", label: `Awaiting (${count("CONFIRMED")})` },
        { value: "BOARDED", label: `Boarded (${count("BOARDED")})` },
      ]}
    />
  );
  const target = (id: string, a: "board" | "absent" | "undo", el: React.ReactElement) => (act && act.riderId === id && act.action === a ? <PracticeTarget>{el}</PracticeTarget> : el);
  return (
    <PracticeScreen title="Passenger Manifest">
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Boarded" value={`${count("BOARDED")} / ${RIDERS.length}`} />
        <Stat label="Awaiting" value={count("CONFIRMED")} />
      </div>
      {filterTarget ? <PracticeTarget>{filters}</PracticeTarget> : filters}
      <ul className="space-y-2">
        {list.map((r) => {
          const st = state.status[r.id];
          const boarded = st === "BOARDED";
          const absent = st === "ABSENT";
          const handler = (a: "board" | "absent" | "undo") => (act && act.riderId === r.id && act.action === a ? onAct : undefined);
          return (
            <li key={r.id} className={cn("p-3 rounded-xl border space-y-2 min-w-0", boarded ? "border-success/30 bg-success-soft" : absent ? "border-border opacity-70" : "border-border")}>
              <div className="flex items-center gap-3 min-w-0">
                <div
                  aria-label={`Seat ${seatCode(r.seat)}`}
                  className={cn("w-12 h-12 shrink-0 rounded-xl flex items-center justify-center text-xs font-bold tabular-nums", boarded ? "bg-success text-white dark:text-black" : "bg-brand-50 dark:bg-brand-950 text-primary")}
                >
                  {seatCode(r.seat)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold truncate">{r.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{r.stop}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 justify-end">
                {boarded ? (
                  <>
                    <Badge tone="green" className="h-11 px-3 text-sm">
                      <CheckCircle2 aria-hidden className="w-4 h-4" /> Boarded
                    </Badge>
                    {target(
                      r.id,
                      "undo",
                      <IconButton label={`Undo, mark ${r.name} not boarded`} variant="secondary" icon={<RotateCcw className="w-4 h-4" />} onClick={handler("undo")} />
                    )}
                  </>
                ) : (
                  <>
                    {target(
                      r.id,
                      "board",
                      <Button variant="success" className="px-5" onClick={handler("board")}>
                        <CheckCircle2 aria-hidden className="w-4 h-4" /> Board
                      </Button>
                    )}
                    {target(
                      r.id,
                      "absent",
                      <Button variant="secondary" onClick={handler("absent")}>
                        Absent
                      </Button>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </PracticeScreen>
  );
}

const mark = (state: ManifestState, id: string, s: RiderStatus) => ({ status: { ...state.status, [id]: s } });

const manifest: PracticeScenario<ManifestState> = {
  id: "conductor-manifest",
  title: "Mark riders in the manifest",
  realHref: "/conductor/manifest",
  initial: { status: INITIAL_STATUS, filter: "ALL" },
  done: "That is how you keep the list right. On a real run the office sees the same list.",
  steps: () => [
    {
      coach: "This is today's list. Tap “Awaiting” to see who has not boarded.",
      screen: ({ state, set, next }) => (
        <ManifestScreen
          state={state}
          act={null}
          onAct={next}
          filterTarget
          onFilter={(v) => {
            set({ filter: v });
            if (v === "AWAITING") next();
          }}
        />
      ),
    },
    {
      coach: `${RIDERS[1].name} just got on. Tap “Board” next to them.`,
      screen: ({ state, set, next }) => (
        <ManifestScreen
          state={state}
          act={{ riderId: RIDERS[1].id, action: "board" }}
          onAct={() => {
            set({ ...mark(state, RIDERS[1].id, "BOARDED"), filter: "ALL" });
            next();
          }}
        />
      ),
    },
    {
      coach: `${RIDERS[3].name} did not come today. Tap “Absent” next to them.`,
      why: "Mark a rider absent only when you are sure they are not coming.",
      screen: ({ state, set, next }) => (
        <ManifestScreen
          state={state}
          act={{ riderId: RIDERS[3].id, action: "absent" }}
          onAct={() => {
            set(mark(state, RIDERS[3].id, "ABSENT"));
            next();
          }}
        />
      ),
    },
    {
      coach: `What if you marked the wrong rider? Tap the undo button next to ${RIDERS[1].name}.`,
      why: "Undo marks the rider as not on board.",
      screen: ({ state, set, next }) => (
        <ManifestScreen
          state={state}
          act={{ riderId: RIDERS[1].id, action: "undo" }}
          onAct={() => {
            set(mark(state, RIDERS[1].id, "ABSENT"));
            next();
          }}
        />
      ),
    },
    {
      coach: `${RIDERS[1].name} really is on the bus. Tap “Board” again.`,
      screen: ({ state, set, next }) => (
        <ManifestScreen
          state={state}
          act={{ riderId: RIDERS[1].id, action: "board" }}
          onAct={() => {
            set(mark(state, RIDERS[1].id, "BOARDED"));
            next();
          }}
        />
      ),
    },
  ],
};

// ── Seat map + seat inspector ────────────────────────────────────────────────
type SeatState = { boarded: string[]; picked: boolean; extraSeat: string | null };
const riderAt = (code: string) => RIDERS.find((r) => seatCode(r.seat) === code);

function SeatGrid({ state, targetSeat, onSeat }: { state: SeatState; targetSeat: string | null; onSeat: () => void }) {
  const cols = ["A", "B", "C", "D"];
  const seat = (code: string) => {
    const r = riderAt(code);
    const extra = state.extraSeat === code;
    const boarded = extra || (r ? state.boarded.includes(r.id) : false);
    const reserved = Boolean(r) && !boarded;
    const teacher = !r && !extra && TEACHER_SEATS.has(code);
    const name = extra ? DEMO.unseatedRider.name : r?.name;
    const label = boarded ? `Seat ${code}: boarded by ${name}` : reserved ? `Seat ${code}: reserved for ${name}` : teacher ? `Seat ${code}: teacher seat` : `Seat ${code}: free`;
    const btn = (
      <button
        key={code}
        type="button"
        aria-label={label}
        title={label}
        onClick={code === targetSeat ? onSeat : undefined}
        className={cn(
          "w-full min-h-12 min-w-0 p-1 rounded-xl text-xs font-semibold tabular-nums flex items-center justify-center gap-0.5 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          state.picked && !r && !extra && "ring-2 ring-warning",
          boarded ? "bg-success border-success text-white dark:text-black" : reserved ? "bg-primary border-primary text-primary-foreground" : teacher ? "bg-info-soft border-info/30 text-info" : "bg-card border-border text-muted-foreground"
        )}
      >
        {boarded ? <CheckCircle2 aria-hidden className="w-3.5 h-3.5" /> : reserved ? <User aria-hidden className="w-3.5 h-3.5" /> : teacher ? <GraduationCap aria-hidden className="w-3.5 h-3.5" /> : null}
        {code}
      </button>
    );
    return code === targetSeat ? (
      <PracticeTarget key={code} className="rounded-xl">
        {btn}
      </PracticeTarget>
    ) : (
      btn
    );
  };
  return (
    <Card className="p-3 space-y-3">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-subtle">
          <DoorOpen aria-hidden className="w-4 h-4" /> Front door
        </span>
        <span className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-subtle">
          <CircleUser aria-hidden className="w-4 h-4" /> Driver
        </span>
      </div>
      <div className="space-y-2">
        {Array.from({ length: ROWS }, (_, i) => i + 1).map((row) => (
          <div key={row} className="grid grid-cols-5 gap-1.5 items-center">
            {seat(`${row}${cols[0]}`)}
            {seat(`${row}${cols[1]}`)}
            <div aria-hidden className="h-12 mx-auto w-px bg-border" />
            {seat(`${row}${cols[2]}`)}
            {seat(`${row}${cols[3]}`)}
          </div>
        ))}
      </div>
      <p className="text-center text-xs text-muted-foreground pt-2 border-t border-border">Back of the bus</p>
    </Card>
  );
}

function Legend({ state }: { state: SeatState }) {
  const boarded = state.boarded.length + (state.extraSeat ? 1 : 0);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-foreground" aria-label="Seat colours">
      <li className="flex items-center gap-1.5"><CheckCircle2 aria-hidden className="w-4 h-4 text-success" /> Boarded ({boarded})</li>
      <li className="flex items-center gap-1.5"><User aria-hidden className="w-4 h-4 text-primary" /> Awaiting ({RIDERS.length - state.boarded.length})</li>
      <li className="flex items-center gap-1.5"><GraduationCap aria-hidden className="w-4 h-4 text-info" /> Teacher ({TEACHER_SEATS.size})</li>
      <li className="flex items-center gap-1.5"><span aria-hidden className="w-4 h-4 rounded-md border border-border bg-card" /> Free</li>
    </ul>
  );
}

function NoSeatYet({ state, onPick, target }: { state: SeatState; onPick?: () => void; target: boolean }) {
  if (state.extraSeat) return null;
  const u = DEMO.unseatedRider;
  const btn = (
    <button
      type="button"
      aria-pressed={state.picked}
      onClick={onPick}
      className={cn(
        "w-full flex items-center gap-3 p-2 min-h-14 rounded-xl border text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        state.picked ? "bg-primary border-primary text-primary-foreground" : "bg-card border-border text-foreground"
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold truncate">{u.name}</span>
        <span className={cn("block text-xs truncate", state.picked ? "opacity-90" : "text-muted-foreground")}>{u.stop}</span>
      </span>
      {state.picked && <CheckCircle2 aria-hidden className="w-5 h-5 shrink-0" />}
    </button>
  );
  return (
    <Card className="space-y-3 border-warning/30 bg-warning-soft">
      <h2 className="text-base font-semibold text-foreground flex items-center gap-1.5">
        <Users aria-hidden className="w-4 h-4 text-warning" /> No seat yet (1)
      </h2>
      <p className="text-sm text-muted-foreground">{state.picked ? "Now tap a free seat to board this student there." : "Tap a student, then tap a free seat to board them."}</p>
      {target ? <PracticeTarget>{btn}</PracticeTarget> : btn}
    </Card>
  );
}

const INSPECT = RIDERS[1];
const INSPECT_SEAT = seatCode(INSPECT.seat);
const FREE_SEAT = `${ROWS}A`;

const seatMap: PracticeScenario<SeatState> = {
  id: "conductor-seat-map",
  title: "Use the seat map",
  realHref: "/conductor/seat-map",
  initial: { boarded: [RIDERS[0].id], picked: false, extraSeat: null },
  done: "That is the seat map. On a real run the seats come from today's boarding chart.",
  steps: () => [
    {
      coach: `Seat ${INSPECT_SEAT} is reserved but not boarded yet. Tap seat ${INSPECT_SEAT}.`,
      why: "Colours come with an icon: tick = boarded, person = awaiting, cap = teacher seat.",
      screen: ({ state, next }) => (
        <PracticeScreen title="Live Seat Map">
          <Legend state={state} />
          <SeatGrid state={state} targetSeat={INSPECT_SEAT} onSeat={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: "This is the seat inspector. The rider is on the bus: tap “Mark boarded”.",
      screen: ({ state, set, next }) => (
        <PracticeScreen title="Live Seat Map">
          <Card className="space-y-4" role="dialog" aria-label={`Seat ${INSPECT_SEAT}`}>
            <h2 className="text-base font-semibold text-foreground">Seat {INSPECT_SEAT}</h2>
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-16 h-20 rounded-xl border border-dashed border-border bg-subtle text-muted-foreground flex flex-col items-center justify-center shrink-0">
                <User aria-hidden className="w-5 h-5" />
                <span className="text-xs font-medium mt-1">Practice</span>
              </div>
              <div className="min-w-0">
                <p className="text-base font-semibold text-foreground truncate">{INSPECT.name}</p>
                <p className="text-sm text-muted-foreground truncate">{INSPECT.stop}</p>
              </div>
            </div>
            <dl className="rounded-xl bg-subtle p-3 text-sm flex justify-between items-center gap-2">
              <dt className="text-muted-foreground">Status</dt>
              <dd>
                <Badge tone="blue">Not boarded yet</Badge>
              </dd>
            </dl>
            <PracticeTarget>
              <Button
                variant="success"
                size="lg"
                block
                onClick={() => {
                  set({ boarded: [...state.boarded, INSPECT.id] });
                  next();
                }}
              >
                <CheckCircle2 aria-hidden className="w-5 h-5" /> Mark boarded
              </Button>
            </PracticeTarget>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: `${DEMO.unseatedRider.name} has no seat yet. Tap their name under “No seat yet”.`,
      screen: ({ state, set, next }) => (
        <PracticeScreen title="Live Seat Map">
          <NoSeatYet
            state={state}
            target
            onPick={() => {
              set({ picked: true });
              next();
            }}
          />
          <SeatGrid state={state} targetSeat={null} onSeat={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: `Now tap a free seat, for example ${FREE_SEAT}.`,
      why: "Free seats get a yellow ring while a student is picked.",
      screen: ({ state, set, next }) => (
        <PracticeScreen title="Live Seat Map">
          <NoSeatYet state={state} target={false} />
          <SeatGrid
            state={state}
            targetSeat={FREE_SEAT}
            onSeat={() => {
              set({ picked: false, extraSeat: FREE_SEAT });
              next();
            }}
          />
        </PracticeScreen>
      ),
    },
    {
      coach: `${DEMO.unseatedRider.name} is boarded on seat ${FREE_SEAT}. Tap “Finish”.`,
      screen: ({ state, next }) => (
        <PracticeScreen title="Live Seat Map">
          <Legend state={state} />
          <SeatGrid state={state} targetSeat={null} onSeat={next} />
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

// ── Departure alarm ──────────────────────────────────────────────────────────
type AlarmState = { ringing: boolean; answered: boolean };
const OUTSIDE = RIDERS.length - 1;

function AlarmBar({ state, target, onPress }: { state: AlarmState; target: "alarm" | "stop" | null; onPress: () => void }) {
  const alarm = (
    <Button variant="danger" size="lg" block onClick={target === "alarm" ? onPress : undefined}>
      <BellRing aria-hidden className="w-5 h-5" /> Alarm ({OUTSIDE})
    </Button>
  );
  const stop = (
    <Button variant="secondary" size="lg" block onClick={target === "stop" ? onPress : undefined}>
      <VolumeX aria-hidden className="w-5 h-5" /> Stop alarm
    </Button>
  );
  const right = state.ringing ? stop : alarm;
  return (
    <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border">
      <Button variant="secondary" size="lg" block>
        <QrCode aria-hidden className="w-5 h-5" /> Scan pass
      </Button>
      {target ? <PracticeTarget>{right}</PracticeTarget> : right}
    </div>
  );
}

function RingingAlert({ state }: { state: AlarmState }) {
  const inBus = state.answered ? 1 : 0;
  const running = state.answered ? 1 : 0;
  return (
    <Alert tone="danger" title="Departure alarm is ringing">
      <div className="flex flex-wrap gap-1.5 pt-1">
        <Badge tone="green">{inBus} in the bus</Badge>
        <Badge tone="amber">{running} running (2 min hold)</Badge>
        <Badge>{OUTSIDE - inBus - running} not back</Badge>
      </div>
    </Alert>
  );
}

const alarm: PracticeScenario<AlarmState> = {
  id: "conductor-alarm",
  title: "Call riders back",
  realHref: "/conductor/manifest",
  initial: { ringing: false, answered: false },
  done: "That is the departure alarm. Practice made no sound and rang no phones.",
  steps: () => [
    {
      coach: `The bus leaves soon and ${OUTSIDE} riders are not on it. Tap “Alarm (${OUTSIDE})”.`,
      screen: ({ state, next }) => (
        <PracticeScreen title="Passenger Manifest">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Boarded" value={`1 / ${RIDERS.length}`} />
            <Stat label="Awaiting" value={OUTSIDE} />
          </div>
          <AlarmBar state={state} target="alarm" onPress={next} />
        </PracticeScreen>
      ),
    },
    {
      coach: `Change the message if you want. Tap “Ring ${OUTSIDE} phones”.`,
      why: "Practice does not ring any phone.",
      screen: ({ set, next }) => (
        <PracticeScreen title="Passenger Manifest">
          <Card className="space-y-3" role="dialog" aria-label="Sound departure alarm">
            <h2 className="text-base font-semibold text-foreground">Sound departure alarm</h2>
            <p className="text-sm text-muted-foreground">
              {OUTSIDE} riders not on the bus will hear an alarm and can answer &ldquo;I&apos;m in the bus&rdquo; or &ldquo;Running to the bus&rdquo; (2 min hold).
            </p>
            <Field label="Message">
              <Textarea rows={3} defaultValue={`${DEMO.bus.label} is about to leave. Please come back and confirm you are on board.`} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="lg" block>
                Cancel
              </Button>
              <PracticeTarget>
                <Button
                  variant="danger"
                  size="lg"
                  block
                  onClick={() => {
                    set({ ringing: true });
                    next();
                  }}
                >
                  Ring {OUTSIDE} phones
                </Button>
              </PracticeTarget>
            </div>
          </Card>
        </PracticeScreen>
      ),
    },
    {
      coach: "The alarm is ringing on their phones. Tap “Got it” to see the answers come in.",
      screen: ({ state, set, next }) => (
        <PracticeScreen title="Passenger Manifest">
          <RingingAlert state={state} />
          <PracticeTarget>
            <Button
              block
              size="lg"
              onClick={() => {
                set({ answered: true });
                next();
              }}
            >
              Got it
            </Button>
          </PracticeTarget>
        </PracticeScreen>
      ),
    },
    {
      coach: "One rider is in the bus, one is running. The bus is leaving: tap “Stop alarm”.",
      why: "“Running to the bus” holds the bus for 2 minutes.",
      screen: ({ state, set, next }) => (
        <PracticeScreen title="Passenger Manifest">
          <RingingAlert state={state} />
          <AlarmBar
            state={state}
            target="stop"
            onPress={() => {
              set({ ringing: false });
              next();
            }}
          />
        </PracticeScreen>
      ),
    },
  ],
};

export const conductorPractice: PracticeScenario<any>[] = [scanPass, manifest, seatMap, alarm];
