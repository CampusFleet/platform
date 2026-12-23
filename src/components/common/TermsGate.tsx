"use client";
import React, { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { ExternalLink, FileText, Mail, Trash2, X } from "lucide-react";
import { Button, Field, IconButton, Input } from "@/components/ui";
import { formatTermsDate, type TermsStatus } from "@/lib/terms";
import { deleteMyAccount } from "@/lib/delete-account-client";

/** Pages where the prompt never shows: signed-out pages, the terms themselves, onboarding (has its own checkbox). */
const SKIP = ["/login", "/terms", "/privacy", "/portal/onboarding", "/account-deleted", "/verify", "/inter-campus/rsvp", "/auth", "/download"];
const skipped = (path: string) => path === "/" || SKIP.some((p) => path === p || path.startsWith(`${p}/`));
const dismissKey = (version: string) => `campusfleet_terms_banner_dismissed:${version}`;
const linkClass = "inline-flex items-center gap-1 font-semibold text-brand-600 underline underline-offset-2";

/**
 * Asks signed-in users to accept the Terms and Conditions (GET/POST /api/terms/status).
 * - Terms in force not accepted → blocking dialog: accept, delete account, or contact us.
 * - Update scheduled and not accepted yet → dismissible banner until the effective date.
 */
export function TermsGate() {
  const pathname = usePathname() || "/";
  const [status, setStatus] = useState<TermsStatus | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState<"accept" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const [bannerHidden, setBannerHidden] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const skip = skipped(pathname);

  useEffect(() => {
    if (skip || checked) return;
    let cancelled = false;
    fetch("/api/terms/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return;
        setChecked(true);
        if (d?.success) setStatus(d as TermsStatus);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [skip, checked]);

  useEffect(() => {
    if (status?.upcoming) {
      try {
        setBannerHidden(sessionStorage.getItem(dismissKey(status.upcoming.version)) === "1");
      } catch {
        /* storage blocked */
      }
    }
  }, [status?.upcoming]);

  const mustAccept = Boolean(status?.mustAccept && status.current);
  useEffect(() => {
    if (mustAccept && !skip) headingRef.current?.focus();
  }, [mustAccept, skip]);

  if (skip || !status) return null;

  const accept = async (version: string) => {
    setBusy("accept");
    setError(null);
    try {
      const res = await fetch("/api/terms/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        if (d.code === "TERMS_CHANGED") window.location.reload();
        throw new Error(d.error || "Could not save your acceptance. Please try again.");
      }
      setStatus(d as TermsStatus);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const removeAccount = async () => {
    setBusy("delete");
    setError(null);
    try {
      await deleteMyAccount();
      window.location.replace("/account-deleted");
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const contact = status.contactEmail ? (
    <a href={`mailto:${status.contactEmail}?subject=${encodeURIComponent("Question about the Campus Fleet Terms and Conditions")}`} className={linkClass}>
      <Mail aria-hidden className="w-4 h-4" /> Contact us
    </a>
  ) : null;

  if (mustAccept && status.current) {
    const cur = status.current;
    return (
      <div className="fixed inset-0 z-[100] bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-gate-title"
          className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto bg-card text-foreground rounded-t-2xl sm:rounded-2xl border border-border p-5 space-y-4 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]"
        >
          <div className="flex items-center gap-2">
            <FileText aria-hidden className="w-5 h-5 text-brand-600" />
            <h2 id="terms-gate-title" ref={headingRef} tabIndex={-1} className="text-lg font-bold focus:outline-none">
              {deleting ? "Delete your account?" : "We've updated our Terms and Conditions"}
            </h2>
          </div>
          {!deleting ? (
            <>
              <p className="text-sm text-muted-foreground">
                In force since {formatTermsDate(cur.effectiveAt)} (version {cur.version}). Please read and accept them to keep using Campus Fleet.
              </p>
              <div className="rounded-xl bg-subtle border border-border p-3 text-sm">
                <p className="font-semibold mb-1">What changed</p>
                <p className="whitespace-pre-line">{cur.summary}</p>
              </div>
              <a href={`/terms?v=${encodeURIComponent(cur.version)}`} target="_blank" rel="noreferrer" className={linkClass}>
                Read the full terms <ExternalLink aria-hidden className="w-4 h-4" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
              <Button block size="lg" onClick={() => accept(cur.version)} loading={busy === "accept"} disabled={busy !== null}>
                I agree to the updated terms
              </Button>
              <p className="text-sm text-muted-foreground">
                Don&apos;t agree? You can delete your account, which also deletes your Face ID data{contact ? ", or contact us with questions." : "."}
              </p>
              <div className="flex flex-wrap items-center gap-4">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setTyped("");
                    setError(null);
                    setDeleting(true);
                  }}
                  disabled={busy !== null}
                >
                  <Trash2 aria-hidden className="w-4 h-4" /> Delete my account
                </Button>
                {contact}
              </div>
            </>
          ) : (
            <>
              <p className="text-sm">
                This permanently deletes your profile, pass, bookings, boarding history and Face ID data, and signs you out on all devices. It can&apos;t be undone.
              </p>
              <Field label="Type DELETE to confirm">
                <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={removeAccount} loading={busy === "delete"} disabled={busy !== null || typed.trim().toUpperCase() !== "DELETE"}>
                  Permanently delete
                </Button>
                <Button variant="secondary" onClick={() => setDeleting(false)} disabled={busy !== null}>
                  Back
                </Button>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm font-medium text-danger">
              {error}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (status.upcomingPending && status.upcoming && !bannerHidden) {
    const up = status.upcoming;
    return (
      <div role="status" className="fixed z-[90] inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5rem)] sm:bottom-4 sm:left-auto sm:right-4 sm:max-w-sm bg-card text-foreground border border-border shadow-lg rounded-2xl p-4 space-y-2">
        <div className="flex items-start gap-2">
          <p className="text-sm font-semibold flex-1">Our Terms and Conditions change on {formatTermsDate(up.effectiveAt)}.</p>
          <IconButton
            label="Hide this message"
            icon={<X className="w-4 h-4" />}
            className="-m-1"
            onClick={() => {
              setBannerHidden(true);
              try {
                sessionStorage.setItem(dismissKey(up.version), "1");
              } catch {
                /* storage blocked */
              }
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a href={`/terms?v=${encodeURIComponent(up.version)}`} target="_blank" rel="noreferrer" className={linkClass}>
            Review changes<span className="sr-only"> (opens in a new tab)</span>
          </a>
          <Button size="md" variant="secondary" onClick={() => accept(up.version)} loading={busy === "accept"} disabled={busy !== null}>
            Accept now
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        )}
      </div>
    );
  }
  return null;
}
