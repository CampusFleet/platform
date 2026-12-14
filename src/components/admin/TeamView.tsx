"use client";
import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Building2, Search, Users } from "lucide-react";
import { Alert, Badge, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, Segmented, Sheet, useToast } from "@/components/ui";
import { ROLE_LABELS, type AppRole } from "@/lib/security/roles";
import type { TeamData, TeamPerson } from "@/lib/admin/team";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ADMIN_TEAM_TOUR_ID, adminTeamTourSteps } from "@/lib/tours/admin";

/**
 * Team and campuses (/owner/team and /admin/team). The owner gives campuses to administrators;
 * an administrator gives their own campuses to transport engineers, transport admins and managers.
 * Roles themselves are changed on the Accounts page (`accountsHref`).
 */
export function TeamView({ initial, isOwner, accountsHref = "/admin/users" }: { initial: TeamData; isOwner: boolean; accountsHref?: string }) {
  const toast = useToast();
  const [team, setTeam] = useState(initial);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [editing, setEditing] = useState<TeamPerson | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  useAutoTour(ADMIN_TEAM_TOUR_ID, adminTeamTourSteps, !editing);

  const campusName = useMemo(() => new Map(team.campuses.map((c) => [c.id, c.name])), [team.campuses]);
  const roles = useMemo(() => Array.from(new Set(team.people.map((p) => p.role))), [team.people]);
  const shown = team.people.filter(
    (p) =>
      (roleFilter === "ALL" || p.role === roleFilter) &&
      (!query.trim() || `${p.name} ${p.email || ""}`.toLowerCase().includes(query.trim().toLowerCase()))
  );

  const open = (p: TeamPerson) => {
    setEditing(p);
    setPicked(p.campusIds.filter((c) => campusName.has(c)));
  };

  const save = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      // Campuses the viewer cannot give are kept by the server; send only the ones shown here.
      const res = await fetch("/api/admin/team", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: editing.id, campusIds: picked }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "Could not save the campuses.");
      setTeam(data.team);
      toast(`${editing.name} now works on ${picked.length ? picked.map((c) => campusName.get(c)).join(", ") : "no campus"}.`, { tone: "success" });
      setEditing(null);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-4 py-2">
      <PageHeader
        title="Team and campuses"
        description={
          isOwner
            ? "Give each administrator their campuses. They then give those campuses to their engineers and transport staff."
            : "Give your campuses to transport engineers, transport admins and transport managers. Change roles on the Accounts page."
        }
      />
      {(["admin", "transport_admin", "transport_engineer"] as const).map((role) => {
        const names = team.gaps.filter((g) => g.role === role).map((g) => g.name);
        if (!names.length) return null;
        const text = {
          admin: { title: "Campuses without an administrator", body: "has nobody to manage accounts and campus details. Give the campus to an administrator below." },
          transport_admin: { title: "Campuses without a transport admin", body: "has nobody to set up buses, routes and shifts. Give the campus to a transport admin below." },
          transport_engineer: { title: "Campuses without a transport engineer", body: "has nobody to change transit settings, cameras or readers. Give the campus to a transport engineer below." },
        }[role];
        return (
          <Alert key={role} tone="warning" title={text.title}>
            {names.join(", ")} {text.body}
          </Alert>
        );
      })}
      {!team.ready && (
        <Alert tone="warning" title="Database update needed">
          Campus assignments need <code className="font-mono">20261216_user_campuses.sql</code>. Until it is applied, everyone sees every campus.
        </Alert>
      )}
      {!isOwner && team.campuses.length === 0 && team.ready && (
        <Alert tone="info" title="No campus yet">
          The owner has not given you a campus yet, so you have none to give.
        </Alert>
      )}
      <div data-tour="admin-team-filters" className="flex flex-col sm:flex-row gap-3 sm:items-end">
        <Field label="Search" className="flex-1">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or email" className="pl-9" autoComplete="off" />
          </div>
        </Field>
        <div className="min-w-0">
          <Segmented
            label="Role"
            value={roleFilter}
            onChange={setRoleFilter}
            options={[{ value: "ALL", label: "All" }, ...roles.map((r) => ({ value: r, label: ROLE_LABELS[r as AppRole] ?? r }))]}
          />
        </div>
      </div>

      {shown.length === 0 ? (
        <Card>
          <EmptyState icon={<Users className="w-5 h-5" />} title={team.people.length ? "Nobody matches" : "Nobody to assign yet"}>
            {team.people.length ? (
              "Try another search or role."
            ) : (
              <>
                Give someone a role first on the <Link href={accountsHref} className="text-primary font-medium hover:underline">Accounts</Link> page.
              </>
            )}
          </EmptyState>
        </Card>
      ) : (
        <ul data-tour="admin-team-person" className="grid gap-2 sm:grid-cols-2">
          {shown.map((p) => (
            <li key={p.id} className="min-w-0">
              <button
                type="button"
                onClick={() => open(p)}
                className="w-full text-left p-4 rounded-2xl bg-card border border-border shadow-sm hover:border-primary/50 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring space-y-2"
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="text-base font-semibold text-foreground truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground truncate">{p.email || "Email not set"}</div>
                  </div>
                  <Badge tone="brand">{ROLE_LABELS[p.role as AppRole] ?? p.role}</Badge>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p.campusIds.length === 0 ? (
                    <Badge tone="amber">No campus</Badge>
                  ) : (
                    p.campusIds.map((c) => (
                      <Badge key={c} tone="neutral">
                        <Building2 aria-hidden className="w-3 h-3" /> {campusName.get(c) ?? "Another campus"}
                      </Badge>
                    ))
                  )}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}


      <Sheet
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `${editing.name}: campuses` : ""}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button loading={saving} disabled={!team.ready} onClick={save}>Save</Button>
          </div>
        }
      >
        {editing && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {ROLE_LABELS[editing.role as AppRole] ?? editing.role}. They see and change only the campuses ticked here.
            </p>
            {team.campuses.length === 0 ? (
              <p className="text-sm text-muted-foreground">You have no campus to give.</p>
            ) : (
              <ul>
                {team.campuses.map((c) => (
                  <li key={c.id}>
                    <Checkbox
                      label={c.name}
                      checked={picked.includes(c.id)}
                      onChange={(e) => setPicked((prev) => (e.target.checked ? [...prev, c.id] : prev.filter((x) => x !== c.id)))}
                    />
                  </li>
                ))}
              </ul>
            )}
            {editing.campusIds.some((c) => !campusName.has(c)) && (
              <p className="text-xs text-muted-foreground">They also work on a campus you do not manage. That stays as it is.</p>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
