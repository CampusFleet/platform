"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Bug, Copy, RefreshCw, Search } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Segmented, Select, Sheet, Skeleton, useToast } from "@/components/ui";
import { ROLE_LABELS, type AppRole } from "@/lib/security/roles";
import type { ErrorEvent, ErrorGroup } from "@/lib/errors/inbox";
import { useAutoTour } from "@/components/tour/TourProvider";
import { DEV_INBOX_TOUR_ID, devInboxTourSteps } from "@/lib/tours/developer";
import { guideHref } from "@/lib/guides/guide-href";

/**
 * Developer error inbox (/developer). Errors from every role, grouped by kind. Tap one to see the last
 * requests that hit it: method, path, query, user and role, browser, deployment, stack and the server log
 * lines of that request. Secrets were removed before storing. Mark fixed (reopens if it comes back) or ignored.
 */
type Status = "open" | "fixed" | "ignored" | "all";
type Kind = "all" | "server" | "client";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium" });
const roleName = (r: string) => ROLE_LABELS[r as AppRole] ?? (r === "signed out" ? "Signed out" : r);

export function ErrorInboxView({
  initial,
  openFingerprint,
}: {
  initial: { ready: boolean; groups: ErrorGroup[]; roles: Record<string, string[]> };
  openFingerprint: string | null;
}) {
  const toast = useToast();
  const [data, setData] = useState(initial);
  const [status, setStatus] = useState<Status>("open");
  const [kind, setKind] = useState<Kind>("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [openFp, setOpenFp] = useState<string | null>(openFingerprint);
  const [detail, setDetail] = useState<{ group: ErrorGroup; events: ErrorEvent[]; usersHit: number } | null>(null);
  const [eventIdx, setEventIdx] = useState(0);
  useAutoTour(DEV_INBOX_TOUR_ID, devInboxTourSteps, !openFp);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ status, kind, days: "30" });
      if (query.trim()) p.set("q", query.trim());
      const r = await fetch(`/api/developer/errors?${p}`, { cache: "no-store" });
      const d = await r.json();
      if (d.success) setData({ ready: d.ready, groups: d.groups, roles: d.roles });
    } finally {
      setLoading(false);
    }
  }, [status, kind, query]);

  useEffect(() => {
    const t = setTimeout(() => void load(), query ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, query]);

  useEffect(() => {
    if (!openFp) {
      setDetail(null);
      return;
    }
    setDetail(null);
    setEventIdx(0);
    void fetch(`/api/developer/errors?fp=${encodeURIComponent(openFp)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => d.success && setDetail(d));
  }, [openFp]);

  const setGroupStatus = async (fp: string, next: "open" | "fixed" | "ignored") => {
    const r = await fetch("/api/developer/errors", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fingerprint: fp, status: next }) });
    const d = await r.json().catch(() => ({}));
    if (!d.success) return toast(d.error || "Could not change the status.", { tone: "error" });
    toast(next === "fixed" ? "Marked fixed. It reopens if it happens again." : next === "ignored" ? "Ignored. No more alerts for it." : "Reopened.", { tone: "success" });
    setOpenFp(null);
    void load();
  };

  const ev = detail?.events[eventIdx] ?? null;
  const copyReport = () => {
    if (!detail || !ev) return;
    const text = [
      `${detail.group.message}`,
      `${ev.method || ""} ${ev.path || ""}${ev.query ? `?${ev.query}` : ""}  status ${ev.status ?? "not known"}`,
      `role ${ev.role || "signed out"} · request ${ev.requestId || "not known"} · ${ev.deployment || ""} ${ev.region || ""}`,
      `when ${when(ev.createdAt)} · ${ev.userAgent || ""}`,
      "",
      ev.stack || "(no stack)",
      "",
      ...(ev.logs || []),
      ...(ev.extra && "body" in ev.extra ? ["", "body:", JSON.stringify(ev.extra.body, null, 2)] : []),
    ].join("\n");
    void navigator.clipboard?.writeText(text).then(() => toast("Copied for a bug report.", { tone: "success" }));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Errors"
        description="Errors from every role."
        info={{ text: "Each error shows the request that caused it. Secrets are removed before saving, and errors are kept for 30 days.", href: guideHref("developer") }}
        actions={
          <Button data-tour="dev-inbox-refresh" variant="secondary" onClick={load} loading={loading}>
            {!loading && <RefreshCw aria-hidden className="w-4 h-4" />} Refresh
          </Button>
        }
      />
      {!data.ready && (
        <Alert tone="warning" title="Database update needed">
          The inbox needs <code className="font-mono">20261219_error_inbox.sql</code>. Until then errors are only in the Vercel logs.
        </Alert>
      )}
      <div data-tour="dev-inbox-filters" className="flex flex-col lg:flex-row gap-3 lg:items-end">
        <Field label="Search messages" className="flex-1">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9" autoComplete="off" />
          </div>
        </Field>
        <Segmented<Status>
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "open", label: "Open" },
            { value: "fixed", label: "Fixed" },
            { value: "ignored", label: "Ignored" },
            { value: "all", label: "All" },
          ]}
        />
        <Segmented<Kind>
          label="Where"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "All" },
            { value: "server", label: "Server" },
            { value: "client", label: "Browser" },
          ]}
        />
      </div>

      {data.groups.length === 0 ? (
        <Card>
          <EmptyState icon={<Bug className="w-5 h-5" />} title={status === "open" ? "No open errors" : "No errors here"}>
            New errors appear here and you get a notification.
          </EmptyState>
        </Card>
      ) : (
        <ul data-tour="dev-inbox-first" className="space-y-2">
          {data.groups.map((g) => (
            <li key={g.fingerprint}>
              <button
                type="button"
                onClick={() => setOpenFp(g.fingerprint)}
                className="w-full text-left p-4 rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring space-y-2"
              >
                <div className="flex items-start justify-between gap-3 min-w-0">
                  <p className="text-sm font-semibold text-foreground break-words min-w-0">{g.message}</p>
                  <Badge tone={g.count >= 10 ? "red" : "neutral"}>{g.count}×</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <Badge tone={g.kind === "server" ? "blue" : "brand"}>{g.kind === "server" ? "Server" : "Browser"}</Badge>
                  {g.status !== "open" && <Badge tone={g.status === "fixed" ? "green" : "neutral"}>{g.status === "fixed" ? "Fixed" : "Ignored"}</Badge>}
                  {(data.roles[g.fingerprint] || []).map((r) => (
                    <Badge key={r} tone="neutral">{roleName(r)}</Badge>
                  ))}
                  <span className="truncate">{g.path || "No page"}</span>
                  <span>· last {when(g.lastSeen)}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      <Sheet
        open={Boolean(openFp)}
        onClose={() => setOpenFp(null)}
        title={detail ? "Error details" : "Loading…"}
        className="sm:max-w-3xl"
        footer={
          detail && (
            <div className="grid grid-cols-3 gap-2">
              {detail.group.status === "open" ? (
                <>
                  <Button variant="secondary" onClick={() => setGroupStatus(detail.group.fingerprint, "ignored")}>Ignore</Button>
                  <Button variant="secondary" onClick={copyReport}>
                    <Copy aria-hidden className="w-4 h-4" /> Copy
                  </Button>
                  <Button onClick={() => setGroupStatus(detail.group.fingerprint, "fixed")}>Mark fixed</Button>
                </>
              ) : (
                <>
                  <Button variant="secondary" onClick={copyReport}>
                    <Copy aria-hidden className="w-4 h-4" /> Copy
                  </Button>
                  <span />
                  <Button onClick={() => setGroupStatus(detail.group.fingerprint, "open")}>Reopen</Button>
                </>
              )}
            </div>
          )
        }
      >
        {!detail ? (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-6 rounded-xl" />
            <Skeleton className="h-40 rounded-xl" />
          </div>
        ) : (
          <div className="space-y-4 min-w-0">
            <div className="space-y-1">
              <p className="text-base font-semibold text-foreground break-words">{detail.group.message}</p>
              <p className="text-xs text-muted-foreground">
                {detail.group.count} times · {detail.usersHit} {detail.usersHit === 1 ? "person" : "people"} · first {when(detail.group.firstSeen)} · last{" "}
                {when(detail.group.lastSeen)}
              </p>
            </div>
            {detail.events.length > 1 && (
              <Field label={`Occurrence (${detail.events.length} latest kept)`}>
                <Select value={eventIdx} onChange={(e) => setEventIdx(Number(e.target.value))}>
                  {detail.events.map((e, i) => (
                    <option key={e.id} value={i}>
                      {when(e.createdAt)} · {e.role ? roleName(e.role) : "Signed out"}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {ev && (
              <>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-sm">
                  {[
                    ["Request", `${ev.method || ""} ${ev.path || "Not known"}`],
                    ["Query", ev.query || "None"],
                    ["Status", ev.status != null ? String(ev.status) : "Not known"],
                    ["Who", ev.userId ? `${ev.userName || "Name not set"} (${ev.role ? roleName(ev.role) : "role not known"})` : "Signed out"],
                    ["Campus", ev.campusId || "Not set"],
                    ["Request id", ev.requestId || "Not known"],
                    ["Deployment", [ev.deployment, ev.region].filter(Boolean).join(" · ") || "Not known"],
                    ["Browser", ev.userAgent || "Not known"],
                  ].map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs font-medium text-muted-foreground">{k}</dt>
                      <dd className="text-foreground break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
                {ev.extra && "body" in ev.extra && (
                  <div>
                    <h3 className="text-xs font-semibold text-muted-foreground mb-1">Request body (secrets removed)</h3>
                    <pre className="text-xs bg-subtle rounded-xl p-3 overflow-x-auto max-h-60 whitespace-pre-wrap break-words">{JSON.stringify(ev.extra.body, null, 2)}</pre>
                  </div>
                )}
                {ev.extra && Object.keys(ev.extra).some((k) => k !== "body") && (
                  <div>
                    <h3 className="text-xs font-semibold text-muted-foreground mb-1">Details</h3>
                    <pre className="text-xs bg-subtle rounded-xl p-3 overflow-x-auto max-h-48 whitespace-pre-wrap break-words">
                      {JSON.stringify(Object.fromEntries(Object.entries(ev.extra).filter(([k]) => k !== "body")), null, 2)}
                    </pre>
                  </div>
                )}
                <div>
                  <h3 className="text-xs font-semibold text-muted-foreground mb-1">Stack</h3>
                  <pre className="text-xs bg-subtle rounded-xl p-3 overflow-x-auto max-h-72 whitespace-pre">{ev.stack || "No stack trace"}</pre>
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-muted-foreground mb-1">Server log of this request</h3>
                  <pre className="text-xs bg-subtle rounded-xl p-3 overflow-x-auto max-h-72 whitespace-pre">{ev.logs.length ? ev.logs.join("\n") : "No log lines"}</pre>
                </div>
              </>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
