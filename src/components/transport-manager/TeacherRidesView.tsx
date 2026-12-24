"use client";
import React, { useEffect, useState } from "react";
import { ArrowLeft, GraduationCap, Search } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Skeleton } from "@/components/ui";
import { TeacherBusSettings } from "@/components/teacher/TeacherBusSettings";
interface Row { userId: string; name: string; email: string | null; routeName: string | null; stopName: string | null; active: boolean }
/** Transport manager → teachers on the bus: see who rides where, and edit a teacher's bus settings. */
export default function TeacherRidesView() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Row | null>(null);
  const load = () =>
    fetch("/api/transport-manager/teacher-rides", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setRows(d.success ? d.teachers : []))
      .catch(() => setRows([]));
  useEffect(() => {
    void load();
  }, []);
  if (editing) {
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <PageHeader
          back={
            <Button variant="ghost" className="-ml-3" onClick={() => { setEditing(null); void load(); }}>
              <ArrowLeft aria-hidden className="w-4 h-4" /> All teachers
            </Button>
          }
          title={editing.name}
          description={editing.email || undefined}
        />
        <TeacherBusSettings userId={editing.userId} />
      </div>
    );
  }
  const shown = (rows || []).filter((r) => !q || `${r.name} ${r.email || ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <PageHeader title="Teachers on the bus" description="Teachers are seated first, in the front teacher seats." />
      <Field label="Search teachers">
        <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or email" autoComplete="off" />
      </Field>
      {!rows && (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}
        </div>
      )}
      {rows && shown.length === 0 && (
        <Card>
          <EmptyState icon={q ? <Search className="w-5 h-5" /> : <GraduationCap className="w-5 h-5" />} title="No teachers found">
            {q ? "Try a different name or clear the search." : "No teacher has bus settings yet."}
          </EmptyState>
        </Card>
      )}
      <ul className="space-y-2">
        {shown.map((r) => (
          <li key={r.userId}>
            <button
              type="button"
              onClick={() => setEditing(r)}
              className="w-full min-h-11 text-left p-3 rounded-2xl bg-card border border-border shadow-sm flex items-center gap-3 min-w-0 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground truncate">{r.name}</p>
                <p className="text-xs text-muted-foreground truncate">{r.routeName ? `${r.routeName} · ${r.stopName || "Stop not set"}` : "No bus set"}</p>
              </div>
              {r.routeName ? <Badge tone={r.active ? "green" : "neutral"}>{r.active ? "Rides" : "Paused"}</Badge> : <Badge>Not set</Badge>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
