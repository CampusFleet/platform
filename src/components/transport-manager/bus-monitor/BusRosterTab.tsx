"use client";

import React, { useMemo, useState } from "react";
import { Search, Users } from "lucide-react";
import type { BusRosterEntry } from "@/lib/manager/bus-monitor";
import { Badge, Card, CardHeader, EmptyState, Field, Input, Select } from "@/components/ui";
const STATUS_LABEL: Record<string, string> = { BOARDED: "Boarded", ASSIGNED: "Waiting", ALIGHTED: "Alighted", ABSENT: "Absent", NO_SHOW: "No show" };

function fmtTime(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

export function BusRosterTab({
  busNumber,
  roster,
}: {
  busNumber: number;
  roster: BusRosterEntry[];
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "BOARDED" | "ASSIGNED" | "ALIGHTED" | "ABSENT">("ALL");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return roster.filter((r) => {
      if (statusFilter !== "ALL" && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (r.studentName || "").toLowerCase().includes(q) ||
        (r.studentCode || "").toLowerCase().includes(q) ||
        (r.stopName || "").toLowerCase().includes(q) ||
        (r.chosenSeat || "").toLowerCase().includes(q)
      );
    });
  }, [roster, query, statusFilter]);

  return (
    <Card>
      <CardHeader
        icon={<Users className="w-5 h-5" />}
        title={`Today's boarding roster · Bus ${busNumber}`}
        subtitle={`${roster.filter((r) => r.status === "BOARDED" || r.status === "ALIGHTED").length} boarded out of ${roster.length} reservations`}
      />

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_14rem] gap-3 mb-3">
        <Field label="Search passengers">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Student, ID, stop or seat"
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
        <Field label="Status">
        <Select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
        >
          <option value="ALL">All ({roster.length})</option>
          <option value="BOARDED">Boarded ({roster.filter((r) => r.status === "BOARDED").length})</option>
          <option value="ASSIGNED">Waiting ({roster.filter((r) => r.status === "ASSIGNED").length})</option>
          <option value="ALIGHTED">Alighted ({roster.filter((r) => r.status === "ALIGHTED").length})</option>
          <option value="ABSENT">Absent ({roster.filter((r) => r.status === "ABSENT").length})</option>
        </Select>
        </Field>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={<Users className="w-5 h-5" />} title="No passengers match">
          {roster.length === 0 ? "No reservations for this bus today." : "Clear the search or pick another status."}
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {filtered.map((r) => (
            <li
              key={r.id}
              className="p-3 rounded-xl border border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm min-w-0"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-foreground truncate">
                    {r.studentName || "Not set"}
                  </span>
                  {r.studentCode && <span className="text-xs text-muted-foreground">({r.studentCode})</span>}
                  {r.chosenSeat && <Badge tone="blue">Seat {r.chosenSeat}</Badge>}
                </div>
                <p className="text-xs text-muted-foreground truncate">
                  {[r.shiftStart, r.shiftName, r.stopName].filter(Boolean).join(" · ") || "Not set"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {r.boardedAt && <span className="text-xs text-muted-foreground">Boarded {fmtTime(r.boardedAt)}</span>}
                {r.lastSeenAt && <span className="text-xs text-success">Seen {fmtTime(r.lastSeenAt)}</span>}
                <Badge
                  tone={
                    r.status === "BOARDED"
                      ? "green"
                      : r.status === "ALIGHTED"
                      ? "blue"
                      : r.status === "ABSENT" || r.status === "NO_SHOW"
                      ? "amber"
                      : "neutral"
                  }
                >
                  {STATUS_LABEL[r.status] ?? r.status}
                </Badge>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

