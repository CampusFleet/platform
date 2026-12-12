"use client";
import { useEffect } from "react";
import { reportClientError } from "@/lib/client/report-error";

/**
 * Mounted once in the root layout. Reports uncaught browser errors, unhandled promise rejections and
 * our own API calls that answer 500 or more to the developer error inbox. Renders nothing.
 */
export function ErrorReporter() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      // Cross-origin script errors carry no details.
      if (!e.message || e.message === "Script error.") return;
      reportClientError(e.error || new Error(e.message), "window.onerror");
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason;
      if (r?.name === "AbortError") return;
      reportClientError(r instanceof Error ? r : new Error(String(r?.message || r)), "unhandledrejection");
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);

    const original = window.fetch;
    const wrapped: typeof fetch = async (input, init) => {
      const res = await original(input, init);
      try {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        const u = new URL(url, window.location.origin);
        if (res.status >= 500 && u.origin === window.location.origin && u.pathname.startsWith("/api/") && u.pathname !== "/api/client-errors") {
          const method = (init?.method || (typeof input === "object" && "method" in input ? input.method : "GET") || "GET").toUpperCase();
          reportClientError(new Error(`${method} ${u.pathname} answered ${res.status}`), "fetch", undefined, {
            status: res.status,
            request: { method, url: u.pathname, requestId: res.headers.get("x-request-id") },
          });
        }
      } catch {
        /* never break the call */
      }
      return res;
    };
    window.fetch = wrapped;
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      if (window.fetch === wrapped) window.fetch = original;
    };
  }, []);
  return null;
}
