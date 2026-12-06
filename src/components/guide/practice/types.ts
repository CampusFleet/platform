import type React from "react";
import type { GuideContext } from "@/lib/guides/types";

/**
 * A practice run: a short scripted task on demo data. Each step shows a mock screen built from the UI kit and a
 * coach line; the step moves on when the user does the action (tapping a <PracticeTarget>), never on a timer.
 * Screens must not call fetch, the store, the router or any API: practice changes nothing real.
 */
export interface PracticeApi<S> {
  state: S;
  set: (patch: Partial<S>) => void;
  /** Go to the next step (call from the highlighted control). */
  next: () => void;
  ctx: GuideContext;
}

export interface PracticeStep<S> {
  /** What to do now, one short sentence ("Tap Show my pass"). Read aloud by screen readers. */
  coach: string | ((ctx: GuideContext) => string);
  /** Why it matters, optional, shown smaller. */
  why?: string;
  screen: (api: PracticeApi<S>) => React.ReactNode;
}

export interface PracticeScenario<S = Record<string, unknown>> {
  id: string;
  title: string;
  /** Real screen to open after finishing ("Do it for real"). */
  realHref?: string;
  initial: S;
  steps: (ctx: GuideContext) => PracticeStep<S>[];
  /** Shown on the finish screen. */
  done: string;
}
