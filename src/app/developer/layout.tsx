import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Developer portal (error inbox). Developers only (one role, one portal). */
export default async function DeveloperLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/developer");
  if (session.role !== "developer") redirect("/");
  return (
    <RolePortalShell
      role="developer"
      title="Developer"
      subtitle="Errors from every role"
      navLinks={[
        { href: "/developer", label: "Errors" },
        { href: "/developer/help", label: "How it works" },
      ]}
    >
      {children}
    </RolePortalShell>
  );
}
