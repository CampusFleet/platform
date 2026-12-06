"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAttendancePolicy } from "@/lib/attendance";
import type { Guide } from "@/lib/guides/types";
import { resolveText, visible } from "@/lib/guides/types";
import { Button, Sheet, buttonClasses, cn } from "@/components/ui";
import { GUIDE_ICONS } from "./icons";

const localKey = (g: Guide) => `campusfleet_guide_${g.role}`;

/**
 * One-time welcome after the first sign-in to a portal: 3–5 cards, Skip on every card, "Show me" opens the real
 * screen. Seen state is stored on the account (/api/guides) and in the browser as a fallback, so it never nags.
 * Mount once in the portal layout: <WelcomeGuide guide={studentGuide} />.
 */
export function WelcomeGuide({ guide }: { guide: Guide }) {
  const { locks } = useAttendancePolicy();
  const ctx = useMemo(() => ({ locks }), [locks]);
  const cards = visible(guide.welcome, ctx);
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);

  useEffect(() => {
    let cancelled = false;
    if (Number(localStorage.getItem(localKey(guide))) >= guide.version) return;
    fetch(`/api/guides?role=${guide.role}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.success) return;
        if (d.seenVersion >= guide.version) localStorage.setItem(localKey(guide), String(d.seenVersion));
        else setOpen(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [guide]);

  const finish = () => {
    setOpen(false);
    localStorage.setItem(localKey(guide), String(guide.version));
    void fetch("/api/guides", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "seen", role: guide.role, version: guide.version }),
    }).catch(() => {});
  };

  if (cards.length === 0) return null;
  const card = cards[Math.min(i, cards.length - 1)];
  const Icon = GUIDE_ICONS[card.icon];
  const last = i >= cards.length - 1;

  return (
    <Sheet
      open={open}
      onClose={finish}
      title={i === 0 ? guide.title : `${i + 1} of ${cards.length}`}
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button variant="ghost" onClick={finish}>
            Skip
          </Button>
          <div className="flex items-center gap-2">
            {i > 0 && (
              <Button variant="secondary" onClick={() => setI(i - 1)}>
                Back
              </Button>
            )}
            <Button onClick={() => (last ? finish() : setI(i + 1))} autoFocus>
              {last ? "Start using the app" : "Next"}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4" aria-live="polite">
        <div aria-hidden className="w-14 h-14 rounded-2xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center">
          <Icon className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-lg font-semibold text-foreground">{card.title}</h3>
          <p className="text-sm text-muted-foreground">{resolveText(card.body, ctx)}</p>
        </div>
        {card.href && (
          <Link href={card.href} onClick={finish} className={buttonClasses({ variant: "secondary", size: "md" })}>
            Show me
          </Link>
        )}
        <div className="flex items-center gap-1.5 pt-1" aria-hidden>
          {cards.map((_, n) => (
            <span key={n} className={cn("h-1.5 rounded-full transition-all", n === i ? "w-6 bg-primary" : "w-1.5 bg-border")} />
          ))}
        </div>
        {last && (
          <Link href={guide.helpHref} onClick={finish} className={buttonClasses({ variant: "ghost", size: "md" })}>
            Practise with demo data first
          </Link>
        )}
        <p className="text-xs text-muted-foreground">
          You can open this guide again any time: account menu → How it works.
        </p>
      </div>
    </Sheet>
  );
}
