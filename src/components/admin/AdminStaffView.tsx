"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { authService } from "@/lib/auth-service";
import { UserAccount, UserRole } from "@/lib/types";
import { Shield, ShieldCheck, Search, Plus, BusFront, GraduationCap, BookOpen, Briefcase, Users, Building2 } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Sheet, Stat, useConfirm, useToast } from "@/components/ui";
import { CustomDropdown } from "@/components/common/CustomDropdown";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ADMIN_USERS_TOUR_ID, adminUsersTourSteps } from "@/lib/tours/admin";
import { canChangeRole, grantableRoles, roleChoices, ROLE_LABELS as ROLE_NAMES, type AppRole } from "@/lib/security/roles";
import type { CampusGap, CampusOption } from "@/lib/admin/user-directory";
import { guideHref } from "@/lib/guides/guide-href";

export interface AdminStaffProps {
  initialUsers?: UserAccount[];
  initialUser?: any;
  campuses?: CampusOption[];
  actorCampus?: CampusOption | null;
  initialGaps?: CampusGap[];
}

export default function AdminStaffView({
  initialUsers = [],
  initialUser,
  campuses: initialCampuses = [],
  actorCampus = null,
  initialGaps = [],
}: AdminStaffProps = {}) {
  const router = useRouter();
  const toast = useToast();
  useAutoTour(ADMIN_USERS_TOUR_ID, adminUsersTourSteps());
  const confirm = useConfirm();
  const [users, setUsers] = useState<UserAccount[]>(initialUsers || []);
  const [gaps, setGaps] = useState<CampusGap[]>(initialGaps);
  const [campuses, setCampuses] = useState<CampusOption[]>(initialCampuses);
  const [myCampus, setMyCampus] = useState<CampusOption | null>(actorCampus);
  const [currentUser, setCurrentUser] = useState(initialUser || store.getCurrentUser());
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [isSubmittingUser, setIsSubmittingUser] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{ user: UserAccount; role: UserRole; campusId: string } | null>(null);

  const isSuperAdmin = currentUser?.role === "super_admin";
  const missingActorCampus = !isSuperAdmin && !myCampus;

  const [newUser, setNewUser] = useState({
    fullName: "",
    email: "",
    phone: "",
    role: (isSuperAdmin ? "admin" : "student") as UserRole,
    campusId: isSuperAdmin ? (initialCampuses[0]?.id || "") : (actorCampus?.id || ""),
  });

  useEffect(() => {
    setUsers(initialUsers || []);
  }, [initialUsers]);

  useEffect(() => {
    setGaps(initialGaps);
  }, [initialGaps]);

  useEffect(() => {
    if (initialCampuses.length > 0) setCampuses(initialCampuses);
  }, [initialCampuses]);

  useEffect(() => {
    setMyCampus(actorCampus);
  }, [actorCampus]);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      if (!initialUser) setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, [initialUser]);

  const refreshDirectory = async () => {
    try {
      const usersRes = await fetch("/api/admin/users", { credentials: "include", cache: "no-store" });
      if (usersRes.ok) {
        const data = await usersRes.json();
        if (Array.isArray(data.users)) setUsers(data.users);
        if (Array.isArray(data.gaps)) setGaps(data.gaps);
        if (Array.isArray(data.campuses)) setCampuses(data.campuses);
        if ("actorCampus" in data) setMyCampus(data.actorCampus || null);
      }
    } catch {
      // Non-fatal — router.refresh will update from server
    }
  };

  const countOf = (role: string) => users.filter((u) => u.role === role).length;
  const counts = [
    { role: "super_admin", count: countOf("super_admin") },
    { role: "admin", count: countOf("admin") },
    { role: "transport_engineer", count: countOf("transport_engineer") },
    { role: "developer", count: countOf("developer") },
    { role: "transport_manager", count: countOf("transport_manager") },
    { role: "transport_admin", count: countOf("transport_admin") },
    { role: "driver", count: countOf("driver") },
    { role: "conductor", count: countOf("conductor") },
    { role: "teacher", count: countOf("teacher") },
    { role: "student", count: countOf("student") },
  ] as const;

  const filteredUsers = users.filter((u) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.phone && u.phone.includes(searchQuery));
    const matchesRole = roleFilter === "ALL" || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const executeRoleChange = async (userId: string, newRole: UserRole, userName: string, campusId?: string | null) => {
    setUpdatingUserId(userId);
    const previousUsers = [...users];
    const targetCampusLabel = campusId
      ? campuses.find((c) => c.id === campusId)?.name
      : isAllCampus(newRole)
      ? "All campuses"
      : myCampus?.name;

    setUsers((prev) =>
      prev.map((u) =>
        u.id === userId
          ? {
              ...u,
              role: newRole,
              campusId: isAllCampus(newRole) ? undefined : campusId || myCampus?.id || u.campusId,
              campus: targetCampusLabel || u.campus,
            }
          : u
      )
    );

    try {
      const res = await fetch("/api/admin/update-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role: newRole, ...(campusId !== undefined ? { campusId } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update role in database");
      }

      store.updateUserRoleLocal(userId, newRole);
      const currentAuthUser = authService.getCurrentUser();
      const targetUser = previousUsers.find((u) => u.id === userId);
      if (
        currentAuthUser &&
        (currentAuthUser.id === userId ||
          (targetUser?.email && currentAuthUser.email.toLowerCase() === targetUser.email.toLowerCase()))
      ) {
        authService.updateUserRoleLocal(newRole);
      }

      const where = data.campusName ? ` · ${data.campusName}` : isAllCampus(newRole) ? " · All campuses" : "";
      toast(`${userName} is now ${ROLE_LABEL[newRole] ?? newRole}${where}.`, { tone: "success" });
      router.refresh();
      await refreshDirectory();
    } catch (e: any) {
      setUsers(previousUsers);
      toast(`Could not change the role: ${e.message || "Network error"}`, { tone: "error" });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleRoleChange = async (user: UserAccount, newRole: UserRole) => {
    // Super admin promoting someone without a campus to Administrator must pick their campus first.
    if (isSuperAdmin && newRole === "admin" && !user.campusId) {
      setPendingPromotion({ user, role: newRole, campusId: campuses[0]?.id || "" });
      return;
    }
    const campusNote = !isSuperAdmin && myCampus && !user.campusId ? ` They will be assigned to ${myCampus.name}.` : "";
    const ok = await confirm({
      title: `Change ${user.fullName}'s role?`,
      message: `${user.fullName} will get ${ROLE_LABEL[newRole] ?? newRole} access the next time the page loads.${campusNote}`,
      confirmLabel: "Change role",
      destructive: newRole === "admin" || newRole === "super_admin",
    });
    if (!ok) return;
    await executeRoleChange(user.id, newRole, user.fullName);
  };

  const handleSuperAdminCampusChange = async (user: UserAccount, nextCampusId: string) => {
    if (!isSuperAdmin || !nextCampusId || nextCampusId === user.campusId) return;
    const nextName = campuses.find((c) => c.id === nextCampusId)?.name || nextCampusId;
    const ok = await confirm({
      title: `Assign ${user.fullName} to ${nextName}?`,
      message: user.campusId
        ? `${user.fullName} will move from ${user.campus || "their current campus"} to ${nextName}.`
        : `${user.fullName} will only see and manage ${nextName}.`,
      confirmLabel: "Save campus",
    });
    if (!ok) return;
    setUpdatingUserId(user.id);
    try {
      const res = await fetch("/api/super-admin/user-campus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, campusId: nextCampusId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Could not update the campus.");
      }
      toast(`${user.fullName} is now on ${data.campusName || nextName}.`, { tone: "success" });
      router.refresh();
      await refreshDirectory();
    } catch (e: any) {
      toast(e.message || "Could not update the campus.", { tone: "error" });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleClaimUnassigned = async (user: UserAccount) => {
    if (!myCampus) return;
    const ok = await confirm({
      title: `Assign ${user.fullName} to ${myCampus.name}?`,
      message: `${user.fullName} has no campus yet. Assigning them puts them under ${myCampus.name}.`,
      confirmLabel: "Assign campus",
    });
    if (!ok) return;
    await executeRoleChange(user.id, user.role, user.fullName);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.fullName.trim() || !newUser.email.trim()) {
      toast("Enter a full name and an email.", { tone: "error" });
      return;
    }
    if (isSuperAdmin && newUser.role === "admin" && !newUser.campusId) {
      toast("Choose a campus for this administrator.", { tone: "error" });
      return;
    }

    setIsSubmittingUser(true);
    try {
      const res = await fetch("/api/transport-admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: newUser.fullName,
          email: newUser.email,
          phone: newUser.phone,
          role: newUser.role,
          campusId: isSuperAdmin && newUser.role === "admin" ? newUser.campusId : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast(data.error || "Could not create the account.", { tone: "error" });
        return;
      }

      setIsAddUserOpen(false);
      setNewUser({
        fullName: "",
        email: "",
        phone: "",
        role: (isSuperAdmin ? "admin" : "student") as UserRole,
        campusId: isSuperAdmin ? (campuses[0]?.id || "") : (myCampus?.id || ""),
      });
      const where = data.user.campusName ? ` · ${data.user.campusName}` : isAllCampus(data.user.role) ? " · All campuses" : "";
      toast(`Invited ${data.user.fullName} (${ROLE_LABEL[data.user.role] ?? data.user.role}${where}).`, { tone: "success" });
      router.refresh();
      await refreshDirectory();
    } catch {
      toast("No connection. The account was not created.", { tone: "error" });
    } finally {
      setIsSubmittingUser(false);
    }
  };

  // Only roles this person may give (src/lib/security/roles.ts); the server enforces the same rule in Postgres.
  const roleOptions = grantableRoles(currentUser?.role).map((r) => ({ value: r, label: ROLE_NAMES[r] }));
  const canEditRole = (u: { id: string; role: string }) =>
    !missingActorCampus &&
    roleChoices(currentUser?.role, u.role).some(
      (r) => r !== u.role && canChangeRole({ userId: currentUser?.id || "", role: currentUser?.role || "" }, { userId: u.id, currentRole: u.role }, r).ok
    );
  const canClaimUser = (u: UserAccount) =>
    !isSuperAdmin &&
    !missingActorCampus &&
    !u.campusId &&
    u.id !== currentUser?.id &&
    canChangeRole({ userId: currentUser?.id || "", role: currentUser?.role || "" }, { userId: u.id, currentRole: u.role }, u.role).ok;
  const optionsFor = (u: { id: string; role: string }) =>
    canEditRole(u)
      ? roleChoices(currentUser?.role, u.role).map((r) => ({ value: r, label: ROLE_NAMES[r] }))
      : [{ value: u.role, label: ROLE_NAMES[u.role as AppRole] ?? u.role }];

  const initialsOf = (name: string) =>
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();

  const renderCampusCell = (user: UserAccount) => {
    if (isAllCampus(user.role)) {
      return <Badge tone="blue">All campuses</Badge>;
    }
    if (isSuperAdmin && user.id !== currentUser?.id && campuses.length > 0) {
      return (
        <div className="w-48 max-w-full">
          <CustomDropdown
            disabled={updatingUserId === user.id}
            aria-label={`Assign campus for ${user.fullName}`}
            value={user.campusId || ""}
            onChange={(val) => handleSuperAdminCampusChange(user, val)}
            size="sm"
            options={[
              ...(!user.campusId ? [{ value: "", label: "No campus" }] : []),
              ...campuses.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </div>
      );
    }
    if (!user.campusId) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber">No campus</Badge>
          {canClaimUser(user) && myCampus && (
            <Button
              variant="secondary"
              size="sm"
              disabled={updatingUserId === user.id}
              onClick={() => handleClaimUnassigned(user)}
            >
              Assign to {myCampus.name}
            </Button>
          )}
        </div>
      );
    }
    return (
      <div className="flex items-center gap-1.5 text-muted-foreground max-w-[14rem]">
        <Building2 aria-hidden className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate" title={user.campus || undefined}>{user.campus || "Not set"}</span>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Accounts and roles"
        description={
          isSuperAdmin
            ? "Super admins, administrators and developers."
            : myCampus
            ? `People on ${myCampus.name}.`
            : "Find people and change what they can open."
        }
        info={
          isSuperAdmin
            ? { text: "Assign each administrator their campus here.", href: guideHref("super_admin") }
            : myCampus
            ? { text: `Also shows new accounts with no campus. Adding or changing someone's role moves them to ${myCampus.name}.`, href: guideHref("admin") }
            : undefined
        }
        actions={
          <Button onClick={() => setIsAddUserOpen(true)} disabled={missingActorCampus} data-tour="admin-add-user">
            <Plus aria-hidden className="w-4 h-4" />
            Add user
          </Button>
        }
      />

      {missingActorCampus && (
        <Alert tone="warning" title="No campus assigned yet">
          Ask a super admin to assign your campus before adding users or changing roles.
        </Alert>
      )}

      {(["admin", "transport_admin", "transport_engineer"] as const).map((role) => {
        const names = gaps.filter((g) => g.role === role).map((g) => g.name);
        if (!names.length) return null;
        const text = {
          admin: {
            title: "Campuses without an administrator",
            body: "has nobody to manage accounts and campus details. Assign an administrator below.",
          },
          transport_admin: {
            title: "Campuses without a transport admin",
            body: "has nobody to set up buses, routes and shifts. Give someone the Transport admin role below.",
          },
          transport_engineer: {
            title: "Campuses without a transport engineer",
            body: "has nobody to change transit settings, cameras or readers. Give someone the Transport engineer role below.",
          },
        }[role];
        return (
          <Alert key={role} tone="warning" title={text.title}>
            {names.join(", ")} {text.body}
          </Alert>
        );
      })}

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3" data-tour="admin-role-counts">
        {counts.map((c) => (
          <Stat key={c.role} label={ROLE_LABEL[c.role]} value={c.count} />
        ))}
      </div>

      <Card className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="relative w-full sm:max-w-sm" data-tour="admin-user-search">
          <label htmlFor="user-search" className="sr-only">Search users</label>
          <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2" />
          <Input
            id="user-search"
            type="search"
            placeholder="Search name, email or phone"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>
        <div className="w-full sm:w-64 sm:ml-auto" data-tour="admin-role-filter">
          <CustomDropdown
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(val) => setRoleFilter(val)}
            options={[
              { value: "ALL", label: `All roles (${users.length})` },
              ...counts.map((c) => ({ value: c.role, label: `${ROLE_LABEL[c.role]} (${c.count})` })),
            ]}
          />
        </div>
      </Card>

      <Card className="p-0 sm:p-0 overflow-hidden">
        {filteredUsers.length === 0 ? (
          <EmptyState icon={<Users className="w-6 h-6" />} title="No matching users">
            Try another name or role.
          </EmptyState>
        ) : (
          <>
            <div className="hidden xl:block overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-border bg-subtle text-xs font-medium text-muted-foreground">
                    <th scope="col" className="py-3 px-4">Person</th>
                    <th scope="col" className="py-3 px-4">Campus</th>
                    <th scope="col" className="py-3 px-4">Sign-in</th>
                    <th scope="col" className="py-3 px-4">Role</th>
                    <th scope="col" className="py-3 px-4 text-right">Change role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsers.map((user) => {
                    const isCurrentUser = currentUser?.id === user.id;
                    return (
                      <tr key={user.id} className="hover:bg-subtle/60 transition-colors">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <span aria-hidden className="w-9 h-9 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center text-xs font-bold">
                              {initialsOf(user.fullName)}
                            </span>
                            <div className="min-w-0 max-w-[22rem]">
                              <div className="font-semibold text-foreground flex items-center gap-1.5 min-w-0">
                                <span className="truncate" title={user.fullName}>{user.fullName}</span>
                                {isCurrentUser && <Badge tone="blue">You</Badge>}
                              </div>
                              <div className="text-xs text-muted-foreground truncate" title={user.email || undefined}>{user.email || "Email not set"}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4">{renderCampusCell(user)}</td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <Badge>{user.provider || "Not set"}</Badge>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <RoleBadge role={user.role} />
                        </td>
                        <td className="py-3 px-4">
                          <div className="w-44 ml-auto" data-tour="admin-change-role-wide">
                            <CustomDropdown
                              disabled={updatingUserId === user.id || !canEditRole(user)}
                              aria-label={`Change role for ${user.fullName}`}
                              value={user.role}
                              onChange={(val) => handleRoleChange(user, val as UserRole)}
                              size="sm"
                              options={optionsFor(user)}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <ul className="xl:hidden divide-y divide-border">
              {filteredUsers.map((user) => {
                const isCurrentUser = currentUser?.id === user.id;
                return (
                  <li key={user.id} className="p-4 space-y-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center text-xs font-bold">
                        {initialsOf(user.fullName)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-foreground flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{user.fullName}</span>
                          {isCurrentUser && <Badge tone="blue">You</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground truncate">{user.email || "Email not set"}</div>
                        <div className="text-xs text-muted-foreground truncate">{user.provider || "Sign-in not set"}</div>
                      </div>
                      <RoleBadge role={user.role} />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-foreground">Campus</span>
                      {renderCampusCell(user)}
                    </div>
                    <div data-tour="admin-change-role">
                      <span className="block text-xs font-medium text-foreground mb-1.5">Change role</span>
                      <CustomDropdown
                        disabled={updatingUserId === user.id || !canEditRole(user)}
                        aria-label={`Change role for ${user.fullName}`}
                        value={user.role}
                        onChange={(val) => handleRoleChange(user, val as UserRole)}
                        options={optionsFor(user)}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      <Sheet
        open={isAddUserOpen}
        onClose={() => setIsAddUserOpen(false)}
        title="Add user"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={() => setIsAddUserOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-user-form" loading={isSubmittingUser} disabled={missingActorCampus}>Add user</Button>
          </div>
        }
      >
        <form id="add-user-form" onSubmit={handleCreateUser} className="space-y-4">
          <Field label="Full name" required>
            <Input
              type="text"
              required
              autoComplete="off"
              placeholder="e.g. Ramesh Chandra"
              value={newUser.fullName}
              onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
            />
          </Field>
          <Field label="Email" required>
            <Input
              type="email"
              required
              autoComplete="off"
              inputMode="email"
              placeholder="name@gehu.ac.in"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-foreground">Role</span>
              <CustomDropdown
                aria-label="Role"
                value={newUser.role}
                onChange={(val) => setNewUser({ ...newUser, role: val as UserRole })}
                options={roleOptions}
              />
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-foreground">Campus</span>
              {isSuperAdmin && newUser.role === "admin" ? (
                <CustomDropdown
                  aria-label="Campus"
                  value={newUser.campusId}
                  onChange={(val) => setNewUser({ ...newUser, campusId: val })}
                  options={campuses.map((c) => ({ value: c.id, label: c.name }))}
                />
              ) : (
                <div className="min-h-[44px] px-3 rounded-xl border border-border bg-subtle flex items-center text-sm text-muted-foreground">
                  {isSuperAdmin ? "All campuses" : myCampus?.name || "Not assigned"}
                </div>
              )}
            </div>
          </div>
          {!isSuperAdmin && myCampus && (
            <p className="text-xs text-muted-foreground">
              New accounts added by you are automatically assigned to {myCampus.name}.
            </p>
          )}
        </form>
      </Sheet>

      <Sheet
        open={Boolean(pendingPromotion)}
        onClose={() => setPendingPromotion(null)}
        title={pendingPromotion ? `Choose campus for ${pendingPromotion.user.fullName}` : ""}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setPendingPromotion(null)}>Cancel</Button>
            <Button
              disabled={!pendingPromotion?.campusId || updatingUserId !== null}
              loading={pendingPromotion ? updatingUserId === pendingPromotion.user.id : false}
              onClick={async () => {
                if (!pendingPromotion) return;
                const p = pendingPromotion;
                setPendingPromotion(null);
                await executeRoleChange(p.user.id, p.role, p.user.fullName, p.campusId);
              }}
            >
              Promote & assign
            </Button>
          </div>
        }
      >
        {pendingPromotion && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Each administrator manages exactly one campus. Pick the campus for {pendingPromotion.user.fullName}.
            </p>
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-foreground">Campus</span>
              <CustomDropdown
                aria-label="Campus"
                value={pendingPromotion.campusId}
                onChange={(val) => setPendingPromotion({ ...pendingPromotion, campusId: val })}
                options={campuses.map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}

const isAllCampus = (role: string) => role === "super_admin" || role === "developer";

const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super Admin",
  transport_engineer: "Transport engineer",
  developer: "Developer",
  admin: "Administrator",
  transport_manager: "Transport manager",
  transport_admin: "Transport admin",
  teacher: "Teacher",
  driver: "Driver",
  conductor: "Conductor",
  student: "Student",
};

function RoleBadge({ role }: { role: UserRole }) {
  const map: Record<string, { tone: "red" | "blue" | "green" | "amber" | "neutral"; Icon: typeof Shield }> = {
    super_admin: { tone: "red", Icon: Shield },
    admin: { tone: "red", Icon: Shield },
    transport_engineer: { tone: "blue", Icon: ShieldCheck },
    developer: { tone: "neutral", Icon: ShieldCheck },
    transport_manager: { tone: "blue", Icon: Briefcase },
    transport_admin: { tone: "blue", Icon: ShieldCheck },
    teacher: { tone: "green", Icon: BookOpen },
    driver: { tone: "amber", Icon: BusFront },
    conductor: { tone: "amber", Icon: ShieldCheck },
  };
  const m = map[role] ?? { tone: "neutral" as const, Icon: GraduationCap };
  return (
    <Badge tone={m.tone}>
      <m.Icon aria-hidden className="w-3.5 h-3.5" />
      {ROLE_LABEL[role] ?? "Student"}
    </Badge>
  );
}
