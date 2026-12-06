"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, FlaskConical, RotateCcw, X } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { Button, IconButton, LinkButton } from "@/components/ui";
import type { PracticeScenario } from "./types";

/**
 * Full-screen practice run. Banner says nothing is real; progress "Step n of m"; Escape or Exit leaves at any time;
 * the coach line is a polite live region and focus moves to the highlighted control on each step.
 */
export function PracticePlayer<S extends Record<string, unknown>>({ scenario, onClose }: { scenario: PracticeScenario<S>; onClose: () => void }) {
  const { locks } = useAttendancePolicy();
  const ctx = useMemo(() => ({ locks }), [locks]);
  const steps = useMemo(() => scenario.steps(ctx), [scenario, ctx]);
  const [i, setI] = useState(0);
  const [state, setState] = useState<S>(scenario.initial);
  const body = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const finished = i >= steps.length;
  const restart = () => {
    setState(scenario.initial);
    setI(0);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  useEffect(() => {
    requestAnimationFrame(() => {
      const t = body.current?.querySelector<HTMLElement>("[data-practice-target] button, [data-practice-target] a, [data-practice-target] input");
      (t ?? body.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: false });
    });
  }, [i]);

  if (!mounted) return null;
  const step = steps[Math.min(i, steps.length - 1)];
  const coach = step ? (typeof step.coach === "function" ? step.coach(ctx) : step.coach) : "";

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Practice: ${scenario.title}`} className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex items-center gap-3 px-4 h-14 border-b border-border bg-warning-soft pt-[env(safe-area-inset-top)]">
        <FlaskConical aria-hidden className="w-5 h-5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-foreground truncate">Practice: {scenario.title}</p>
          <p className="text-xs text-muted-foreground truncate">Demo data. Nothing you do here is real or saved.</p>
        </div>
        <IconButton label="Exit practice" icon={<X className="w-5 h-5" />} onClick={onClose} />
      </div>

      <div className="h-1 bg-subtle" aria-hidden>
        <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${(Math.min(i, steps.length) / steps.length) * 100}%` }} />
      </div>

      <div ref={body} className="flex-1 overflow-y-auto px-4 py-5">
        {finished ? (
          <div className="max-w-sm mx-auto text-center space-y-4 py-8">
            <div aria-hidden className="w-16 h-16 mx-auto rounded-full bg-success-soft text-success flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h2 className="text-xl font-bold text-foreground">You did it</h2>
            <p className="text-sm text-muted-foreground">{scenario.done}</p>
            <div className="flex flex-col gap-2">
              {scenario.realHref && (
                <LinkButton href={scenario.realHref} size="lg" block onClick={onClose}>
                  Do it for real
                </LinkButton>
              )}
              <Button variant="secondary" block onClick={restart}>
                <RotateCcw aria-hidden className="w-4 h-4" /> Practice again
              </Button>
              <Button variant="ghost" block onClick={onClose}>
                Back to the guide
              </Button>
            </div>
          </div>
        ) : (
          step.screen({ state, set: (p) => setState((s) => ({ ...s, ...p })), next: () => setI((n) => n + 1), ctx })
        )}
      </div>

      {!finished && (
        <div className="border-t border-border bg-card px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
          <div className="max-w-sm mx-auto space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              Step {i + 1} of {steps.length}
            </p>
            <p aria-live="polite" className="text-base font-semibold text-foreground">
              {coach}
            </p>
            {step.why && <p className="text-sm text-muted-foreground">{step.why}</p>}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
