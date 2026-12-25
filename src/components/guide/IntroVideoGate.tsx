"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { GuideRole } from "@/lib/guides/types";
import { introRoleOfPath, shouldShowIntro } from "@/lib/guides/intro-video";
import { GUIDE_VIDEO_VERSION, guideVideoFor, introVideoLocalKey } from "@/lib/guides/videos";
import { useTour } from "@/components/tour/TourProvider";
import { Button, Sheet } from "@/components/ui";
import { GuideVideo } from "./GuideVideo";

const HOLD_KEY = "intro-video";
/** Give up waiting for the seen check after this long, so tours are never blocked by a slow network. */
const SAFETY_MS = 4000;

/**
 * One-time "How the portal works" video when someone first opens their portal (every account that has not seen
 * the current version, existing users too). Holds coach-mark tours while it checks and while it is open.
 * Seen = localStorage `campusfleet_intro_video_<role>_v<version>`, else GET /api/guides?role= (`seenVersion`).
 * Closing in any way (button, X, Escape, backdrop) stores the version: POST /api/guides {action:"seen"}.
 * The Terms dialog (z-[100]) stays above this sheet (z-50).
 */
export function IntroVideoGate() {
  const pathname = usePathname() || "/";
  const role = introRoleOfPath(pathname);
  const { holdTours } = useTour();
  const [open, setOpen] = useState<GuideRole | null>(null);
  const [ended, setEnded] = useState(false);
  const checked = useRef(new Set<GuideRole>());
  const holding = useRef(false);

  const release = useCallback(() => {
    if (!holding.current) return;
    holding.current = false;
    holdTours(HOLD_KEY, false);
  }, [holdTours]);

  useEffect(() => {
    if (!role || checked.current.has(role)) return;
    checked.current.add(role);
    const key = introVideoLocalKey(role);
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      /* storage blocked: ask the server */
    }
    holding.current = true;
    holdTours(HOLD_KEY, true);
    let gaveUp = false;
    const safety = setTimeout(() => {
      gaveUp = true;
      release();
    }, SAFETY_MS);
    fetch(`/api/guides?role=${encodeURIComponent(role)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d) => {
        clearTimeout(safety);
        if (gaveUp) return; // tours may already run; show it on a later visit instead of on top of them
        const seenVersion = Number(d?.seenVersion) || 0;
        if (d?.success && shouldShowIntro({ path: window.location.pathname, seenVersion, version: GUIDE_VIDEO_VERSION })) {
          setEnded(false);
          setOpen(role);
          return;
        }
        if (d?.success && seenVersion >= GUIDE_VIDEO_VERSION) {
          try {
            localStorage.setItem(key, "1");
          } catch {}
        }
        release();
      })
      .catch(() => {
        clearTimeout(safety);
        release();
      });
  }, [role, holdTours, release]);

  // Never leave tours held if the layout unmounts.
  useEffect(() => () => release(), [release]);

  const close = () => {
    const r = open;
    if (!r) return;
    try {
      localStorage.setItem(introVideoLocalKey(r), "1");
    } catch {}
    void fetch("/api/guides", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "seen", role: r, version: GUIDE_VIDEO_VERSION }),
    }).catch(() => {});
    setOpen(null);
    release();
  };

  if (!open) return null;
  return (
    <Sheet
      open
      onClose={close}
      title="How the portal works"
      className="sm:max-w-3xl"
      footer={
        <Button block size="lg" onClick={close}>
          {ended ? "Continue" : "Start using the portal"}
        </Button>
      }
    >
      <GuideVideo video={guideVideoFor(open)} onEnded={() => setEnded(true)} />
    </Sheet>
  );
}
