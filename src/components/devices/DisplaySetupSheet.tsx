"use client";
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CheckCircle2, Usb } from "lucide-react";
import { Alert, Button, Sheet, cn, useToast } from "@/components/ui";
import { SETUP_STEP_LABEL, runDisplaySetup, type SetupResult, type SetupStep } from "@/lib/bus-display/shared/setup-flow";
import { usbChipName, type SerialPortLike } from "@/lib/bus-display/shared/serial";
import type { FirmwareRelease } from "@/lib/bus-display/shared/api-types";
import { createDisplaySetupApi } from "./api";
import { BoardLog, useBoardLog } from "./BoardLog";
import { busLabel, clockOffText, setupFailureText } from "@/components/engineer/bus-displays/display-status";
import { CONNECT_TEXT, NO_BOARD_CHOSEN_TEXT, NO_WEB_SERIAL_TEXT, chooseBoard, useWebSerialSupport } from "./web-serial";
import { WiringGuide } from "./DisplayWiringGuide";

export const SETUP_WIZARD_STEPS = ["Wire the board", "Connect", "Install and send the key", "Check the screen"] as const;
type WizardStep = 1 | 2 | 3 | 4;

type Run =
  | { state: "idle" }
  | { state: "running"; step: SetupStep; percent: number | null }
  | { state: "failed"; message: string }
  | { state: "done"; result: SetupResult };

export interface SetupTarget {
  busId: number;
  busNumber: number;
}

const FooterRow = ({ children }: { children: React.ReactNode }) => <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">{children}</div>;

/**
 * Door display setup for one bus: 1 wiring guide, 2 choose the USB port (Web Serial), 3 runDisplaySetup
 * (firmware when needed, sealed key, proof, code check), 4 check the screen. Mount it only while open (state resets).
 * `onClose(changed)`: changed = a setup ran, so the list reloads.
 */
export function DisplaySetupSheet({ target, firmware, onClose }: { target: SetupTarget; firmware: FirmwareRelease | null; onClose: (changed: boolean) => void }) {
  const toast = useToast();
  const serial = useWebSerialSupport();
  const api = useMemo(() => createDisplaySetupApi(), []);
  const log = useBoardLog();
  const ids = useId();
  const [step, setStep] = useState<WizardStep>(1);
  const [port, setPort] = useState<SerialPortLike | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ state: "idle" });
  const changed = useRef(false);
  const runningRef = useRef(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const shownStep = useRef<WizardStep>(step);
  const running = run.state === "running";
  const bus = busLabel(run.state === "done" ? run.result.busNumber : target.busNumber);

  // The pressed button is gone after a step change: move focus to the new step (not on open: the sheet does that).
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    bodyRef.current?.focus();
  }, [step]);

  // Leaving the page now would cut the board off half way through.
  useEffect(() => {
    if (!running) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [running]);

  const start = useCallback(
    async (p: SerialPortLike, reinstall: boolean) => {
      if (runningRef.current) return;
      runningRef.current = true;
      changed.current = true;
      setRun({ state: "running", step: "connect", percent: null });
      // After a failed try the port may still be open; closing a closed port just fails.
      await p.close().catch(() => {});
      const usb = p.getInfo();
      log.add(`USB: ${usbChipName(usb.usbVendorId, usb.usbProductId)}${reinstall ? " · reinstalling the firmware" : ""}`);
      try {
        const result = await runDisplaySetup({
          port: p,
          busId: target.busId,
          firmware,
          api,
          reinstall,
          onStep: (s) => setRun((r) => (r.state === "running" ? { state: "running", step: s, percent: s === "firmware" ? 0 : null } : r)),
          onProgress: (percent) => setRun((r) => (r.state === "running" ? { ...r, percent } : r)),
          onLog: log.add,
        });
        setRun({ state: "done", result });
      } catch (e) {
        setRun({ state: "failed", message: setupFailureText(e) });
      } finally {
        runningRef.current = false;
      }
    },
    [api, firmware, log.add, target.busId]
  );

  // requestPort needs the click's user gesture: nothing is awaited before it.
  const choose = async () => {
    setHint(null);
    setChoosing(true);
    try {
      const p = await chooseBoard();
      if (!p) {
        setHint(NO_BOARD_CHOSEN_TEXT);
        return;
      }
      setPort(p);
      setStep(3);
      void start(p, false);
    } catch (e) {
      setHint(e instanceof Error ? e.message : NO_BOARD_CHOSEN_TEXT);
    } finally {
      setChoosing(false);
    }
  };

  const requestClose = () => {
    if (runningRef.current) {
      toast("Wait until the setup finishes. Keep the board plugged in.", { tone: "info" });
      return;
    }
    onClose(changed.current);
  };

  let footer: React.ReactNode = null;
  if (step === 1) {
    footer = (
      <FooterRow>
        <Button onClick={() => setStep(2)}>Next</Button>
      </FooterRow>
    );
  } else if (step === 2) {
    footer = (
      <FooterRow>
        <Button variant="secondary" onClick={() => setStep(1)}>
          Back
        </Button>
        {serial && (
          <Button onClick={() => void choose()} loading={choosing}>
            <Usb aria-hidden className="w-4 h-4" /> Choose the board
          </Button>
        )}
      </FooterRow>
    );
  } else if (step === 3 && run.state === "failed") {
    footer = (
      <FooterRow>
        <Button
          variant="secondary"
          onClick={() => {
            setHint(null);
            setStep(2);
          }}
        >
          Back
        </Button>
        {firmware && port && (
          <Button variant="secondary" onClick={() => void start(port, true)}>
            Reinstall the firmware
          </Button>
        )}
        {port && <Button onClick={() => void start(port, false)}>Try again</Button>}
      </FooterRow>
    );
  } else if (step === 3 && run.state === "done") {
    footer = (
      <FooterRow>
        <Button onClick={() => setStep(4)}>Next</Button>
      </FooterRow>
    );
  } else if (step === 4) {
    footer = (
      <FooterRow>
        <Button onClick={() => onClose(true)}>Done</Button>
      </FooterRow>
    );
  }

  return (
    <Sheet open onClose={requestClose} title={`Set up ${busLabel(target.busNumber)}'s door display`} footer={footer} className="sm:max-w-2xl">
      <ol aria-label="Setup steps" className="grid grid-cols-4 gap-2 mb-5">
        {SETUP_WIZARD_STEPS.map((label, i) => {
          const n = i + 1;
          const state = n < step ? "done" : n === step ? "current" : "todo";
          return (
            <li key={label} aria-current={state === "current" ? "step" : undefined} className="min-w-0">
              <span aria-hidden className={cn("block h-1.5 rounded-full", state === "todo" ? "bg-subtle" : "bg-primary")} />
              <span id={`${ids}-step-${n}`} className={cn("mt-1.5 block text-xs leading-snug break-words", state === "current" ? "font-semibold text-foreground" : "text-muted-foreground")}>
                {n} {label}
              </span>
              {state === "done" && <span className="sr-only">(done)</span>}
            </li>
          );
        })}
      </ol>

      <div ref={bodyRef} role="group" tabIndex={-1} aria-labelledby={`${ids}-step-${step}`} className="space-y-4 outline-none min-w-0">
        {step === 1 && <WiringGuide />}

        {step === 2 &&
          (serial === false ? (
            <Alert tone="warning">{NO_WEB_SERIAL_TEXT}</Alert>
          ) : serial ? (
            <>
              <div className="flex items-start gap-3">
                <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950/60 text-primary flex items-center justify-center">
                  <Usb className="w-5 h-5" />
                </span>
                <p className="text-sm text-foreground pt-2.5">{CONNECT_TEXT}</p>
              </div>
              {hint && (
                <p role="status" className="text-sm text-muted-foreground">
                  {hint}
                </p>
              )}
            </>
          ) : null)}

        {step === 3 && (
          <>
            {run.state === "running" && (
              <div className="space-y-3">
                <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <span aria-hidden className="w-4 h-4 shrink-0 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                  <span role="status">{SETUP_STEP_LABEL[run.step]}…</span>
                  {run.step === "firmware" && run.percent !== null && (
                    <span aria-hidden className="tabular-nums">
                      {run.percent}%
                    </span>
                  )}
                </p>
                {run.step === "firmware" && run.percent !== null && (
                  <div
                    role="progressbar"
                    aria-label={SETUP_STEP_LABEL.firmware}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={run.percent}
                    className="h-2 rounded-full bg-subtle overflow-hidden"
                  >
                    <div className="h-full rounded-full bg-primary transition-[width] duration-200 ease-out motion-reduce:transition-none" style={{ width: `${run.percent}%` }} />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">Keep the board plugged in until this finishes.</p>
              </div>
            )}
            {run.state === "failed" && <Alert tone="danger">{run.message}</Alert>}
            {run.state === "done" && (
              <Alert tone="success" title={`${bus}'s key is on the display. Nobody can read it, not even this app.`}>
                {run.result.replacedOldDisplay ? "This replaced the old display; its codes no longer work." : undefined}
              </Alert>
            )}
            <BoardLog lines={log.lines} />
          </>
        )}

        {step === 4 && (
          <>
            <p className="text-sm text-foreground">The screen should show {bus} and a QR code that changes every 2 seconds.</p>
            {run.state === "done" && run.result.clockOffsetMs !== null && (
              <p className="flex items-center gap-2 text-sm text-foreground">
                <CheckCircle2 aria-hidden className="w-5 h-5 shrink-0 text-success" />
                Code checked over USB · clock {clockOffText(run.result.clockOffsetMs)}
              </p>
            )}
            <Alert tone="success" title={`${bus}'s door display is ready. Fit it at the door. It works without internet.`} />
          </>
        )}
      </div>
    </Sheet>
  );
}
