/**
 * Sends a browser error to /api/client-errors (developer error inbox). Never throws.
 * At most 10 reports per page load, and each message once.
 */
let sent = 0;
const seen = new Set<string>();

export function reportClientError(
  error: unknown,
  where: string,
  digest?: string,
  extra?: { status?: number; request?: { method?: string; url?: string; requestId?: string | null } }
) {
  try {
    const e = error as { message?: string; stack?: string };
    const message = e?.message || String(error);
    const key = `${where}|${message}`;
    if (sent >= 10 || seen.has(key)) return;
    seen.add(key);
    sent++;
    const body = JSON.stringify({
      message,
      stack: e?.stack,
      digest,
      where,
      path: typeof window !== "undefined" ? window.location.pathname : undefined,
      query: typeof window !== "undefined" ? window.location.search : undefined,
      ...extra,
    });
    if (typeof navigator !== "undefined" && navigator.sendBeacon) {
      navigator.sendBeacon("/api/client-errors", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/client-errors", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true });
    }
  } catch {
    /* ignore */
  }
}
