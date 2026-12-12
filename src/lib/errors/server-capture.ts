import type { ErrorInput } from "./record";

/**
 * Server error capture (installed once from src/instrumentation.ts, Node runtime only).
 * Next.js 14 has no request-error hook, so console.error is wrapped: every console.error during a request,
 * including Next's own "⨯ Error" for an uncaught route error, is recorded with the request it belongs to
 * (method, path, query, user and role from headers set by src/middleware.ts) and the other log lines of
 * that request, and the request body the handler read (Request.prototype.json / text / formData are wrapped;
 * secrets are removed by record.ts). Recording itself only uses console.warn, so it never records itself.
 */
type Store = { lines: string[]; at: number; body?: unknown };
const LOGS = new Map<string, Store>();
const MAX_REQUESTS = 300;
let installed = false;
let depth = 0;

function fmt(args: unknown[]): string {
  return args
    .map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })()))
    .join(" ")
    .slice(0, 1000);
}

function requestInfo(): Partial<ErrorInput> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { headers } = require("next/headers") as typeof import("next/headers");
    const h = headers();
    return {
      requestId: h.get("x-request-id"),
      method: h.get("x-cf-method"),
      path: h.get("x-cf-path"),
      query: h.get("x-cf-query"),
      userId: h.get("x-user-id"),
      role: h.get("x-user-role"),
      userAgent: h.get("user-agent"),
    };
  } catch {
    return null; // not inside a request
  }
}

function entryFor(requestId: string): Store {
  let s = LOGS.get(requestId);
  if (!s) {
    if (LOGS.size >= MAX_REQUESTS) {
      const oldest = LOGS.keys().next().value;
      if (oldest) LOGS.delete(oldest);
    }
    s = { lines: [], at: Date.now() };
    LOGS.set(requestId, s);
  }
  return s;
}

function remember(requestId: string | null | undefined, level: string, line: string) {
  if (!requestId) return;
  const s = entryFor(requestId);
  if (s.lines.length < 60) s.lines.push(`${new Date().toISOString().slice(11, 23)} ${level} ${line}`);
}

/** Keeps what a route handler read from the request (json / text / formData), for the error report. */
function rememberBody(req: Request, body: unknown) {
  try {
    const id = req.headers.get("x-request-id");
    if (!id) return;
    const s = entryFor(id);
    if (s.body === undefined) s.body = body;
  } catch {
    /* never break the handler */
  }
}

function patchRequestBodies() {
  const proto = Request.prototype as any;
  const json = proto.json;
  const text = proto.text;
  const formData = proto.formData;
  proto.json = async function (this: Request) {
    const v = await json.call(this);
    rememberBody(this, v);
    return v;
  };
  proto.text = async function (this: Request) {
    const v: string = await text.call(this);
    let parsed: unknown = v.length > 20_000 ? `[text ${Math.round(v.length / 1024)} KB]` : v;
    try {
      if (typeof parsed === "string" && /^[[{]/.test(parsed.trim())) parsed = JSON.parse(parsed);
    } catch {
      /* keep text */
    }
    rememberBody(this, parsed);
    return v;
  };
  proto.formData = async function (this: Request) {
    const fd: FormData = await formData.call(this);
    const out: Record<string, string> = {};
    fd.forEach((value, key) => {
      out[key] = typeof value === "string" ? value : `[file ${(value as File).name || ""} ${Math.round(((value as File).size || 0) / 1024)} KB]`;
    });
    rememberBody(this, out);
    return fd;
  };
}

export function installErrorCapture(): void {
  if (installed) return;
  installed = true;
  patchRequestBodies();
  const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const level of ["log", "info", "warn"] as const) {
    console[level] = (...args: unknown[]) => {
      original[level](...args);
      if (depth > 0) return;
      depth++;
      try {
        remember(requestInfo()?.requestId, level, fmt(args));
      } finally {
        depth--;
      }
    };
  }
  console.error = (...args: unknown[]) => {
    original.error(...args);
    if (depth > 0) return;
    if (typeof args[0] === "string" && args[0].startsWith("[error-inbox]")) return;
    depth++;
    try {
      const info = requestInfo();
      const err = args.find((a): a is Error => a instanceof Error) || (args.find((a) => a && typeof a === "object" && "message" in (a as object)) as Error | undefined);
      const text = fmt(args);
      remember(info?.requestId, "error", text);
      const entry = info?.requestId ? LOGS.get(info.requestId) : undefined;
      const logs = entry?.lines ?? [];
      const body = entry?.body;
      // Lazy import: keeps Supabase / Redis out of the instrumentation bundle until an error happens.
      void import("./record").then(({ recordError }) =>
        recordError({
          kind: "server",
          // "Photo proxy error: TypeError: Invalid URL": the text logged before the error, then the error.
          message: err?.message
            ? `${args.filter((x) => typeof x === "string").join(" ").trim()} ${err.name && err.name !== "Error" ? `${err.name}: ` : ""}${err.message}`.trim().slice(0, 1000)
            : text,
          stack: err?.stack ?? null,
          ...info,
          logs: [...logs],
          body,
        })
      );
    } catch {
      /* never break logging */
    } finally {
      depth--;
    }
  };
}

/** The request body a handler read, by request id (tests; the console.error hook reads it directly). */
export function capturedBody(requestId: string): unknown {
  return LOGS.get(requestId)?.body;
}
