import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Owner portal: campuses, administrators, top roles, approvals between campuses. Owner only. */
export default async function OwnerLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/owner");
  if (session.role !== "owner") redirect("/");
  return (
    <RolePortalShell
      role="owner"
      title="Owner"
      subtitle="Campuses and administrators"
      navLinks={[
        { href: "/owner", label: "Hub" },
        { href: "/owner/campuses", label: "Campuses" },
        { href: "/owner/team", label: "Administrators" },
        { href: "/owner/accounts", label: "Accounts" },
        { href: "/owner/approvals", label: "Approvals" },
        { href: "/owner/audit", label: "Audit log" },
        { href: "/owner/help", label: "How it works" },
      ]}
    >
      {children}
    </RolePortalShell>
  );
}
