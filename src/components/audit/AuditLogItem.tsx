"use client";

import React, { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Badge, Button, cn } from "@/components/ui";
import { describeAction, roleLabel } from "@/lib/audit/actions";
import { entityLabel, formatIst, prettyValue, relativeTime } from "@/lib/audit/format";

export interface AuditRow {
  id: string;
  actor: { name: string; email: string | null; role: string; userId: string | null };
  action: string;
  entity: string | null;
  entityId: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  createdAt: string | null;
}

type Tone = "neutral" | "brand" | "info" | "warning" | "success";
function roleTone(role: string): Tone {
  if (role === "admin") return "brand";
  if (role === "transport_admin" || role === "transport_manager") return "info";
  if (role === "conductor" || role === "driver") return "warning";
  if (role === "teacher" || role === "student") return "success";
  return "neutral";
}

function ValuePanel({ label, value }: { label: string; value: unknown }) {
  const text = prettyValue(value);
  return (
    <div className="min-w-0 space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {text ? (
        <pre className="max-h-72 overflow-auto rounded-xl border border-border bg-subtle p-3 text-xs leading-relaxed text-foreground whitespace-pre-wrap break-words">
          {text}
        </pre>
      ) : (
        <p className="rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground">Nothing recorded</p>
      )}
    </div>
  );
}

export function AuditLogItem({ row, now }: { row: AuditRow; now: number }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const hasDetails = row.oldValue !== null || row.newValue !== null || Boolean(row.reason);
  const absolute = formatIst(row.createdAt);
  const entity = entityLabel(row.entity);

  return (
    <li className="min-w-0 rounded-2xl border border-border bg-card p-4 shadow-sm sm:rounded-none sm:border-0 sm:shadow-none sm:px-5">
      <div className="flex flex-col gap-3 sm:grid sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_auto] sm:items-start sm:gap-4">
        {/* Who */}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-sm font-semibold text-foreground truncate">{row.actor.name}</span>
            <Badge tone={roleTone(row.actor.role)}>{roleLabel(row.actor.role)}</Badge>
          </div>
          {row.actor.email && <p className="mt-0.5 text-xs text-muted-foreground truncate">{row.actor.email}</p>}
        </div>

        {/* What */}
        <div className="min-w-0">
          <p className="text-sm text-foreground">{describeAction(row.action)}</p>
          {(entity || row.entityId) && (
            <p className="mt-0.5 text-xs text-muted-foreground break-all">
              {entity || "Record"}
              {row.entityId && <span className="font-mono"> · {row.entityId}</span>}
            </p>
          )}
        </div>

        {/* When */}
        <div className="flex items-center justify-between gap-3 sm:flex-col sm:items-end sm:justify-start">
          <div className="min-w-0 sm:text-right">
            <time dateTime={row.createdAt ?? undefined} title={absolute} className="text-xs font-medium text-foreground tabular-nums">
              {relativeTime(row.createdAt, now)}
            </time>
            <p className="text-xs text-muted-foreground tabular-nums sm:hidden">{absolute}</p>
          </div>
          {hasDetails && (
            <Button
              variant="ghost"
              size="md"
              className="shrink-0 sm:h-9 sm:px-3 sm:text-xs"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? "Hide changes" : "Show changes"}
              <ChevronDown aria-hidden className={cn("w-4 h-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
            </Button>
          )}
        </div>
      </div>

      {hasDetails && open && (
        <div id={panelId} className="mt-4 space-y-3">
          {row.reason && (
            <p className="text-sm text-foreground">
              <span className="text-xs font-medium text-muted-foreground">Reason: </span>
              {row.reason}
            </p>
          )}
          {(row.oldValue !== null || row.newValue !== null) && (
            <div className="grid gap-3 md:grid-cols-2">
              <ValuePanel label="Before" value={row.oldValue} />
              <ValuePanel label="After" value={row.newValue} />
            </div>
          )}
        </div>
      )}
    </li>
  );
}
