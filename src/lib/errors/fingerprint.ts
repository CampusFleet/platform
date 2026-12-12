/**
 * Groups errors of the same kind (pure; tests in src/test/error-inbox.test.ts). Same message (numbers,
 * ids and quoted values replaced), same first app stack frame, same route pattern → same fingerprint.
 */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/\b[a-z]+[-_][a-z0-9]+[-_][a-z0-9-_]{4,}\b/gi, "<id>")
    .replace(/(["'`]).*?\1/g, "$1…$1")
    .replace(/\d+(\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

/** /api/transport-manager/buses/53/live-url → /api/transport-manager/buses/:id/live-url */
export function routePattern(path: string | null | undefined): string {
  if (!path) return "";
  return path
    .split("?")[0]
    .split("/")
    .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f-]{16,}$/i.test(seg) || /[-_].*\d/.test(seg) && seg.length > 12 ? ":id" : seg))
    .join("/")
    .slice(0, 300);
}

/** First stack frame inside the app (src/ or .next/server/app), without line/column numbers. */
export function topFrame(stack: string | null | undefined): string {
  if (!stack) return "";
  const line = stack.split("\n").find((l) => /\bat\b/.test(l) && /(src\/|\/app\/|webpack-internal)/.test(l) && !/node_modules/.test(l));
  return (line || "").replace(/:\d+:\d+\)?$/, "").replace(/\(.*?(src\/|app\/)/, "($1").trim().slice(0, 200);
}

/** 32-bit FNV-1a, hex. Same in every runtime. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function fingerprintOf(e: { kind: string; message: string; stack?: string | null; path?: string | null }): string {
  return `${e.kind}-${hash([e.kind, normalizeMessage(e.message), topFrame(e.stack), routePattern(e.path)].join("|"))}`;
}
