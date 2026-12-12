import { waitUntil } from "@vercel/functions";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { redis } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { fingerprintOf, routePattern } from "./fingerprint";
import { redactValue, scrubText } from "./redact";
import { shouldAlert } from "./alert-rules";

/**
 * Stores one error in the error inbox (server-only; tables from migration 20261219). Never throws and
 * never logs with console.error (that would record itself). Secrets are removed before storing.
 * At most 20 stored events per error per minute (the count still goes up); developers are told about
 * new, reopened and spiking errors, at most once an hour per error.
 */
export interface ErrorInput {
  kind: "server" | "client";
  message: string;
  stack?: string | null;
  method?: string | null;
  path?: string | null;
  query?: string | null;
  status?: number | null;
  requestId?: string | null;
  userId?: string | null;
  role?: string | null;
  userAgent?: string | null;
  logs?: string[];
  /** Request body the handler read (redacted before storing). */
  body?: unknown;
  extra?: Record<string, unknown>;
}

const db = supabaseAdmin as any;
const warn = (...a: unknown[]) => console.warn("[error-inbox]", ...a);

async function allowStore(fp: string): Promise<boolean> {
  if (!redis) return true;
  try {
    const key = `err:rl:${fp}:${Math.floor(Date.now() / 60_000)}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 120);
    return n <= 20;
  } catch {
    return true;
  }
}

async function alertDevelopers(fp: string, message: string, path: string | null, reason: string) {
  if (redis) {
    const ok = await redis.set(`err:alerted:${fp}`, "1", { nx: true, ex: 3600 }).catch(() => "OK");
    if (ok !== "OK") return;
  }
  const { data: devs } = await db.from("users").select("id").eq("role", "developer");
  if (!devs?.length) return;
  await notifyUsers(
    devs.map((d: { id: string }) => d.id),
    {
      title: `${reason}: ${message.slice(0, 80)}`,
      message: `${path || "No page"} · open the developer inbox to see the request.`,
      type: "DEV_ERROR",
      url: `/developer?fp=${encodeURIComponent(fp)}`,
    }
  );
}

async function store(input: ErrorInput): Promise<void> {
  const message = scrubText(String(input.message || "Error")).slice(0, 2000);
  const path = input.path ? routePattern(input.path) : null;
  const fp = fingerprintOf({ kind: input.kind, message, stack: input.stack, path });
  let campusId: string | null = null;
  if (input.userId) {
    const { data } = await db.from("users").select("campus_id").eq("id", input.userId).maybeSingle();
    campusId = data?.campus_id ?? null;
  }
  const event = {
    kind: input.kind,
    message,
    stack: input.stack ? scrubText(input.stack).slice(0, 8000) : null,
    method: input.method || null,
    path: input.path ? input.path.slice(0, 300) : null,
    query: input.query ? scrubText(input.query).slice(0, 1000) : null,
    status: input.status ?? null,
    requestId: input.requestId || null,
    region: process.env.VERCEL_REGION || null,
    deployment: process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || null,
    userId: input.userId || null,
    role: input.role || null,
    campusId,
    userAgent: input.userAgent ? input.userAgent.slice(0, 300) : null,
    logs: (input.logs || []).slice(-50).map((l) => scrubText(l).slice(0, 1000)),
    extra: input.extra || input.body !== undefined ? redactValue({ ...(input.extra || {}), ...(input.body !== undefined ? { body: input.body } : {}) }) : null,
  };
  if (process.env.ERROR_INBOX_DEBUG === "1") {
    // Local check of the capture without a database: print what would be stored (no secrets in it).
    warn("debug", JSON.stringify({ fp, kind: event.kind, method: event.method, path: event.path, role: event.role, requestId: event.requestId, logs: event.logs.length, message: event.message.slice(0, 120), extra: event.extra }));
    return;
  }
  const { data, error } = await db.rpc("record_error_event", { p_fingerprint: fp, p_event: event, p_store: await allowStore(fp) });
  if (error) {
    if (error.code !== "PGRST202") warn("store failed:", error.code || error.message);
    return;
  }
  if (data && shouldAlert(data)) await alertDevelopers(fp, message, path, data.isNew ? "New error" : data.reopened ? "Error is back" : "Error spike");
}

/** Records the error after the response (waitUntil). */
export function recordError(input: ErrorInput): void {
  const p = store(input).catch((e) => warn("record failed:", (e as Error)?.message));
  try {
    waitUntil(p);
  } catch {
    /* outside a request: the promise still runs */
  }
}
