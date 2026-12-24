import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Super Admin portal: campuses, administrators, top roles, approvals between campuses. Super Admin only. */
export default async function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/super-admin");
  if (session.role !== "super_admin") redirect("/");
  return (
    <RolePortalShell
      role="super_admin"
      title="Super Admin"
      subtitle="Campuses and administrators"
      hubHref="/super-admin"
      navLinks={[
        { href: "/super-admin", label: "Hub" },
        { href: "/super-admin/campuses", label: "Campuses" },
        { href: "/super-admin/trips", label: "Inter-campus trips" },
        { href: "/super-admin/routes", label: "Inter-campus routes" },
        { href: "/super-admin/accounts", label: "Accounts" },
        { href: "/super-admin/terms", label: "Terms" },
        { href: "/super-admin/fuel", label: "Fuel" },
        { href: "/super-admin/audit", label: "Audit log" },
        { href: "/super-admin/help", label: "How it works" },
      ]}
    >
      {children}
    </RolePortalShell>
  );
}
