"use client";

import React, { useMemo, useState } from "react";
import { ChevronDown, FlaskConical, Search, ThumbsDown, ThumbsUp } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import type { Guide } from "@/lib/guides/types";
import { resolveText, stepsFor, visible } from "@/lib/guides/types";
import { Button, Card, EmptyState, Input, LinkButton, PageHeader, cn, useToast } from "@/components/ui";
import { PracticePlayer } from "./practice/PracticePlayer";
import { PRACTICE } from "./practice/registry";

/**
 * "How it works" page of one portal: tasks as numbered steps with "Try it" on the real screen, then common
 * questions. Steps follow live settings (only switched-on boarding methods are mentioned).
 */
export function GuidePage({ guide }: { guide: Guide }) {
  const { locks } = useAttendancePolicy();
  const ctx = useMemo(() => ({ locks }), [locks]);
  const toast = useToast();
  const [q, setQ] = useState("");
  const [rated, setRated] = useState<Record<string, boolean>>({});
  const [practicing, setPracticing] = useState<string | null>(null);
  const practiceList = visible(guide.tasks, ctx).filter((t) => t.practiceId && PRACTICE[t.practiceId]);

  const query = q.trim().toLowerCase();
  const tasks = visible(guide.tasks, ctx).filter(
    (t) => !query || t.title.toLowerCase().includes(query) || t.summary.toLowerCase().includes(query) || stepsFor(t, ctx).some((s) => s.toLowerCase().includes(query))
  );
  const faqs = visible(guide.faqs, ctx).filter((f) => !query || f.q.toLowerCase().includes(query) || resolveText(f.a, ctx).toLowerCase().includes(query));

  const rate = (taskId: string, helpful: boolean) => {
    setRated((r) => ({ ...r, [taskId]: helpful }));
    toast(helpful ? "Thanks for telling us." : "Thanks. We will make this clearer.", { tone: "info" });
    void fetch("/api/guides", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "feedback", role: guide.role, taskId, helpful }),
    }).catch(() => {});
  };

  return (
    <div className="max-w-screen-sm mx-auto px-4 py-6 space-y-5">
      <PageHeader title={guide.title} description={guide.intro} />

      {practiceList.length > 0 && (
        <Card className="space-y-3">
          <div className="flex items-start gap-3">
            <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-warning-soft text-warning flex items-center justify-center">
              <FlaskConical className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-foreground">Learn by doing</h2>
              <p className="text-sm text-muted-foreground">Try the main tasks on a practice screen with demo data. Nothing is saved or sent.</p>
            </div>
          </div>
          <Button block size="lg" onClick={() => setPracticing(practiceList[0].practiceId!)}>
            Start practice: {PRACTICE[practiceList[0].practiceId!].title}
          </Button>
          {practiceList.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {practiceList.slice(1).map((t) => (
                <Button key={t.id} variant="secondary" size="sm" onClick={() => setPracticing(t.practiceId!)}>
                  {PRACTICE[t.practiceId!].title}
                </Button>
              ))}
            </div>
          )}
        </Card>
      )}

      <div className="relative">
        <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <label htmlFor="guide-search" className="sr-only">
          Search this guide
        </label>
        <Input id="guide-search" type="search" placeholder="Search, e.g. pass, fee, late" value={q} onChange={(e) => setQ(e.target.value)} className="pl-10" />
      </div>

      <section aria-labelledby="guide-tasks" className="space-y-2">
        <h2 id="guide-tasks" className="text-base font-semibold text-foreground">
          Things you can do
        </h2>
        {tasks.length === 0 && <EmptyState title="Nothing matches">Try another word, or clear the search.</EmptyState>}
        {tasks.map((t, n) => {
          const steps = stepsFor(t, ctx);
          return (
            <details key={t.id} className="group rounded-2xl border border-border bg-card shadow-sm open:shadow-none" open={n === 0 && !query}>
              <summary className="flex cursor-pointer list-none items-center gap-3 p-4 min-h-11 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t.title}</span>
                  <span className="block text-xs text-muted-foreground">{t.summary}</span>
                </span>
                <ChevronDown aria-hidden className="w-5 h-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-4 pb-4 space-y-4">
                <ol className="space-y-2.5">
                  {steps.map((s, k) => (
                    <li key={k} className="flex gap-3 text-sm text-foreground">
                      <span aria-hidden className="w-6 h-6 shrink-0 rounded-full bg-brand-50 dark:bg-brand-950 text-primary text-xs font-semibold flex items-center justify-center tabular-nums">
                        {k + 1}
                      </span>
                      <span className="min-w-0 pt-0.5">{s}</span>
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-2">
                    {t.practiceId && PRACTICE[t.practiceId] && (
                      <Button variant="secondary" onClick={() => setPracticing(t.practiceId!)}>
                        <FlaskConical aria-hidden className="w-4 h-4" /> Practice
                      </Button>
                    )}
                    {t.tryHref && (
                      <LinkButton href={t.tryHref} size="md">
                        {t.tryLabel || "Open the real screen"}
                      </LinkButton>
                    )}
                  </div>
                  <div className="flex items-center gap-1" role="group" aria-label={`Was "${t.title}" helpful?`}>
                    <span className="text-xs text-muted-foreground mr-1">Helpful?</span>
                    {[true, false].map((yes) => {
                      const Icon = yes ? ThumbsUp : ThumbsDown;
                      return (
                        <button
                          key={String(yes)}
                          type="button"
                          aria-pressed={rated[t.id] === yes}
                          aria-label={yes ? "Yes" : "No"}
                          onClick={() => rate(t.id, yes)}
                          className={cn(
                            "w-11 h-11 rounded-xl inline-flex items-center justify-center text-muted-foreground hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            rated[t.id] === yes && "bg-subtle text-primary"
                          )}
                        >
                          <Icon aria-hidden className="w-4 h-4" />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </details>
          );
        })}
      </section>

      {faqs.length > 0 && (
        <section aria-labelledby="guide-faq" className="space-y-2">
          <h2 id="guide-faq" className="text-base font-semibold text-foreground">
            Common questions
          </h2>
          <Card className="p-0 divide-y divide-border">
            {faqs.map((f, k) => (
              <details key={k} className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{f.q}</span>
                  <ChevronDown aria-hidden className="w-4 h-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                </summary>
                <p className="px-4 pb-4 text-sm text-muted-foreground">{resolveText(f.a, ctx)}</p>
              </details>
            ))}
          </Card>
        </section>
      )}

      {practicing && PRACTICE[practicing] && <PracticePlayer scenario={PRACTICE[practicing]} onClose={() => setPracticing(null)} />}

      <p className="text-xs text-muted-foreground">Still stuck? Open Messages from the account menu and ask the transport office.</p>
    </div>
  );
}
