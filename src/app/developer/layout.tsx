import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Developer portal (error inbox, bus device setup). Developers only (one role, one portal). */
export default async function DeveloperLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/developer");
  if (session.role !== "developer") redirect("/");
  return (
    <RolePortalShell
      role="developer"
      title="Developer"
      subtitle="Errors and bus devices"
      navLinks={[
        { href: "/developer", label: "Errors" },
        { href: "/developer/devices", label: "Devices" },
        { href: "/developer/help", label: "How it works" },
      ]}
    >
      {children}
    </RolePortalShell>
  );
}
