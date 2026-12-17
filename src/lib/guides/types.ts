import type { ValidationLocksConfig } from "@/lib/types";

/**
 * In-app "How it works" guides (one per portal role). Content lives in src/lib/guides/<role>.ts;
 * rendering in src/components/guide. Rules: plain words, real screens only (tryHref must be an existing route),
 * never mention trip ids/codes to students or teachers, and hide steps for features that are switched off (`when`).
 */
export type GuideRole = "student" | "teacher" | "driver" | "conductor" | "transport_manager" | "transport_admin" | "admin" | "super_admin" | "transport_engineer" | "developer";

/** Live settings a guide may depend on (boarding methods etc.). */
export interface GuideContext {
  locks: ValidationLocksConfig;
}

export interface GuideStep {
  text: string;
  when?: (ctx: GuideContext) => boolean;
}

export interface GuideTask {
  id: string;
  title: string;
  /** One sentence: what this is for. */
  summary: string;
  steps: (string | GuideStep)[];
  /** Real screen that does this task ("Try it"). */
  tryHref?: string;
  tryLabel?: string;
  /** Hide the whole task when its feature is off. */
  when?: (ctx: GuideContext) => boolean;
  /** Steps may be built from live settings instead of a fixed list. */
  dynamicSteps?: (ctx: GuideContext) => string[];
  /** Coach-mark tour id (src/lib/tours/<role>.ts) run on `tryHref` via `?tour=<id>` ("Show me on the screen"). */
  tourId?: string;
}

export interface GuideFaq {
  q: string;
  a: string | ((ctx: GuideContext) => string);
  when?: (ctx: GuideContext) => boolean;
}

export interface WelcomeCard {
  title: string;
  body: string | ((ctx: GuideContext) => string);
  /** "Show me" link to the real screen. */
  href?: string;
  /** lucide icon name rendered by the welcome sheet (see ICONS in WelcomeGuide). */
  icon: "pass" | "map" | "bus" | "pay" | "scan" | "list" | "seat" | "alert" | "camera" | "route" | "users" | "money" | "calendar" | "settings" | "chat" | "sos";
  when?: (ctx: GuideContext) => boolean;
}

export interface Guide {
  role: GuideRole;
  /** Bump when the guide changes a lot: the welcome shows again once. */
  version: number;
  title: string;
  intro: string;
  /** Route of this role's help page, e.g. /portal/help. */
  helpHref: string;
  welcome: WelcomeCard[];
  tasks: GuideTask[];
  faqs: GuideFaq[];
}

export const visible = <T extends { when?: (c: GuideContext) => boolean }>(items: T[], ctx: GuideContext) => items.filter((i) => !i.when || i.when(ctx));

export function stepsFor(task: GuideTask, ctx: GuideContext): string[] {
  if (task.dynamicSteps) return task.dynamicSteps(ctx);
  return task.steps.flatMap((s) => (typeof s === "string" ? [s] : !s.when || s.when(ctx) ? [s.text] : []));
}

export const resolveText = (t: string | ((c: GuideContext) => string), ctx: GuideContext) => (typeof t === "function" ? t(ctx) : t);
