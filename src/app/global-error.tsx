"use client";
import { useEffect } from "react";
import { reportClientError } from "@/lib/client/report-error";

/**
 * Replaces the root layout when it crashes, so globals.css and the UI kit may not be loaded.
 * Styles are inline and mirror the design tokens (violet primary, pure-black dark mode, 44 px button).
 */
const CSS = `
  .ge-body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;display:flex;min-height:100dvh;align-items:center;justify-content:center;padding:16px;background:#f4f4f5;color:#18181b}
  .ge-card{max-width:360px;width:100%;text-align:center;background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:24px;box-sizing:border-box}
  .ge-title{font-size:16px;font-weight:600;margin:0 0 4px}
  .ge-text{font-size:14px;color:#52525b;margin:0}
  .ge-btn{margin-top:16px;height:44px;padding:0 16px;border-radius:12px;background:#7c3aed;color:#fff;font-size:14px;font-weight:600;border:0;cursor:pointer}
  .ge-btn:focus-visible{outline:2px solid #7c3aed;outline-offset:2px}
  @media (prefers-color-scheme: dark){
    .ge-body{background:#000;color:#fafafa}
    .ge-card{background:#0a0a0a;border-color:#27272a}
    .ge-text{color:#a1a1aa}
    .ge-btn{background:#a78bfa;color:#000}
    .ge-btn:focus-visible{outline-color:#a78bfa}
  }
`;

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    reportClientError(error, "global-error", error.digest);
  }, [error]);
  return (
    <html lang="en">
      <head>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body className="ge-body">
        <main className="ge-card" role="alert">
          <h1 className="ge-title">Something went wrong</h1>
          <p className="ge-text">The error has been reported. Please try again.</p>
          <button type="button" onClick={reset} className="ge-btn">
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
