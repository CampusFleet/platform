"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { store } from "@/lib/client-store";
import { authService } from "@/lib/auth-service";
import { UserAccount, UserRole, Campus } from "@/lib/types";
import { Shield, ShieldCheck, Search, Plus, BusFront, GraduationCap, BookOpen, Briefcase, Users } from "lucide-react";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Sheet, Stat, useConfirm, useToast } from "@/components/ui";
import { CustomDropdown } from "@/components/common/CustomDropdown";
import { useAutoTour } from "@/components/tour/TourProvider";
import { ADMIN_USERS_TOUR_ID, adminUsersTourSteps } from "@/lib/tours/admin";
import { isAdminRole } from "@/lib/security/roles";
import { canChangeRole, grantableRoles, roleChoices, ROLE_LABELS as ROLE_NAMES, type AppRole } from "@/lib/security/roles";

export interface AdminStaffProps {
  initialUsers?: UserAccount[];
  initialUser?: any;
}

export default function AdminStaffView({
  initialUsers = [],
  initialUser,
}: AdminStaffProps = {}) {
  const router = useRouter();
  const toast = useToast();
  useAutoTour(ADMIN_USERS_TOUR_ID, adminUsersTourSteps());
  const confirm = useConfirm();
  const [users, setUsers] = useState<UserAccount[]>(initialUsers || []);
  const [currentUser, setCurrentUser] = useState(initialUser || store.getCurrentUser());
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [campuses, setCampuses] = useState<Campus[]>(() => store.getCampuses());
  const isAdmin = isAdminRole(currentUser?.role) || currentUser?.role === "transport_manager" || currentUser?.role === "transport_admin";

  const [newUser, setNewUser] = useState({
    fullName: "",
    email: "",
    phone: "",
    role: "student" as UserRole,
    campus: store.getDefaultCampus()?.name || "",
    campusId: store.getDefaultCampus()?.id || "",
    provider: "Institutional SSO",
  });

  useEffect(() => {
    if (initialUsers && initialUsers.length > 0) {
      setUsers(initialUsers);
    }
  }, [initialUsers]);

  useEffect(() => {
    const unsub = store.subscribe(() => {
      if (!initialUsers || initialUsers.length === 0) {
        setUsers(store.getUsers());
      }
      // The server passes the stored role; the browser store may hold the role from an older sign-in.
      if (!initialUser) setCurrentUser(store.getCurrentUser());
    });
    return unsub;
  }, [initialUsers, initialUser]);

  const ownerCount = users.filter(u => u.role === "owner").length;
  const adminCount = users.filter(u => u.role === "admin").length;
  const engineerCount = users.filter(u => u.role === "transport_engineer").length;
  const developerCount = users.filter(u => u.role === "developer").length;
  const transportManagerCount = users.filter(u => u.role === "transport_manager").length;
  const transportAdminCount = users.filter(u => u.role === "transport_admin").length;
  const teacherCount = users.filter(u => u.role === "teacher").length;
  const conductorCount = users.filter(u => u.role === "conductor").length;
  const driverCount = users.filter(u => u.role === "driver").length;
  const studentCount = users.filter(u => u.role === "student").length;

  const filteredUsers = users.filter(u => {
    const matchesSearch =
      u.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (u.phone && u.phone.includes(searchQuery));
    const matchesRole =
      roleFilter === "ALL" ||
      u.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const handleRoleChange = async (userId: string, newRole: UserRole, userName: string) => {
    const ok = await confirm({
      title: `Change ${userName}'s role?`,
      message: `${userName} will get ${ROLE_LABEL[newRole] ?? newRole} access the next time the page loads.`,
      confirmLabel: "Change role",
      destructive: newRole === "admin",
    });
    if (!ok) return;
    setUpdatingUserId(userId);
    const previousUsers = [...users];

    // Optimistic UI update
    setUsers(prev => prev.map(u => u.id === userId ? { ...u, role: newRole } : u));

    try {
      const res = await fetch("/api/admin/update-role", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, role: newRole }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update role in database");
      }

      // Update store local state only (no extra Supabase call — API already used admin client)
      store.updateUserRoleLocal(userId, newRole);

      // If the admin is modifying their own role, update authService immediately
      const currentAuthUser = authService.getCurrentUser();
      const targetUser = users.find(u => u.id === userId);
      if (
        currentAuthUser &&
        (currentAuthUser.id === userId ||
          (targetUser?.email && currentAuthUser.email.toLowerCase() === targetUser.email.toLowerCase()))
      ) {
        authService.updateUserRoleLocal(newRole);
      }

      toast(`${userName} is now ${ROLE_LABEL[newRole] ?? newRole}.`, { tone: "success" });

      // Re-fetch fresh user list from server to confirm DB state
      router.refresh();

      // Also re-fetch via our users API to update local list immediately
      try {
        const usersRes = await fetch("/api/admin/users", { credentials: "include" });
        if (usersRes.ok) {
          const usersData = await usersRes.json();
          if (usersData.users && Array.isArray(usersData.users)) {
            setUsers(usersData.users);
          }
        }
      } catch {
        // Non-fatal — optimistic update already applied above
      }
    } catch (e: any) {
      console.error("Failed to update role via API:", e);
      setUsers(previousUsers);
      toast(`Could not change the role: ${e.message || "Network error"}`, { tone: "error" });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.fullName || !newUser.email) {
      toast("Enter a full name and an email.", { tone: "error" });
      return;
    }

    // Saved on the server first; the list only changes when the account really exists.
    let res: Response;
    let data: any = {};
    try {
      res = await fetch("/api/transport-admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: newUser.fullName,
          email: newUser.email,
          phone: newUser.phone,
          role: newUser.role,
          campusId: (newUser as any).campusId || "",
        }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      toast("No connection. The account was not created.", { tone: "error" });
      return;
    }
    if (!res.ok || !data.success) {
      toast(data.error || "Could not create the account.", { tone: "error" });
      return;
    }
    const createdUser: UserAccount = {
      id: data.user.id,
      fullName: data.user.fullName,
      email: data.user.email,
      phone: newUser.phone,
      role: data.user.role,
      campus: newUser.campus,
      provider: "invited",
      createdAt: new Date().toISOString(),
    };
    const updated = [createdUser, ...users];
    (store as any).users = updated;
    (store as any).notify();

    setIsAddUserOpen(false);
    setNewUser({
      fullName: "",
      email: "",
      phone: "",
      role: "student",
      campus: store.getDefaultCampus()?.name || "",
      campusId: store.getDefaultCampus()?.id || "",
      provider: "Institutional SSO",
    });
    toast(`Invited ${createdUser.fullName} (${ROLE_LABEL[createdUser.role] ?? createdUser.role}).`, { tone: "success" });
  };

  // Only roles this person may give (src/lib/security/roles.ts); the server checks the same rule.
  const roleOptions = grantableRoles(currentUser?.role).map((r) => ({ value: r, label: ROLE_NAMES[r] }));
  // Editable when at least one other role may be given to this person (same rule as the server).
  const canEditRole = (u: { id: string; role: string }) =>
    roleChoices(currentUser?.role, u.role).some(
      (r) => r !== u.role && canChangeRole({ userId: currentUser?.id || "", role: currentUser?.role || "" }, { userId: u.id, currentRole: u.role }, r).ok
    );
  const optionsFor = (u: { id: string; role: string }) =>
    canEditRole(u)
      ? roleChoices(currentUser?.role, u.role).map((r) => ({ value: r, label: ROLE_NAMES[r] }))
      : [{ value: u.role, label: ROLE_NAMES[u.role as AppRole] ?? u.role }];

  const counts = [
    { role: "owner", count: ownerCount },
    { role: "admin", count: adminCount },
    { role: "transport_engineer", count: engineerCount },
    { role: "developer", count: developerCount },
    { role: "transport_manager", count: transportManagerCount },
    { role: "transport_admin", count: transportAdminCount },
    { role: "driver", count: driverCount },
    { role: "conductor", count: conductorCount },
    { role: "teacher", count: teacherCount },
    { role: "student", count: studentCount },
  ] as const;

  const initialsOf = (name: string) =>
    name
      .split(" ")
      .map(n => n[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();

  return (
    <div className="space-y-5">
      <PageHeader
        title="Accounts and roles"
        description="Find people and change what they can open."
        actions={
          <Button onClick={() => setIsAddUserOpen(true)} data-tour="admin-add-user">
            <Plus aria-hidden className="w-4 h-4" />
            Add user
          </Button>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3" data-tour="admin-role-counts">
        {counts.map(c => (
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
            onChange={e => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>
        <div className="w-full sm:w-64 sm:ml-auto" data-tour="admin-role-filter">
          <CustomDropdown
            aria-label="Filter by role"
            value={roleFilter}
            onChange={val => setRoleFilter(val)}
            options={[
              { value: "ALL", label: `All roles (${users.length})` },
              ...counts.map(c => ({ value: c.role, label: `${ROLE_LABEL[c.role]} (${c.count})` })),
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
            {/* Wide screens (from 1280 px): columns size to their content; name + email stack, long text truncates with a tooltip. */}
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
                  {filteredUsers.map(user => {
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
                        <td className="py-3 px-4">
                          <div className="max-w-[14rem] truncate text-muted-foreground" title={user.campus || undefined}>{user.campus || "Not set"}</div>
                        </td>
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
                              onChange={val => handleRoleChange(user.id, val as UserRole, user.fullName)}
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

            {/* Phone cards */}
            <ul className="xl:hidden divide-y divide-border">
              {filteredUsers.map(user => {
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
                        <div className="text-xs text-muted-foreground truncate">
                          {user.campus || "Campus not set"} · {user.provider || "Sign-in not set"}
                        </div>
                      </div>
                      <RoleBadge role={user.role} />
                    </div>
                    <div data-tour="admin-change-role">
                      <span className="block text-xs font-medium text-foreground mb-1.5">Change role</span>
                      <CustomDropdown
                        disabled={updatingUserId === user.id || !canEditRole(user)}
                        aria-label={`Change role for ${user.fullName}`}
                        value={user.role}
                        onChange={val => handleRoleChange(user.id, val as UserRole, user.fullName)}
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
            <Button variant="secondary" onClick={() => setIsAddUserOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="add-user-form">
              Add user
            </Button>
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
              onChange={e => setNewUser({ ...newUser, fullName: e.target.value })}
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
              onChange={e => setNewUser({ ...newUser, email: e.target.value })}
            />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-foreground">Role</span>
              <CustomDropdown
                aria-label="Role"
                value={newUser.role}
                onChange={val => setNewUser({ ...newUser, role: val as UserRole })}
                options={roleOptions}
              />
            </div>
            <div className="space-y-1.5 min-w-0">
              <span className="block text-xs font-medium text-foreground">Campus</span>
              <CustomDropdown
                aria-label="Campus"
                value={newUser.campus}
                onChange={val => {
                  const c = campuses.find(camp => camp.name === val || camp.id === val);
                  setNewUser({ ...newUser, campus: c?.name || val, campusId: c?.id || "" });
                }}
                options={campuses.map(c => ({
                  value: c.name,
                  label: c.name,
                }))}
              />
            </div>
          </div>
        </form>
      </Sheet>
    </div>
  );
}

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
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
    owner: { tone: "red", Icon: Shield },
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
