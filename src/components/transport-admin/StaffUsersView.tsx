"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { authService } from "@/lib/auth-service";
import { UserAccount, UserRole } from "@/lib/types";
import { BookOpen, Briefcase, Building2, BusFront, GraduationCap, Plus, Search, Shield, ShieldCheck, Users } from "lucide-react";
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Sheet, Stat, useToast } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_USERS_TOUR_ID, taUsersTourSteps } from "@/lib/tours/transport-admin";
import { isAdminRole, canChangeRole, grantableRoles, roleChoices, ROLE_LABELS as ROLE_NAMES, type AppRole } from "@/lib/security/roles";
import type { CampusOption } from "@/lib/admin/user-directory";
import { guideHref } from "@/lib/guides/guide-href";

export interface StaffStaffProps {
  initialUsers?: UserAccount[];
  initialUser?: any;
  actorCampus?: CampusOption | null;
}

const ROLE_LABELS: Record<string, string> = {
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

const ROLE_ICONS: Record<string, React.ReactNode> = {
  admin: <Shield aria-hidden className="w-3.5 h-3.5" />,
  transport_manager: <Briefcase aria-hidden className="w-3.5 h-3.5" />,
  transport_admin: <ShieldCheck aria-hidden className="w-3.5 h-3.5" />,
  teacher: <BookOpen aria-hidden className="w-3.5 h-3.5" />,
  driver: <BusFront aria-hidden className="w-3.5 h-3.5" />,
  conductor: <ShieldCheck aria-hidden className="w-3.5 h-3.5" />,
  student: <GraduationCap aria-hidden className="w-3.5 h-3.5" />,
};

function RoleBadge({ role }: { role: UserRole }) {
  const tone = role === "admin" ? "red" : role === "student" ? "neutral" : role === "driver" || role === "conductor" ? "amber" : "blue";
  return (
    <Badge tone={tone}>
      {ROLE_ICONS[role] ?? ROLE_ICONS.student}
      {ROLE_LABELS[role] ?? ROLE_LABELS.student}
    </Badge>
  );
}

export default function StaffUsersView({
  initialUsers = [],
  initialUser,
  actorCampus = null,
}: StaffStaffProps = {}) {
  const router = useRouter();
  const toast = useToast();
  useAutoTour(TA_USERS_TOUR_ID, taUsersTourSteps());
  const [users, setUsers] = useState<UserAccount[]>(initialUsers || []);
  const [myCampus, setMyCampus] = useState<CampusOption | null>(actorCampus);
  const [currentUser, setCurrentUser] = useState(initialUser || store.getCurrentUser());
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [isSubmittingUser, setIsSubmittingUser] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const missingActorCampus = !myCampus;

  const [newUser, setNewUser] = useState({
    fullName: "",
    email: "",
    phone: "",
    role: "student" as UserRole,
  });

  useEffect(() => {
    setUsers(initialUsers || []);
  }, [initialUsers]);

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
        if ("actorCampus" in data) setMyCampus(data.actorCampus || null);
      }
    } catch {
      // Non-fatal
    }
  };

  const adminCount = users.filter((u) => isAdminRole(u.role)).length;
  const transportManagerCount = users.filter((u) => u.role === "transport_manager").length;
  const transportAdminCount = users.filter((u) => u.role === "transport_admin").length;
  const teacherCount = users.filter((u) => u.role === "teacher").length;
  const conductorCount = users.filter((u) => u.role === "conductor").length;
  const driverCount = users.filter((u) => u.role === "driver").length;
  const studentCount = users.filter((u) => u.role === "student").length;

  const filteredUsers = users.filter((u) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.phone && u.phone.includes(searchQuery));
    const matchesRole = roleFilter === "ALL" || u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const handleRoleChange = async (userId: string, newRole: UserRole, userName: string) => {
    setUpdatingUserId(userId);
    const previousUsers = [...users];

    setUsers((prev) =>
      prev.map((u) =>
        u.id === userId ? { ...u, role: newRole, campusId: myCampus?.id || u.campusId, campus: myCampus?.name || u.campus } : u
      )
    );

    try {
      const res = await fetch("/api/admin/update-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role: newRole }),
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

      const where = data.campusName ? ` · ${data.campusName}` : "";
      toast(`${userName} is now ${ROLE_LABELS[newRole] ?? newRole}${where}.`, { tone: "success" });
      router.refresh();
      await refreshDirectory();
    } catch (e: any) {
      setUsers(previousUsers);
      toast(`Could not change the role: ${e.message || "Network error"}`, { tone: "error" });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.fullName.trim() || !newUser.email.trim()) {
      toast("Enter a full name and email.", { tone: "error" });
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
          campusId: "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        toast(data.error || "Could not create the account.", { tone: "error" });
        return;
      }

      setIsAddUserOpen(false);
      setNewUser({ fullName: "", email: "", phone: "", role: "student" as UserRole });
      const where = data.user.campusName ? ` · ${data.user.campusName}` : "";
      toast(`Invited ${data.user.fullName} (${ROLE_LABELS[data.user.role] ?? data.user.role}${where}).`, { tone: "success" });
      router.refresh();
      await refreshDirectory();
    } catch {
      toast("No connection. The account was not created.", { tone: "error" });
    } finally {
      setIsSubmittingUser(false);
    }
  };

  const roleOptions = grantableRoles(currentUser?.role).map((r) => ({ value: r, label: ROLE_NAMES[r] }));
  const canEditRole = (u: { id: string; role: string }) =>
    !missingActorCampus &&
    roleChoices(currentUser?.role, u.role).some(
      (r) => r !== u.role && canChangeRole({ userId: currentUser?.id || "", role: currentUser?.role || "" }, { userId: u.id, currentRole: u.role }, r).ok
    );
  const canClaimUser = (u: UserAccount) =>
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

  const renderCampus = (user: UserAccount) => {
    if (!user.campusId) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="amber">No campus</Badge>
          {canClaimUser(user) && myCampus && (
            <Button
              variant="secondary"
              size="sm"
              disabled={updatingUserId === user.id}
              onClick={() => handleRoleChange(user.id, user.role, user.fullName)}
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

  const thClass = "p-3 text-xs font-medium text-muted-foreground";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users and roles"
        description={myCampus ? `People on ${myCampus.name}.` : "Everyone who can sign in, and what they can access."}
        info={
          myCampus
            ? { text: `Also shows new accounts with no campus. Adding or changing someone's role moves them to ${myCampus.name}.`, href: guideHref("transport_admin") }
            : undefined
        }
        actions={
          <Button onClick={() => setIsAddUserOpen(true)} disabled={missingActorCampus} data-tour="transport-admin-add-user">
            <Plus aria-hidden className="w-4 h-4" />
            Add user
          </Button>
        }
      />

      {missingActorCampus && (
        <Alert tone="warning" title="No campus assigned yet">
          Ask your administrator to assign your campus before adding users or changing roles.
        </Alert>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3" data-tour="transport-admin-user-stats">
        <Stat label="Administrators" value={adminCount} />
        <Stat label="Transport managers" value={transportManagerCount} />
        <Stat label="Transport admins" value={transportAdminCount} />
        <Stat label="Drivers" value={driverCount} />
        <Stat label="Conductors" value={conductorCount} />
        <Stat label="Teachers" value={teacherCount} />
        <Stat label="Students" value={studentCount} />
      </div>

      <Card className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_16rem]" data-tour="transport-admin-user-filters">
        <Field label="Search users">
          <div className="relative">
            <Search aria-hidden className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              type="search"
              placeholder="Name, email or phone"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              autoComplete="off"
              className="pl-9"
            />
          </div>
        </Field>
        <Field label="Role">
          <Select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="ALL">All roles ({users.length})</option>
            <option value="admin">Administrator ({adminCount})</option>
            <option value="transport_manager">Transport manager ({transportManagerCount})</option>
            <option value="transport_admin">Transport admin ({transportAdminCount})</option>
            <option value="driver">Driver ({driverCount})</option>
            <option value="conductor">Conductor ({conductorCount})</option>
            <option value="teacher">Teacher ({teacherCount})</option>
            <option value="student">Student ({studentCount})</option>
          </Select>
        </Field>
      </Card>

      <Card className="p-0 sm:p-0 overflow-hidden">
        {filteredUsers.length === 0 ? (
          <EmptyState icon={<Users className="w-6 h-6" />} title="No users found">
            Try another search or role.
          </EmptyState>
        ) : (
          <>
            <ul className="md:hidden divide-y divide-border">
              {filteredUsers.map((user) => {
                const isCurrentUser = currentUser?.id === user.id;
                return (
                  <li key={user.id} className="p-4 space-y-3 min-w-0">
                    <div className="flex items-start gap-3 min-w-0">
                      <Avatar initials={initialsOf(user.fullName)} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-foreground truncate">
                          {user.fullName}
                          {isCurrentUser && <span className="ml-1.5 text-xs font-medium text-primary">(you)</span>}
                        </p>
                        <p className="text-xs text-muted-foreground truncate">{user.email || "Email not set"}</p>
                        <p className="text-xs text-muted-foreground truncate">{user.provider || "Sign-in not set"}</p>
                        <div className="pt-1"><RoleBadge role={user.role} /></div>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <span className="block text-xs font-medium text-foreground">Campus</span>
                      {renderCampus(user)}
                    </div>
                    <Field label={`Change role for ${user.fullName}`}>
                      <Select
                        data-tour="transport-admin-change-role"
                        disabled={updatingUserId === user.id || !canEditRole(user)}
                        value={user.role}
                        onChange={(e) => handleRoleChange(user.id, e.target.value as UserRole, user.fullName)}
                      >
                        {optionsFor(user).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </Select>
                    </Field>
                  </li>
                );
              })}
            </ul>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-subtle border-b border-border">
                  <tr>
                    <th className={thClass}>Person</th>
                    <th className={thClass}>Campus</th>
                    <th className={thClass}>Sign-in</th>
                    <th className={thClass}>Role</th>
                    <th className={`${thClass} text-right`}>Change role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredUsers.map((user) => {
                    const isCurrentUser = currentUser?.id === user.id;
                    return (
                      <tr key={user.id} className="hover:bg-subtle/50">
                        <td className="p-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <Avatar initials={initialsOf(user.fullName)} />
                            <div className="min-w-0 max-w-[22rem]">
                              <div className="font-semibold text-foreground flex items-center gap-1.5 min-w-0">
                                <span className="truncate" title={user.fullName}>{user.fullName}</span>
                                {isCurrentUser && <Badge tone="blue">You</Badge>}
                              </div>
                              <div className="text-xs text-muted-foreground truncate" title={user.email || undefined}>{user.email || "Email not set"}</div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3">{renderCampus(user)}</td>
                        <td className="p-3 whitespace-nowrap"><Badge>{user.provider || "Not set"}</Badge></td>
                        <td className="p-3 whitespace-nowrap"><RoleBadge role={user.role} /></td>
                        <td className="p-3 text-right">
                          <Select
                            aria-label={`Change role for ${user.fullName}`}
                            data-tour="transport-admin-change-role-wide"
                            disabled={updatingUserId === user.id || !canEditRole(user)}
                            value={user.role}
                            onChange={(e) => handleRoleChange(user.id, e.target.value as UserRole, user.fullName)}
                            className="w-44 ml-auto"
                          >
                            {optionsFor(user).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </Select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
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
              autoComplete="name"
              value={newUser.fullName}
              onChange={(e) => setNewUser({ ...newUser, fullName: e.target.value })}
            />
          </Field>
          <Field label="Institution email" required>
            <Input
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              placeholder="name@gehu.ac.in"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Role">
              <Select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}>
                {roleOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </Field>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-foreground">Campus</span>
              <div className="min-h-[44px] px-3 rounded-xl border border-border bg-subtle flex items-center text-sm text-muted-foreground">
                {myCampus?.name || "Not assigned"}
              </div>
            </div>
          </div>
          {myCampus && (
            <p className="text-xs text-muted-foreground">
              New accounts added by you are automatically assigned to {myCampus.name}.
            </p>
          )}
        </form>
      </Sheet>
    </div>
  );
}

function Avatar({ initials }: { initials: string }) {
  return (
    <div aria-hidden className="w-10 h-10 shrink-0 rounded-xl bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300 flex items-center justify-center text-xs font-bold">
      {initials}
    </div>
  );
}
