"use client";

import React, { useMemo, useState } from "react";
import { Search, Users } from "lucide-react";
import type { BusRosterEntry } from "@/lib/manager/bus-monitor";
import { Badge, Card, CardHeader, EmptyState } from "@/components/ui";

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
        title={`Today's Boarding Roster · Bus ${busNumber}`}
        subtitle={`${roster.filter((r) => r.status === "BOARDED" || r.status === "ALIGHTED").length} boarded out of ${roster.length} reservations`}
      />

      <div className="flex flex-col sm:flex-row gap-2 mb-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search student, ID, stop, seat..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as any)}
          className="px-3 py-2 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 text-xs font-semibold"
        >
          <option value="ALL">All ({roster.length})</option>
          <option value="BOARDED">Boarded ({roster.filter((r) => r.status === "BOARDED").length})</option>
          <option value="ASSIGNED">Waiting ({roster.filter((r) => r.status === "ASSIGNED").length})</option>
          <option value="ALIGHTED">Alighted ({roster.filter((r) => r.status === "ALIGHTED").length})</option>
          <option value="ABSENT">Absent ({roster.filter((r) => r.status === "ABSENT").length})</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState icon={<Users className="w-7 h-7" />} title="No passengers match">
          {roster.length === 0 ? "No reservations generated for this bus today." : "Try clearing your filter or search."}
        </EmptyState>
      ) : (
        <div className="space-y-2">
          {filtered.map((r) => (
            <div
              key={r.id}
              className="p-3 rounded-xl border border-gray-200 dark:border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-bold text-gray-900 dark:text-white truncate">
                    {r.studentName || "Not set"}
                  </span>
                  {r.studentCode && <span className="text-gray-500 font-mono">({r.studentCode})</span>}
                  {r.chosenSeat && <Badge tone="blue">Seat {r.chosenSeat}</Badge>}
                </div>
                <p className="text-gray-500 truncate">
                  {[r.shiftStart, r.shiftName, r.stopName].filter(Boolean).join(" · ") || "Not set"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {r.boardedAt && <span className="text-[11px] text-gray-500">Boarded {fmtTime(r.boardedAt)}</span>}
                {r.lastSeenAt && <span className="text-[11px] text-emerald-600">Seen {fmtTime(r.lastSeenAt)}</span>}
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
                  {r.status}
                </Badge>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

