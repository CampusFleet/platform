"use client";
import React, { useCallback, useEffect, useState } from "react";
import { Warehouse } from "lucide-react";
import { Badge, Card, CardHeader } from "@/components/ui";
/**
 * Today's trips → buses freed by a live merge that wait at their depot until a later run's chart lock
 * (GET /api/transport-manager/standby, src/lib/fleet/standby-server.ts). Hidden when there are none.
 */
type Row = { id: string; busNumber: string; status: "STANDBY" | "CALLED" | "RELEASED" | "CANCELLED"; run: string; routeName: string | null; note: string };
const STATUS: Record<Row["status"], { label: string; tone: "amber" | "blue" | "green" | "neutral" }> = {
  STANDBY: { label: "Standby", tone: "amber" },
  CALLED: { label: "Called in", tone: "blue" },
  RELEASED: { label: "Not needed", tone: "green" },
  CANCELLED: { label: "Ended", tone: "neutral" },
};
export function StandbyBusesCard({ date }: { date: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const load = useCallback(() => {
    fetch(`/api/transport-manager/standby?date=${date}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => d?.success && setRows(d.standby || []))
      .catch(() => undefined);
  }, [date]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  if (!rows.length) return null;
  return (
    <Card>
      <CardHeader icon={<Warehouse className="w-5 h-5" />} title="Standby buses" subtitle="Freed by a merge; decided when the run's chart locks" />
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start gap-2 min-w-0 rounded-xl bg-subtle p-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{r.note}</p>
              <p className="text-xs text-muted-foreground truncate">
                {r.run}
                {r.routeName ? ` · ${r.routeName}` : ""}
              </p>
            </div>
            <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}
